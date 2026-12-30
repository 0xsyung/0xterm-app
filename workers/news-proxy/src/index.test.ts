import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "./index";
import { NEWS_PROXY_ALLOWLIST } from "./allowlist";

const ALLOWED_URL = NEWS_PROXY_ALLOWLIST[0];

describe("news-proxy worker hardening", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("rejects non-allowlisted URLs with 403 and security headers", async () => {
    const res = await worker.fetch(
      new Request("https://proxy.example/?url=https://evil.example/rss"),
      {}
    );
    expect(res.status).toBe(403);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Security-Policy")).toBe("sandbox");
  });

  it("rejects upstream redirects to non-allowlisted hosts (SSRF)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { Location: "http://169.254.169.254/latest/meta-data/" }
      })
    );
    const res = await worker.fetch(
      new Request(
        `https://proxy.example/?url=${encodeURIComponent(ALLOWED_URL)}`
      ),
      {}
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]?.[1]?.redirect).toBe("manual");
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/allowlist/i);
  });

  it("forces application/xml, nosniff, and sandbox CSP instead of reflecting text/html", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("<rss><channel><title>OK</title></channel></rss>", {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" }
      })
    );
    const res = await worker.fetch(
      new Request(
        `https://proxy.example/?url=${encodeURIComponent(ALLOWED_URL + "/")}`
      ),
      {}
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe(
      "application/xml; charset=utf-8"
    );
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Content-Security-Policy")).toBe("sandbox");
  });

  it("rejects oversized upstream responses exceeding 2 MiB", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("x".repeat(16), {
        status: 200,
        headers: { "Content-Length": String(3 * 1024 * 1024) }
      })
    );
    const res = await worker.fetch(
      new Request(
        `https://proxy.example/?url=${encodeURIComponent(ALLOWED_URL)}`
      ),
      {}
    );
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/size limit/i);
  });

  it("uses private Cache-Control when multiple ALLOWED_ORIGINS are configured", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("<rss></rss>", { status: 200 })
    );
    const res = await worker.fetch(
      new Request(
        `https://proxy.example/?url=${encodeURIComponent(ALLOWED_URL)}`,
        { headers: { Origin: "http://localhost:3000" } }
      ),
      { ALLOWED_ORIGINS: "https://app.0xterm.xyz,http://localhost:3000" }
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(
      "http://localhost:3000"
    );
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=300");
    expect(res.headers.get("Vary")).toBe("Origin");
  });

  it("follows trailing-slash and same-publisher www/query HTTPS redirects without looping", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(null, {
          status: 301,
          headers: { Location: `${ALLOWED_URL}/` }
        })
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { Location: "https://www.cointelegraph.com/rss/?output=xml" }
        })
      )
      .mockResolvedValueOnce(
        new Response("<rss><channel><title>OK</title></channel></rss>", {
          status: 200
        })
      );

    const res = await worker.fetch(
      new Request(
        `https://proxy.example/?url=${encodeURIComponent(ALLOWED_URL)}`
      ),
      {}
    );
    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(fetchSpy.mock.calls[1]?.[0]).toBe(`${ALLOWED_URL}/`);
    expect(fetchSpy.mock.calls[2]?.[0]).toBe(
      "https://www.cointelegraph.com/rss/?output=xml"
    );
  });

  it("rejects HTTP downgrade and userinfo spoofing on same-publisher redirects", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(null, {
        status: 301,
        headers: { Location: "http://cointelegraph.com/rss/" }
      })
    );
    const downgrade = await worker.fetch(
      new Request(
        `https://proxy.example/?url=${encodeURIComponent(ALLOWED_URL)}`
      ),
      {}
    );
    expect(downgrade.status).toBe(502);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { Location: "https://cointelegraph.com@evil.example/rss" }
      })
    );
    const spoof = await worker.fetch(
      new Request(
        `https://proxy.example/?url=${encodeURIComponent(ALLOWED_URL)}`
      ),
      {}
    );
    expect(spoof.status).toBe(502);
  });
});
