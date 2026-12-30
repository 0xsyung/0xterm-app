/**
 * @file store.ts
 * @description V2 News IndexedDB accumulate store (#295 G+M) — retention fixed All
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */

export const NEWS_IDB_NAME = "0xterm-v2-news";
export const NEWS_IDB_VERSION = 2;
export const NEWS_IDB_STORE = "articles";
export const NEWS_IDB_META = "meta";

export type NewsRetention = "90d" | "1y" | "all";

export type StoredNewsArticle = {
  id: string;
  title: string;
  summary: string;
  body: string;
  sourceName: string;
  url: string;
  publishedAt: number;
  ingestedAt: number;
  /** Sanitized feed thumb; empty when missing (monogram fallback). */
  imageUrl: string;
  /** Lowercased blob for local full-text search. */
  searchText: string;
};

export type NewsStoreMeta = {
  retention: NewsRetention;
  lastIngestAt: number | null;
};

const DEFAULT_META: NewsStoreMeta = {
  retention: "all",
  lastIngestAt: null
};

export function buildSearchText(a: {
  title: string;
  summary?: string;
  body?: string;
  sourceName: string;
}): string {
  return [a.title, a.summary || "", a.body || "", a.sourceName]
    .join(" ")
    .toLowerCase();
}

export function retentionCutoffMs(
  retention: NewsRetention,
  now = Date.now()
): number | null {
  if (retention === "all") return null;
  if (retention === "90d") return now - 90 * 24 * 60 * 60 * 1000;
  return now - 365 * 24 * 60 * 60 * 1000;
}

type IdbFactory = typeof indexedDB;

const dbCache = new WeakMap<IdbFactory, Promise<IDBDatabase>>();

function openDb(idb: IdbFactory = indexedDB): Promise<IDBDatabase> {
  if (typeof idb === "undefined") {
    return Promise.reject(new Error("indexedDB unavailable"));
  }
  const existing = dbCache.get(idb);
  if (existing) return existing;

  const pending = new Promise<IDBDatabase>((resolve, reject) => {
    const req = idb.open(NEWS_IDB_NAME, NEWS_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      // v2 adds imageUrl on article records via put(); no store rebuild.
      if (!db.objectStoreNames.contains(NEWS_IDB_STORE)) {
        const store = db.createObjectStore(NEWS_IDB_STORE, { keyPath: "id" });
        store.createIndex("publishedAt", "publishedAt", { unique: false });
        store.createIndex("ingestedAt", "ingestedAt", { unique: false });
      }
      if (!db.objectStoreNames.contains(NEWS_IDB_META)) {
        db.createObjectStore(NEWS_IDB_META);
      }
    };
    req.onblocked = () => {
      dbCache.delete(idb);
      reject(new Error("idb open blocked"));
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        dbCache.delete(idb);
        db.close();
      };
      db.onclose = () => {
        dbCache.delete(idb);
      };
      resolve(db);
    };
    req.onerror = () => {
      dbCache.delete(idb);
      reject(req.error || new Error("idb open failed"));
    };
  });

  dbCache.set(idb, pending);
  return pending;
}

export async function getNewsMeta(
  idb: IdbFactory = indexedDB
): Promise<NewsStoreMeta> {
  const db = await openDb(idb);
  const value = await new Promise<NewsStoreMeta | undefined>(
    (resolve, reject) => {
      const tx = db.transaction(NEWS_IDB_META, "readonly");
      const store = tx.objectStore(NEWS_IDB_META);
      let result: NewsStoreMeta | undefined;
      const req = store.get("prefs");
      req.onsuccess = () => {
        result = req.result as NewsStoreMeta | undefined;
      };
      req.onerror = () => reject(req.error);
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("idb abort"));
    }
  );
  // Lock M: always All regardless of any legacy prefs value.
  return {
    ...(value ? { ...DEFAULT_META, ...value } : { ...DEFAULT_META }),
    retention: "all"
  };
}

/** Retention is hard-locked to All (Design lock M) — no picker. */
export async function setNewsRetention(
  _retention: NewsRetention = "all",
  idb: IdbFactory = indexedDB
): Promise<NewsStoreMeta> {
  void _retention;
  const db = await openDb(idb);
  return new Promise<NewsStoreMeta>((resolve, reject) => {
    const tx = db.transaction(NEWS_IDB_META, "readwrite");
    const store = tx.objectStore(NEWS_IDB_META);
    let next: NewsStoreMeta = { ...DEFAULT_META, retention: "all" };
    const req = store.get("prefs");
    req.onsuccess = () => {
      const prev = (req.result as NewsStoreMeta | undefined)
        ? { ...DEFAULT_META, ...(req.result as NewsStoreMeta) }
        : { ...DEFAULT_META };
      next = { ...prev, retention: "all" };
      // Issue put synchronously inside onsuccess while IDB transaction is active.
      store.put(next, "prefs");
    };
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => resolve(next);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("idb abort"));
  });
}

export async function upsertNewsArticles(
  articles: Omit<StoredNewsArticle, "searchText" | "ingestedAt">[],
  idb: IdbFactory = indexedDB,
  now = Date.now()
): Promise<number> {
  if (!articles.length) return 0;
  const db = await openDb(idb);
  return new Promise<number>((resolve, reject) => {
    const tx = db.transaction([NEWS_IDB_STORE, NEWS_IDB_META], "readwrite");
    const store = tx.objectStore(NEWS_IDB_STORE);
    const metaStore = tx.objectStore(NEWS_IDB_META);
    let written = 0;
    for (const raw of articles) {
      const record: StoredNewsArticle = {
        ...raw,
        ingestedAt: now,
        searchText: buildSearchText(raw)
      };
      store.put(record);
      written += 1;
    }
    const metaReq = metaStore.get("prefs");
    metaReq.onsuccess = () => {
      const prev = (metaReq.result as NewsStoreMeta | undefined)
        ? { ...DEFAULT_META, ...(metaReq.result as NewsStoreMeta) }
        : { ...DEFAULT_META };
      // Issue put synchronously inside onsuccess while IDB transaction is active.
      metaStore.put({ ...prev, lastIngestAt: now }, "prefs");
    };
    metaReq.onerror = () => reject(metaReq.error);
    tx.oncomplete = () => resolve(written);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("idb abort"));
  });
}

export async function listNewsArticles(
  idb: IdbFactory = indexedDB,
  opts?: { retention?: NewsRetention; now?: number }
): Promise<StoredNewsArticle[]> {
  // Lock M: product retention is All; opts.retention only for unit tests of cutoff.
  const retention: NewsRetention = opts?.retention ?? "all";
  const cutoff = retentionCutoffMs(retention, opts?.now ?? Date.now());
  const db = await openDb(idb);
  const all = await new Promise<StoredNewsArticle[]>((resolve, reject) => {
    const tx = db.transaction(NEWS_IDB_STORE, "readonly");
    const store = tx.objectStore(NEWS_IDB_STORE);
    let rows: StoredNewsArticle[] = [];
    const req = store.getAll();
    req.onsuccess = () => {
      rows = (req.result as StoredNewsArticle[]) || [];
    };
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => resolve(rows);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("idb abort"));
  });
  const filtered =
    cutoff == null
      ? all
      : all.filter((a) => a.publishedAt >= cutoff || a.ingestedAt >= cutoff);
  return filtered.sort((a, b) => b.publishedAt - a.publishedAt);
}

/** Local full-text search over accumulated articles (title/summary/body/source). */
export function searchNewsArticles(
  articles: StoredNewsArticle[],
  query: string
): StoredNewsArticle[] {
  const q = query.trim().toLowerCase();
  if (!q) return articles;
  const tokens = q.split(/\s+/).filter(Boolean);
  return articles.filter((a) => tokens.every((t) => a.searchText.includes(t)));
}

export async function getNewsArticle(
  id: string,
  idb: IdbFactory = indexedDB
): Promise<StoredNewsArticle | null> {
  const db = await openDb(idb);
  return new Promise<StoredNewsArticle | null>((resolve, reject) => {
    const tx = db.transaction(NEWS_IDB_STORE, "readonly");
    const store = tx.objectStore(NEWS_IDB_STORE);
    let row: StoredNewsArticle | undefined;
    const req = store.get(id);
    req.onsuccess = () => {
      row = req.result as StoredNewsArticle | undefined;
    };
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => resolve(row || null);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("idb abort"));
  });
}
