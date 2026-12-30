/**
 * Allowlisted NEWS RSS proxy for 0xterm (#213).
 * GET /?url=<allowlisted https RSS> → upstream XML (CORS + short cache).
 */
import { resolveAllowedNewsProxyUrl } from "./allowlist";

export interface Env {
  ALLOWED_ORIGINS?: string;
}

const PUBLIC_CACHE_CONTROL = "public, max-age=300, stale-while-revalidate=600";
const PRIVATE_CACHE_CONTROL = "private, max-age=300";
const UPSTREAM_TIMEOUT_MS = 8_000;
const MAX_UPSTREAM_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECT_HOPS = 2;

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "sandbox"
};

function parseAllowedOrigins(env: Env): string[] {
  return (env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("Origin") || "";
  const allowed = parseAllowedOrigins(env);
  let acao = "*";
  if (allowed.length > 0) {
    if (origin && allowed.includes(origin)) acao = origin;
    else if (allowed.length === 1) acao = allowed[0];
    else {
      acao = allowed.includes("https://app.0xterm.xyz")
        ? "https://app.0xterm.xyz"
        : allowed[0];
    }
  }
  return {
    "Access-Control-Allow-Origin": acao,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Accept, Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
}

function jsonError(
  status: number,
  message: string,
  request: Request,
  env: Env
): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...SECURITY_HEADERS,
      ...corsHeaders(request, env)
    }
  });
}

async function readBoundedBytes(
  res: Response,
  maxBytes: number
): Promise<Uint8Array | null> {
  const lenHeader = res.headers.get("Content-Length");
  if (lenHeader) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel?.();
      return null;
    }
  }
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.byteLength <= maxBytes ? buf : null;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function stripWww(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

function isSafeSamePublisherRedirect(
  nextHref: string,
  initialCanonicalUrl: string
): boolean {
  try {
    const next = new URL(nextHref);
    const base = new URL(initialCanonicalUrl);
    if (next.protocol !== "https:") return false;
    if (next.username || next.password) return false;
    if (next.port && next.port !== "443") return false;
    return stripWww(next.hostname) === stripWww(base.hostname);
  } catch {
    return false;
  }
}

async function fetchAllowlistedWithManualRedirects(
  canonicalUrl: string
): Promise<Response | { error: string }> {
  let current = canonicalUrl;
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    let res: Response;
    try {
      res = await fetch(current, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        headers: {
          Accept: "application/rss+xml, application/xml, text/xml, */*",
          "User-Agent": "0xterm-news-proxy/1.0 (+https://app.0xterm.xyz)"
        }
      });
    } catch {
      return { error: "upstream fetch failed" };
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("Location");
      await res.body?.cancel?.();
      if (!loc || hop === MAX_REDIRECT_HOPS) {
        return { error: "upstream redirect rejected" };
      }
      let nextUrl: string;
      try {
        nextUrl = new URL(loc, current).href;
      } catch {
        return { error: "upstream redirect rejected" };
      }
      if (!isSafeSamePublisherRedirect(nextUrl, canonicalUrl)) {
        return { error: "upstream redirect not on NEWS allowlist" };
      }
      current = nextUrl;
      continue;
    }

    return res;
  }
  return { error: "upstream redirect limit exceeded" };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          ...SECURITY_HEADERS,
          ...corsHeaders(request, env)
        }
      });
    }

    const url = new URL(request.url);
    if (url.pathname === "/health" || url.pathname === "/health/") {
      return new Response("ok", {
        status: 200,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          ...SECURITY_HEADERS,
          ...corsHeaders(request, env)
        }
      });
    }

    if (request.method !== "GET") {
      return jsonError(405, "method not allowed", request, env);
    }

    const target = url.searchParams.get("url") || "";
    if (!target) {
      return jsonError(400, "missing url", request, env);
    }
    const canonicalTarget = resolveAllowedNewsProxyUrl(target);
    if (!canonicalTarget) {
      return jsonError(403, "url not on NEWS allowlist", request, env);
    }

    const fetched = await fetchAllowlistedWithManualRedirects(canonicalTarget);
    if ("error" in fetched) {
      return jsonError(502, fetched.error, request, env);
    }
    const upstream = fetched;

    if (!upstream.ok) {
      await upstream.body?.cancel?.();
      return jsonError(502, `upstream HTTP ${upstream.status}`, request, env);
    }

    const body = await readBoundedBytes(upstream, MAX_UPSTREAM_BYTES);
    if (!body) {
      return jsonError(502, "upstream body exceeds size limit", request, env);
    }

    const allowedOrigins = parseAllowedOrigins(env);
    const cacheControl =
      allowedOrigins.length > 1 ? PRIVATE_CACHE_CONTROL : PUBLIC_CACHE_CONTROL;

    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": cacheControl,
        ...SECURITY_HEADERS,
        ...corsHeaders(request, env)
      }
    });
  }
} satisfies ExportedHandler<Env>;
