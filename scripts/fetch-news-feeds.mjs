#!/usr/bin/env node
/**
 * Fetch frozen NEWS allowlist RSS into public/news/<id>.xml for same-origin
 * static serving on GitHub Pages (#213). SSRF-safe: only the hardcoded URLs.
 *
 * Usage: node scripts/fetch-news-feeds.mjs
 * Exit 0 even when some feeds fail (partial mirror); exit 1 if all fail.
 */
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, "..");
const outDir = join(root, "public", "news");

/** Keep in sync with src/components/terminal/newsAllowlist.ts */
const FEEDS = [
  { id: "cointelegraph", rssUrl: "https://cointelegraph.com/rss" },
  { id: "decrypt", rssUrl: "https://decrypt.co/feed" },
  { id: "coindesk", rssUrl: "https://www.coindesk.com/arc/outboundfeeds/rss" },
  { id: "defiant", rssUrl: "https://thedefiant.io/api/feed" }
];

const ALLOWED = new Set(FEEDS.map((f) => f.rssUrl));

function isAllowed(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    const normalized = u.href.replace(/\/$/, "");
    for (const a of ALLOWED) {
      if (a === url || a.replace(/\/$/, "") === normalized) return true;
    }
    return false;
  } catch {
    return false;
  }
}

const FETCH_TIMEOUT_MS = 10_000;
const MAX_FEED_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECT_HOPS = 2;

async function readBoundedText(res, maxBytes) {
  const lenHeader = res.headers.get("content-length");
  if (lenHeader) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel?.();
      throw new Error("feed exceeds max size");
    }
  }
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) throw new Error("feed exceeds max size");
    return new TextDecoder("utf-8").decode(buf);
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("feed exceeds max size");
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
  return new TextDecoder("utf-8").decode(out);
}

function stripWww(host) {
  return host.toLowerCase().replace(/^www\./, "");
}

function isSafeSamePublisherRedirect(nextHref, initialUrl) {
  try {
    const next = new URL(nextHref);
    const base = new URL(initialUrl);
    if (next.protocol !== "https:") return false;
    if (next.username || next.password) return false;
    if (next.port && next.port !== "443") return false;
    return stripWww(next.hostname) === stripWww(base.hostname);
  } catch {
    return false;
  }
}

async function fetchOne({ id, rssUrl }) {
  if (!isAllowed(rssUrl)) {
    throw new Error(`refusing non-allowlist URL for ${id}`);
  }
  let current = rssUrl;
  let res = null;
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    res = await fetch(current, {
      headers: {
        Accept: "application/rss+xml, application/xml, text/xml, */*",
        "User-Agent": "0xterm-news-cache/1.0 (+https://app.0xterm.xyz)"
      },
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      await res.body?.cancel?.();
      if (!loc || hop === MAX_REDIRECT_HOPS) {
        throw new Error("redirect rejected");
      }
      const nextUrl = new URL(loc, current).href;
      if (!isSafeSamePublisherRedirect(nextUrl, rssUrl)) {
        throw new Error(`refusing redirect outside allowlist: ${nextUrl}`);
      }
      current = nextUrl;
      continue;
    }
    break;
  }
  if (!res || !res.ok) throw new Error(`HTTP ${res?.status ?? "unknown"}`);
  const text = await readBoundedText(res, MAX_FEED_BYTES);
  if (!text || text.length < 32) throw new Error("empty body");
  // Basic sanity: looks like XML/RSS/Atom
  if (!/<rss[\s>]/i.test(text) && !/<feed[\s>]/i.test(text)) {
    throw new Error("body is not RSS/Atom XML");
  }
  const dest = join(outDir, `${id}.xml`);
  await writeFile(dest, text, "utf8");
  return dest;
}

await mkdir(outDir, { recursive: true });

// Refuse to write arbitrary paths — only FEEDS ids.
const results = await Promise.allSettled(FEEDS.map((f) => fetchOne(f)));
let ok = 0;
results.forEach((r, i) => {
  const id = FEEDS[i].id;
  if (r.status === "fulfilled") {
    ok++;
    console.log(`ok  ${id} → ${r.value}`);
  } else {
    console.error(`fail ${id}: ${r.reason?.message || r.reason}`);
  }
});

const manifest = {
  fetchedAt: new Date().toISOString(),
  ok,
  total: FEEDS.length,
  feeds: FEEDS.map((f, i) => ({
    id: f.id,
    rssUrl: f.rssUrl,
    ok: results[i].status === "fulfilled"
  }))
};
await writeFile(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));

if (ok === 0) {
  console.error("all NEWS feeds failed — refusing empty mirror");
  process.exit(1);
}
console.log(`NEWS mirror: ${ok}/${FEEDS.length}`);
