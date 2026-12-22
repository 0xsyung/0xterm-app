/**
 * @file news.ts
 * @description Allowlisted RSS headlines: sanitize, parse, fetch, filter, pin, dedupe (#14/#162)
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All Rights Reserved. Unauthorized copying or distribution is strictly prohibited.
 */
import {
  NEWS_ALLOWLIST,
  NEWS_ALLOWLIST_BY_URL,
  NEWS_FOOTER_BASE,
  NEWS_FOOTER_RSS2JSON,
  NEWS_MIRROR_PATH,
  NEWS_PROXY_URL_ENV,
  RSS2JSON_ENDPOINT,
  sanitizeNewsImageUrl,
  type NewsAllowItem,
  type NewsCategory,
  type NewsSourceId
} from "./newsAllowlist";
import { formatLocalHm, formatLocalHms } from "./localTime";

export {
  NEWS_ALLOWLIST,
  NEWS_FOOTER_BASE,
  NEWS_FOOTER_RSS2JSON,
  NEWS_MIRROR_PATH,
  NEWS_PROXY_URL_ENV,
  isAllowedNewsThumbHost,
  sanitizeNewsImageUrl,
  type NewsAllowItem,
  type NewsCategory,
  type NewsSourceId
} from "./newsAllowlist";

export const NEWS_PAGE_SIZE = 20;
export const NEWS_MEMORY_CAP = 100;
export const NEWS_RATE_MS = 30_000;
export const NEWS_REFRESH_SEC = 60;
export const NEWS_TITLE_CAP = 180;
export const NEWS_EXCERPT_CAP = 400;

export type NewsItem = {
  id: string;
  sourceId: NewsSourceId;
  title: string;
  url: string;
  publishedAt: number | null;
  /** Sanitized https thumb from feed; null/omitted → monogram (#126). */
  imageUrl?: string | null;
  /** Capped plain-text description excerpt; empty if missing or a title echo. */
  excerpt?: string;
};

export type NewsPrefs = {
  lastTag?: string;
};

export type NewsSession = {
  fetchedAt: number;
  items: NewsItem[];
  tag: string;
  page: number;
  usedRss2json: boolean;
  missing: NewsSourceId[];
};

export type NewsFetchResult = {
  items: NewsItem[];
  usedRss2json: boolean;
  missing: NewsSourceId[];
  error?: "NEWS_TRANSPORT" | "NEWS_EMPTY";
};

export const NEWS_ERROR = {
  NEWS_EMPTY: "No headlines right now.",
  NEWS_TRANSPORT: "Could not fetch news (CORS or source down).",
  NEWS_NO_PAGE: "No news page. Run 'news' first."
} as const;

export type NewsCommand =
  | { op: "show"; tag: string }
  | { op: "more" }
  | { op: "pin" };

/** Stable pin identity: news:${tag||"all"} */
export const newsPinKey = (tag?: string | null): string => {
  const t = (tag || "").trim().toLowerCase();
  return `news:${t || "all"}`;
};

export const parseNewsCommand = (args: string[]): NewsCommand => {
  // args[0] is "news"
  const sub = (args[1] || "").trim();
  if (!sub) return { op: "show", tag: "" };
  const lower = sub.toLowerCase();
  if (lower === "more") return { op: "more" };
  if (lower === "pin") return { op: "pin" };
  // Unknown extras after a tag: ignore; filter on args[1]
  return { op: "show", tag: sub };
};

const ENTITY_MAP: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " "
};

/** Strip tags, decode entities, collapse whitespace, cap 180. */
export const sanitizeHeadline = (raw: string): string => {
  let s = String(raw ?? "");
  // strip tags
  s = s.replace(/<[^>]*>/g, "");
  // numeric entities
  s = s.replace(/&#(\d+);/g, (_, n) => {
    const code = parseInt(n, 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : "";
  });
  s = s.replace(/&#x([0-9a-fA-F]+);/g, (_, h) => {
    const code = parseInt(h, 16);
    return Number.isFinite(code) ? String.fromCodePoint(code) : "";
  });
  // named entities (common)
  s = s.replace(/&([a-zA-Z]+);/g, (m, name) => ENTITY_MAP[name.toLowerCase()] ?? m);
  // collapse whitespace
  s = s.replace(/\s+/g, " ").trim();
  if (s.length > NEWS_TITLE_CAP) s = s.slice(0, NEWS_TITLE_CAP);
  return s;
};

const decodeNewsEntities = (raw: string): string => {
  let s = String(raw ?? "");
  s = s.replace(/&#(\d+);/g, (_, n) => {
    const code = parseInt(n, 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : "";
  });
  s = s.replace(/&#x([0-9a-fA-F]+);/g, (_, h) => {
    const code = parseInt(h, 16);
    return Number.isFinite(code) ? String.fromCodePoint(code) : "";
  });
  s = s.replace(/&([a-zA-Z]+);/g, (m, name) => ENTITY_MAP[name.toLowerCase()] ?? m);
  return s;
};

/**
 * Plain-text excerpt from an RSS / rss2json description.
 * Strips HTML, takes the first paragraph, caps at NEWS_EXCERPT_CAP.
 * Empty or a title echo → "". Never uses content:encoded.
 */
export const extractNewsExcerpt = (
  raw: string | null | undefined,
  title = ""
): string => {
  let s = decodeNewsEntities(String(raw ?? ""));
  if (!s.trim()) return "";
  s = s.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  s = s.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");
  s = s.replace(/<\s*br\s*\/?\s*>/gi, "\n");
  s = s.replace(
    /<\s*\/\s*(p|div|h[1-6]|li|blockquote|tr|section|article)\s*>/gi,
    "\n\n"
  );
  s = s.replace(/<[^>]*>/g, "");
  const para =
    s
      .split(/\n\s*\n/)
      .map((p) => p.replace(/\s+/g, " ").trim())
      .find(Boolean) ?? "";
  if (!para) return "";
  const titleNorm = decodeNewsEntities(String(title ?? ""))
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  const paraNorm = para.toLowerCase();
  if (titleNorm && paraNorm === titleNorm) return "";
  if (titleNorm && paraNorm.startsWith(titleNorm)) {
    const rest = paraNorm.slice(titleNorm.length).trim();
    if (!rest || /^[.:;,\-–—…]+$/.test(rest)) return "";
  }
  if (para.length > NEWS_EXCERPT_CAP) return para.slice(0, NEWS_EXCERPT_CAP).trimEnd();
  return para;
};

export const isAllowedNewsUrl = (url: string): boolean => {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    // exact match against frozen allowlist (no trailing-slash variants invent)
    const normalized = u.href.replace(/\/$/, "");
    for (const a of NEWS_ALLOWLIST) {
      if (a.rssUrl === url || a.rssUrl.replace(/\/$/, "") === normalized) {
        return true;
      }
    }
    return NEWS_ALLOWLIST_BY_URL.has(url);
  } catch {
    return false;
  }
};

/** https-only article links; reject javascript:/data:/http: */
export const isSafeArticleUrl = (url: string): boolean => {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (!host || host === "localhost" || host.endsWith(".localhost")) return false;
    if (/^(127\.|10\.|192\.168\.|0\.0\.0\.0)/.test(host)) return false;
    return true;
  } catch {
    return false;
  }
};

export const filterByTag = (items: NewsItem[], tag: string): NewsItem[] => {
  const t = tag.trim().toLowerCase();
  if (!t) return items;
  return items.filter((it) => {
    const src = NEWS_ALLOWLIST.find((a) => a.id === it.sourceId);
    const hay = `${it.title} ${src?.name || ""} ${it.sourceId}`.toLowerCase();
    return hay.includes(t);
  });
};

/** Tracking / share params stripped for canonical URL dedupe (#162). */
const TRACKING_PARAM =
  /^(utm_|fbclid|gclid|mc_|msclkid|yclid|dclid|twclid|igshid|si$|ref$|ref_src$|spm$|scm$|ncid$|cmpid$)/i;

export const normalizeArticleUrl = (url: string): string => {
  try {
    const u = new URL(url);
    u.hash = "";
    // Strip common tracking / share params before comparing.
    const drop: string[] = [];
    u.searchParams.forEach((_v, k) => {
      if (TRACKING_PARAM.test(k)) drop.push(k);
    });
    for (const k of drop) u.searchParams.delete(k);
    // drop trailing slash for dedup (except root)
    let href = u.href;
    if (href.endsWith("/") && u.pathname !== "/") href = href.slice(0, -1);
    // URL may still end with `?` after deleting all params
    if (href.endsWith("?")) href = href.slice(0, -1);
    return href;
  } catch {
    return url;
  }
};

/** Collapse whitespace / punctuation for title-level near-dupes (#162). */
export const normalizeNewsTitle = (title: string): string =>
  sanitizeHeadline(title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

export const newsStoryDedupeKey = (item: NewsItem): string => {
  const url = normalizeArticleUrl(item.url).toLowerCase();
  if (url && isSafeArticleUrl(item.url)) return `url:${url}`;
  return `title:${normalizeNewsTitle(item.title)}|src:${item.sourceId}`;
};

/**
 * Story-level dedupe before render (#162).
 * Key order: canonical URL (normalized) → else normalized title + source.
 * Also drops later items whose title+source matches an earlier keeper
 * (syndication with distinct paths). Keeps first in feed order.
 */
export const dedupeNewsStories = (items: NewsItem[]): NewsItem[] => {
  const seenUrl = new Set<string>();
  const seenTitleSrc = new Set<string>();
  const out: NewsItem[] = [];
  for (const it of items) {
    const urlKey = normalizeArticleUrl(it.url).toLowerCase();
    const titleKey = `${normalizeNewsTitle(it.title)}|${it.sourceId}`;
    const hasUrl = !!(urlKey && isSafeArticleUrl(it.url));
    if (hasUrl && seenUrl.has(urlKey)) continue;
    if (seenTitleSrc.has(titleKey)) continue;
    if (hasUrl) seenUrl.add(urlKey);
    seenTitleSrc.add(titleKey);
    out.push(it);
  }
  return out;
};

/** @deprecated Prefer dedupeNewsStories — URL-only helper retained for tests. */
export const dedupByUrl = (items: NewsItem[]): NewsItem[] => {
  const seen = new Set<string>();
  const out: NewsItem[] = [];
  for (const it of items) {
    const key = normalizeArticleUrl(it.url).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out;
};

/** Simple stable id from source + link (no crypto dependency). */
export const newsItemId = (sourceId: string, url: string): string => {
  const s = `${sourceId}|${normalizeArticleUrl(url).toLowerCase()}`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `n_${(h >>> 0).toString(36)}`;
};

const textContentOf = (el: Element | null): string => {
  if (!el) return "";
  return el.textContent || "";
};

const firstChild = (parent: Element, local: string): Element | null => {
  for (const c of Array.from(parent.children)) {
    if (c.localName === local || c.tagName.toLowerCase() === local) return c;
  }
  // also try getElementsByTagName for namespaced feeds
  const list = parent.getElementsByTagName(local);
  return list[0] || null;
};


const attrUrl = (el: Element | null): string => {
  if (!el) return "";
  return (
    el.getAttribute("url") ||
    el.getAttribute("href") ||
    ""
  ).trim();
};

const isImageMime = (type: string): boolean => {
  const t = type.trim().toLowerCase();
  return t === "image/*" || t.startsWith("image/");
};

/**
 * Pull a feed image URL from RSS item/entry: media:content / media:thumbnail /
 * enclosure type=image/*. Returns sanitized https URL or null (#126).
 */
export const extractRssImageUrl = (node: Element): string | null => {
  // media:thumbnail first (explicit cover)
  for (const tag of ["thumbnail", "media:thumbnail"]) {
    const list = node.getElementsByTagName(tag);
    for (const el of Array.from(list)) {
      const safe = sanitizeNewsImageUrl(attrUrl(el));
      if (safe) return safe;
    }
  }
  // media:content — skip video; accept image / bare url-bearing media
  for (const tag of ["content", "media:content"]) {
    const list = node.getElementsByTagName(tag);
    for (const el of Array.from(list)) {
      // skip atom <content> text bodies (no url attr)
      const url = attrUrl(el);
      if (!url) continue;
      const medium = (el.getAttribute("medium") || "").toLowerCase();
      const type = (el.getAttribute("type") || "").toLowerCase();
      if (medium === "video" || type.startsWith("video/")) continue;
      if (medium && medium !== "image" && !isImageMime(type)) continue;
      const safe = sanitizeNewsImageUrl(url);
      if (safe) return safe;
    }
  }
  // enclosure type=image/*
  const enclosures = node.getElementsByTagName("enclosure");
  for (const el of Array.from(enclosures)) {
    const type = el.getAttribute("type") || "";
    if (!isImageMime(type)) continue;
    const safe = sanitizeNewsImageUrl(attrUrl(el));
    if (safe) return safe;
  }
  return null;
};

/** rss2json: item.thumbnail or enclosure.link when image-like (#126). */
export const extractRss2JsonImageUrl = (raw: {
  thumbnail?: unknown;
  enclosure?: unknown;
}): string | null => {
  const candidates: string[] = [];
  if (raw.thumbnail != null && String(raw.thumbnail).trim()) {
    candidates.push(String(raw.thumbnail));
  }
  const enc = raw.enclosure;
  if (enc && typeof enc === "object") {
    const e = enc as {
      link?: unknown;
      type?: unknown;
      thumbnail?: unknown;
    };
    if (e.thumbnail != null && String(e.thumbnail).trim()) {
      candidates.push(String(e.thumbnail));
    }
    const link = String(e.link ?? "").trim();
    const type = String(e.type ?? "");
    if (link) {
      if (
        isImageMime(type) ||
        !type ||
        /\.(jpe?g|png|gif|webp|avif)(\?|#|$)/i.test(link)
      ) {
        candidates.push(link);
      }
    }
  }
  for (const c of candidates) {
    const safe = sanitizeNewsImageUrl(c);
    if (safe) return safe;
  }
  return null;
};

/**
 * Parse RSS / rss2json pubDates to epoch ms.
 * rss2json strips TZ and emits `YYYY-MM-DD HH:mm:ss` in UTC wall time; naive
 * `Date.parse` treats that as **local**, skewing TIME by the DST offset vs the
 * header clock (~1h in Europe). Timezone-less strings are forced to UTC.
 */
export const parseNewsDate = (raw: string | null | undefined): number | null => {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  // Explicit TZ: Z, ±HH:MM / ±HHMM, or GMT/UTC/UT token (RFC 822).
  if (/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(s) || /\b(?:GMT|UTC|UT)\b/i.test(s)) {
    const t = Date.parse(s);
    return Number.isFinite(t) ? t : null;
  }
  // ISO-like or rss2json "YYYY-MM-DD HH:mm:ss" without TZ → UTC.
  const normalized = s.includes("T") ? s : s.replace(" ", "T");
  const withZ = /[zZ]$/.test(normalized) ? normalized : `${normalized}Z`;
  const t = Date.parse(withZ);
  return Number.isFinite(t) ? t : null;
};

const descriptionRawOf = (node: Element): string => {
  const el = firstChild(node, "description") || firstChild(node, "summary");
  if (!el) return "";
  const html = "innerHTML" in el ? String((el as HTMLElement).innerHTML || "") : "";
  return html || textContentOf(el);
};

/**
 * Parse RSS XML with DOMParser.
 * Extracts a capped plain-text excerpt from description / atom summary.
 * Leaves content:encoded out of the body / excerpt.
 * Returns items for a known allowlist source.
 */
export const parseRss = (
  xml: string,
  sourceId: NewsSourceId
): NewsItem[] => {
  if (typeof DOMParser === "undefined") return [];
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) return [];
  const nodes = Array.from(doc.querySelectorAll("item, entry"));
  const out: NewsItem[] = [];
  for (const node of nodes) {
    const titleRaw =
      textContentOf(firstChild(node, "title")) ||
      textContentOf(node.querySelector("title"));
    const title = sanitizeHeadline(titleRaw);
    if (!title) continue;

    let link = "";
    const linkEl = firstChild(node, "link") || node.querySelector("link");
    if (linkEl) {
      link =
        linkEl.getAttribute("href") ||
        textContentOf(linkEl) ||
        "";
    }
    if (!link) {
      const guid = firstChild(node, "guid") || node.querySelector("guid");
      link = textContentOf(guid);
    }
    link = link.trim();
    if (!isSafeArticleUrl(link)) continue;

    let publishedAt: number | null = null;
    const dateRaw =
      textContentOf(firstChild(node, "pubDate")) ||
      textContentOf(firstChild(node, "published")) ||
      textContentOf(firstChild(node, "updated")) ||
      textContentOf(node.querySelector("pubDate, published, updated"));
    if (dateRaw) {
      publishedAt = parseNewsDate(dateRaw);
    }

    const imageUrl = extractRssImageUrl(node);
    const excerpt = extractNewsExcerpt(descriptionRawOf(node), title);

    out.push({
      id: newsItemId(sourceId, link),
      sourceId,
      title,
      url: link,
      publishedAt,
      imageUrl,
      excerpt
    });
  }
  return out;
};

/**
 * Parse rss2json JSON. Take title/link/pubDate + sanitized thumbnail (#126).
 * Excerpt comes from description only (capped plain text); content is left out.
 */
export const parseRss2Json = (
  json: unknown,
  sourceId: NewsSourceId
): NewsItem[] => {
  if (!json || typeof json !== "object") return [];
  const root = json as { status?: string; items?: unknown[] };
  if (root.status && root.status !== "ok") return [];
  const items = Array.isArray(root.items) ? root.items : [];
  const out: NewsItem[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const it = raw as {
      title?: unknown;
      link?: unknown;
      pubDate?: unknown;
      thumbnail?: unknown;
      enclosure?: unknown;
      description?: unknown;
    };
    const title = sanitizeHeadline(String(it.title ?? ""));
    if (!title) continue;
    const link = String(it.link ?? "").trim();
    if (!isSafeArticleUrl(link)) continue;
    let publishedAt: number | null = null;
    if (it.pubDate) {
      publishedAt = parseNewsDate(String(it.pubDate));
    }
    const imageUrl = extractRss2JsonImageUrl(it);
    const excerpt = extractNewsExcerpt(
      it.description == null ? "" : String(it.description),
      title
    );
    out.push({
      id: newsItemId(sourceId, link),
      sourceId,
      title,
      url: link,
      publishedAt,
      imageUrl,
      excerpt
    });
  }
  return out;
};

export const buildNewsFooter = (
  usedRss2json: boolean,
  missing: NewsSourceId[] = []
): string => {
  let s = NEWS_FOOTER_BASE;
  if (usedRss2json) s += NEWS_FOOTER_RSS2JSON;
  if (missing.length) {
    s += ` missing: ${missing.join(", ")}`;
  }
  return s;
};

export const pageNewsItems = (
  items: NewsItem[],
  page: number,
  pageSize = NEWS_PAGE_SIZE
): NewsItem[] => {
  const start = page * pageSize;
  return items.slice(start, start + pageSize);
};

/** Row TIME — browser local TZ (same source as header clock / formatNewsAsOf). */
export const formatNewsTime = (ms: number | null): string => {
  if (ms === null || !Number.isFinite(ms)) return "—";
  try {
    return formatLocalHm(ms);
  } catch {
    return "—";
  }
};

/** Widget "as of" — date + time, browser local TZ (aligned with header clock). */
export const formatNewsAsOf = (ms: number): string => {
  if (!Number.isFinite(ms)) return "—";
  try {
    const d = new Date(ms);
    const datePart = d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric"
    });
    return `${datePart} · ${formatLocalHms(ms)}`;
  } catch {
    return "—";
  }
};

export const sourceLabel = (id: NewsSourceId): string => id.toUpperCase();

/** Editorial taxonomy pills for NewsReader (#83) — topic-based on titles. */
export const NEWS_READER_CATEGORIES = [
  "All",
  "Blockchain",
  "Market",
  "DeFi",
  "AI",
  "Regulation",
  "Sentiment"
] as const;

export type NewsReaderCategoryFilter = (typeof NEWS_READER_CATEGORIES)[number];

/** Ordered topic keyword rules — first match wins (headline titles only). */
const CATEGORY_KEYWORDS: ReadonlyArray<{
  category: Exclude<NewsCategory, "General">;
  keywords: string[];
}> = [
  {
    category: "Blockchain",
    keywords: [
      "blockchain",
      "chainlink",
      "oracle",
      "node",
      "nodes",
      "mainnet",
      "testnet",
      "layer 2",
      "layer-2",
      "l2",
      "rollup",
      "sidechain",
      "consensus",
      "proof of stake",
      "proof-of-stake",
      "proof of work",
      "proof-of-work",
      "mining",
      "miner",
      "mempool",
      "wallet",
      "hard fork",
      "soft fork",
      "fork",
      "interoperability",
      "bridges"
    ]
  },
  {
    category: "DeFi",
    keywords: [
      "defi",
      "decentralized finance",
      "uniswap",
      "aave",
      "compound",
      "lido",
      "curve",
      "lending",
      "liquidity",
      "stablecoin",
      "stablecoins",
      "stake",
      "staking",
      "yield",
      "amm",
      "dex",
      "dexs",
      "token launch",
      "airdrop",
      "collateral",
      "protocol revenue"
    ]
  },
  {
    category: "AI",
    keywords: [
      "ai",
      "artificial intelligence",
      "llm",
      "machine learning",
      "gpt",
      "chatgpt",
      "copilot",
      "openai",
      "deepmind",
      "agent",
      "agents",
      "autonomous",
      "neural"
    ]
  },
  {
    category: "Regulation",
    keywords: [
      "regulation",
      "regulatory",
      "sec",
      "lawsuit",
      "lawsuit",
      "court",
      "ruling",
      "prosecutor",
      "sued",
      "fine",
      "fines",
      "ban",
      "banned",
      "legal",
      "senate",
      "congress",
      "bill",
      "legislation",
      "approval",
      "etf approval",
      "custody",
      "compliance",
      "tax",
      "taxes",
      "aml",
      "kyc",
      "mica",
      "irs",
      "withholding",
      "sanctions"
    ]
  },
  {
    category: "Market",
    keywords: [
      "price",
      "prices",
      "market",
      "markets",
      "rally",
      "crash",
      "surges",
      "plunges",
      "bull run",
      "bear market",
      "correction",
      "token unlocks",
      "inflows",
      "outflows",
      "trading volume",
      "volatility",
      "shares",
      "stock",
      "stocks",
      "earnings",
      "futures",
      "options",
      "etf",
      "etfs",
      "tether",
      "usdt",
      "whale",
      "whales",
      "new high",
      "all-time high",
      "record high"
    ]
  },
  {
    category: "Sentiment",
    keywords: [
      "sentiment",
      "optimism",
      "pessimism",
      "fear and greed",
      "fear",
      "bullish",
      "bearish",
      "neutral",
      "analyst",
      "analysts",
      "survey",
      "poll",
      "sentiment shift",
      "confidence",
      "retail investors",
      "institutional investors",
      "fund managers"
    ]
  }
];

/**
 * Whole-word / whole-phrase match (case-insensitive). A keyword inside another
 * word does not match. Simple plurals (keyword + "s") still match.
 */
export const keywordMatchesTitle = (titleLower: string, keyword: string): boolean => {
  const k = String(keyword || "").toLowerCase().trim();
  if (!k) return false;
  const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Non-alphanumeric boundaries so "ai" does not match inside "chain" / "against".
  const re = new RegExp(
    "(?:^|[^a-z0-9])" + escaped + "s?(?:[^a-z0-9]|$)",
    "i"
  );
  return re.test(titleLower);
};

/** Regulation terms that win over an earlier Blockchain / DeFi / AI match. */
const REGULATION_PRIORITY_KEYWORDS = new Set([
  "mica",
  "irs",
  "withholding",
  "sec",
  "court",
  "tax",
  "taxes",
  "lawsuit",
  "ruling",
  "sued",
  "sanctions",
  "compliance",
  "aml",
  "kyc"
]);

/** Title → topic bucket. General when nothing matches. Whole-word keywords. */
export const categoryOf = (title: string): NewsCategory => {
  const t = String(title || "").toLowerCase();
  const regulation = CATEGORY_KEYWORDS.find((r) => r.category === "Regulation");
  if (
    regulation &&
    regulation.keywords.some(
      (k) =>
        REGULATION_PRIORITY_KEYWORDS.has(k) && keywordMatchesTitle(t, k)
    )
  ) {
    return "Regulation";
  }
  for (const rule of CATEGORY_KEYWORDS) {
    if (rule.keywords.some((k) => keywordMatchesTitle(t, k))) {
      return rule.category;
    }
  }
  return "General";
};

const THUMB_MONOGRAM: Record<NewsSourceId, string> = {
  cointelegraph: "CT",
  decrypt: "DC",
  coindesk: "CD",
  defiant: "DF"
};

/** Fixed hue offsets (degrees) per source — stable across themes. */
const THUMB_HUE_OFFSET: Record<NewsSourceId, number> = {
  cointelegraph: 0,
  decrypt: 48,
  coindesk: 200,
  defiant: 280
};

/**
 * Title-only read-time estimate (minutes). Deterministic; clamped 1–5.
 * `max(1, min(5, round(title.length / 90)))`
 */
export const estimateReadTime = (item: { title: string }): number => {
  const len = String(item?.title ?? "").length;
  return Math.max(1, Math.min(5, Math.round(len / 90)));
};

/**
 * Editorial date for NewsReader — browser-local, e.g. `Sep 14, 2026 · 9:35 AM`.
 * Null / invalid → `—`. Does not change widget TIME helpers.
 */
export const formatNewsEditorialDate = (
  publishedAt: number | null
): string => {
  if (publishedAt === null || !Number.isFinite(publishedAt)) return "—";
  try {
    const d = new Date(publishedAt);
    const datePart = d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric"
    });
    const timePart = d.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true
    });
    return `${datePart} · ${timePart}`;
  } catch {
    return "—";
  }
};

const parseHexRgb = (hex: string): [number, number, number] | null => {
  const h = hex.replace("#", "").trim();
  if (h.length === 3) {
    const r = parseInt(h[0] + h[0], 16);
    const g = parseInt(h[1] + h[1], 16);
    const b = parseInt(h[2] + h[2], 16);
    if ([r, g, b].every(Number.isFinite)) return [r, g, b];
    return null;
  }
  if (h.length !== 6) return null;
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  if (![r, g, b].every(Number.isFinite)) return null;
  return [r, g, b];
};

const rgbToHsl = (
  r: number,
  g: number,
  b: number
): [number, number, number] => {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
        break;
      case g:
        h = ((b - r) / d + 2) / 6;
        break;
      default:
        h = ((r - g) / d + 4) / 6;
        break;
    }
  }
  return [h * 360, s * 100, l * 100];
};

const hslToRgb = (
  h: number,
  s: number,
  l: number
): [number, number, number] => {
  h = ((h % 360) + 360) % 360;
  s = Math.max(0, Math.min(100, s)) / 100;
  l = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (h < 60) [rp, gp, bp] = [c, x, 0];
  else if (h < 120) [rp, gp, bp] = [x, c, 0];
  else if (h < 180) [rp, gp, bp] = [0, c, x];
  else if (h < 240) [rp, gp, bp] = [0, x, c];
  else if (h < 300) [rp, gp, bp] = [x, 0, c];
  else [rp, gp, bp] = [c, 0, x];
  return [
    Math.round((rp + m) * 255),
    Math.round((gp + m) * 255),
    Math.round((bp + m) * 255)
  ];
};

const toHex = (r: number, g: number, b: number): string =>
  `#${[r, g, b]
    .map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0"))
    .join("")}`;

export type NewsThumbStyle = {
  monogram: string;
  /** Solid fill color (hex). */
  fill: string;
  /** Diagonal depth overlay. */
  gradient: string;
  /** CSS background combining fill + gradient. */
  background: string;
  /** Inline color for monogram (contrasts light/dark skins). */
  monogramColor: string;
};

/**
 * Deterministic placeholder thumb styles — no remote images (#83).
 * Fill = theme.phosphor hue-shifted per source; monogram CT/DC/CD/DF.
 */
export const newsThumbStyle = (
  sourceId: NewsSourceId | string,
  theme: { phosphor: string; name?: string }
): NewsThumbStyle => {
  const id = (sourceId in THUMB_MONOGRAM
    ? sourceId
    : "cointelegraph") as NewsSourceId;
  const monogram = THUMB_MONOGRAM[id];
  const offset = THUMB_HUE_OFFSET[id] ?? 0;
  const rgb = parseHexRgb(theme.phosphor) || [0, 255, 102];
  const [h, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  // Keep readable on light (teletype) skins via deeper luminance floor.
  const lightSkin = /teletype/i.test(theme.name || "");
  const fillL = lightSkin
    ? Math.min(42, Math.max(28, l))
    : Math.min(28, Math.max(12, l * 0.45));
  const [fr, fg, fb] = hslToRgb(h + offset, Math.max(40, s), fillL);
  const fill = toHex(fr, fg, fb);
  const gradient = lightSkin
    ? `linear-gradient(135deg, transparent 0%, ${fill}33 45%, #00000014 100%)`
    : `linear-gradient(135deg, transparent 0%, ${theme.phosphor}26 40%, #00000099 100%)`;
  const background = `${gradient}, ${fill}`;
  const monogramColor = lightSkin ? "#0a0a0a" : "#ffffff";
  return { monogram, fill, gradient, background, monogramColor };
};

export const filterByCategory = (
  items: NewsItem[],
  category: NewsReaderCategoryFilter
): NewsItem[] => {
  if (category === "All") return items;
  return items.filter((it) => categoryOf(it.title) === category);
};


// —— rate-limited fetch cache (in-memory, per allowlist URL) ——
type CacheEntry = {
  at: number;
  items: NewsItem[];
  usedRss2json: boolean;
  ok: boolean;
};

/** Backoff before re-attempting a failed feed (all transports down → no spam). */
export const NEWS_RETRY_MS = 5 * 60_000;

/** Last-resort CORS-proxy when owned mirror/proxy + rss2json are down. */
export const CORS_LOL_ENDPOINT = "https://api.cors.lol/?url=";

const feedCache = new Map<string, CacheEntry>();

/** Test hook: clear rate cache. */
export const _resetNewsCache = (): void => {
  feedCache.clear();
};

/**
 * Resolve optional owned NEWS proxy base (#213).
 * Static `process.env.NEXT_PUBLIC_NEWS_PROXY_URL` so Next inlines at build.
 * Empty → skip Worker hop; same-origin `/news/<id>.xml` remains primary.
 */
export function resolveNewsProxyBase(
  env?: Record<string, string | undefined>
): string {
  const fromProcess = (process.env.NEXT_PUBLIC_NEWS_PROXY_URL || "")
    .trim()
    .replace(/\/$/, "");
  const raw = (
    env !== undefined
      ? (env.NEXT_PUBLIC_NEWS_PROXY_URL ?? env[NEWS_PROXY_URL_ENV] ?? "")
      : fromProcess
  )
    .trim()
    .replace(/\/$/, "");
  return raw;
}

/** Same-origin mirror URL for a frozen source id (`/news/cointelegraph.xml`). */
export const newsMirrorUrl = (sourceId: NewsSourceId): string =>
  `${NEWS_MIRROR_PATH}/${sourceId}.xml`;

/**
 * Build Worker/API request URL. Throws NEWS_BAD_URL unless `rssUrl` is
 * allowlisted (SSRF gate — never open-proxy arbitrary hosts).
 */
export const newsProxyRequestUrl = (
  allowlistedRssUrl: string,
  proxyBase: string
): string => {
  if (!isAllowedNewsUrl(allowlistedRssUrl)) {
    throw new Error("NEWS_BAD_URL");
  }
  const base = proxyBase.trim().replace(/\/$/, "");
  if (!base) throw new Error("NEWS_NO_PROXY");
  return `${base}/?url=${encodeURIComponent(allowlistedRssUrl)}`;
};

/** Retained for unit tests / direct XML fetch (#126 / #213). */
export async function fetchDirectRss(
  url: string,
  fetchImpl: typeof fetch
): Promise<string> {
  const res = await fetchImpl(url, {
    mode: "cors",
    credentials: "omit",
    headers: { Accept: "application/rss+xml, application/xml, text/xml, */*" }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.text();
}

/** Same-origin Pages mirror written at deploy (`public/news/<id>.xml`). */
async function fetchViaOwnedMirror(
  item: NewsAllowItem,
  fetchImpl: typeof fetch
): Promise<string> {
  const res = await fetchImpl(newsMirrorUrl(item.id), {
    mode: "cors",
    credentials: "omit",
    headers: { Accept: "application/rss+xml, application/xml, text/xml, */*" }
  });
  if (!res.ok) throw new Error(`mirror HTTP ${res.status}`);
  return await res.text();
}

/** Owned CF Worker / tiny API — allowlist gated before the request is built. */
async function fetchViaNewsProxy(
  allowlistedUrl: string,
  fetchImpl: typeof fetch,
  proxyBase: string
): Promise<string> {
  const reqUrl = newsProxyRequestUrl(allowlistedUrl, proxyBase);
  const res = await fetchImpl(reqUrl, {
    mode: "cors",
    credentials: "omit",
    headers: { Accept: "application/rss+xml, application/xml, text/xml, */*" }
  });
  if (!res.ok) throw new Error(`news-proxy HTTP ${res.status}`);
  return await res.text();
}

async function fetchViaRss2json(
  allowlistedUrl: string,
  fetchImpl: typeof fetch
): Promise<unknown> {
  // Locked: only allowlisted URLs reach this hop (SSRF guard).
  if (!isAllowedNewsUrl(allowlistedUrl)) {
    throw new Error("NEWS_BAD_URL");
  }
  // #126: bare ?rss_url= only — never &count=20 (free tier 422 without API key).
  const bare = `${RSS2JSON_ENDPOINT}?rss_url=${encodeURIComponent(allowlistedUrl)}`;
  const res = await fetchImpl(bare, { mode: "cors", credentials: "omit" });
  const json: any = await res.json().catch(() => null);
  if (!json || json.status !== "ok") {
    throw new Error(String(json?.message || "rss2json failed"));
  }
  return json;
}

/** cors.lol CORS-proxy last resort: raw feed XML. SSRF-guarded. */
async function fetchViaCorsLol(
  allowlistedUrl: string,
  fetchImpl: typeof fetch
): Promise<string> {
  if (!isAllowedNewsUrl(allowlistedUrl)) {
    throw new Error("NEWS_BAD_URL");
  }
  const res = await fetchImpl(
    `${CORS_LOL_ENDPOINT}${encodeURIComponent(allowlistedUrl)}`,
    {
      mode: "cors",
      credentials: "omit",
      headers: { Accept: "application/rss+xml, application/xml, text/xml, */*" }
    }
  );
  if (!res.ok) throw new Error(`cors.lol HTTP ${res.status}`);
  return await res.text();
}

async function fetchOneFeed(
  item: NewsAllowItem,
  fetchImpl: typeof fetch,
  force: boolean
): Promise<{ items: NewsItem[]; usedRss2json: boolean; ok: boolean }> {
  const cached = feedCache.get(item.rssUrl);
  const now = Date.now();
  if (!force && cached && now - cached.at < NEWS_RATE_MS) {
    return {
      items: cached.items,
      usedRss2json: cached.usedRss2json,
      ok: cached.ok
    };
  }
  // Failed feeds back off: keep showing "unavailable" without re-hitting dead
  // transports every refresh tick.
  if (!force && cached && !cached.ok && now - cached.at < NEWS_RETRY_MS) {
    return {
      items: cached.items,
      usedRss2json: cached.usedRss2json,
      ok: cached.ok
    };
  }

  let usedRss2json = false;
  let items: NewsItem[] = [];
  let ok = false;
  const proxyBase = resolveNewsProxyBase();

  // Owned transports first (#213): same-origin mirror → optional CF Worker /
  // tiny API. Demote flaky third parties (rss2json → cors.lol) to last resort.
  // Publisher RSS has no ACAO, so a direct browser fetch is CORS-blocked.
  try {
    const xml = await fetchViaOwnedMirror(item, fetchImpl);
    items = parseRss(xml, item.id);
    usedRss2json = false;
    ok = true;
  } catch {
    try {
      if (!proxyBase) throw new Error("NEWS_NO_PROXY");
      const xml = await fetchViaNewsProxy(item.rssUrl, fetchImpl, proxyBase);
      items = parseRss(xml, item.id);
      usedRss2json = false;
      ok = true;
    } catch {
      try {
        const json = await fetchViaRss2json(item.rssUrl, fetchImpl);
        items = parseRss2Json(json, item.id);
        usedRss2json = true;
        ok = true;
      } catch {
        try {
          const xml = await fetchViaCorsLol(item.rssUrl, fetchImpl);
          items = parseRss(xml, item.id);
          usedRss2json = false;
          ok = true;
        } catch {
          ok = false;
          items = [];
          usedRss2json = false;
        }
      }
    }
  }

  feedCache.set(item.rssUrl, {
    at: Date.now(),
    items,
    usedRss2json,
    ok
  });
  return { items, usedRss2json, ok };
}

/**
 * Fetch all allowlisted feeds, merge, sort by publishedAt desc, dedup.
 * Rate ≤1/30s per URL (NEWS_RATE). Pin refresh shares this cache.
 */
export const fetchNewsHeadlines = async (
  fetchImpl: typeof fetch = fetch,
  opts?: { force?: boolean }
): Promise<NewsFetchResult> => {
  const force = !!opts?.force;
  const results = await Promise.all(
    NEWS_ALLOWLIST.map((a) => fetchOneFeed(a, fetchImpl, force))
  );

  let usedRss2json = false;
  const missing: NewsSourceId[] = [];
  const merged: NewsItem[] = [];

  NEWS_ALLOWLIST.forEach((a, i) => {
    const r = results[i];
    if (r.usedRss2json) usedRss2json = true;
    if (!r.ok) missing.push(a.id);
    else merged.push(...r.items);
  });

  if (missing.length === NEWS_ALLOWLIST.length) {
    return {
      items: [],
      usedRss2json,
      missing,
      error: "NEWS_TRANSPORT"
    };
  }

  const deduped = dedupeNewsStories(merged).sort((a, b) => {
    const ta = a.publishedAt ?? 0;
    const tb = b.publishedAt ?? 0;
    return tb - ta;
  });

  const capped = deduped.slice(0, NEWS_MEMORY_CAP);

  if (capped.length === 0) {
    return { items: [], usedRss2json, missing, error: "NEWS_EMPTY" };
  }

  return { items: capped, usedRss2json, missing };
};

/**
 * Open article via a real <a target=_blank> click (user-gesture safe).
 * Does **not** call window.open — popup blockers treat bare open as suspect
 * once the keydown gesture unwinds (#89).
 * @returns false when URL is unsafe or DOM click could not run.
 */
export const openNewsArticle = (url: string): boolean => {
  if (!isSafeArticleUrl(url)) return false;
  if (typeof document === "undefined") return false;
  try {
    const a = document.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  } catch {
    return false;
  }
};
