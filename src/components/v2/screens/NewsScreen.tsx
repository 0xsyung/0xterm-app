/**
 * @file NewsScreen.tsx
 * @description V2 News editorial reader in Finance chrome (#323)
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ThemeConfig } from "@/components/terminal/types";
import { BTN_TOUCH } from "@/components/terminal/ui/buttonClasses";
import {
  fieldClass,
  fieldLabelClass
} from "@/components/terminal/ui/fieldClasses";
import {
  NEWS_READER_CATEGORIES,
  categoryOf,
  fetchNewsHeadlines,
  formatNewsAsOf,
  isSafeArticleUrl,
  newsThumbStyle,
  sanitizeNewsImageUrl,
  type NewsReaderCategoryFilter
} from "@/components/terminal/news";
import {
  estimateReadTimeFromExcerpt,
  formatNewsCardDate,
  newsEmptyCopy,
  sortNewsForEditorial
} from "../news/editorial";
import {
  getNewsMeta,
  listNewsArticles,
  searchNewsArticles,
  upsertNewsArticles,
  type StoredNewsArticle
} from "../news/store";
import { toStoredArticles } from "../news/ingest";

function Thumb({
  sourceName,
  theme,
  imageUrl
}: {
  sourceName: string;
  theme: ThemeConfig;
  imageUrl?: string | null;
}) {
  const thumb = newsThumbStyle(sourceName, theme);
  const safeImageUrl = sanitizeNewsImageUrl(imageUrl || "") || "";
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImg = Boolean(safeImageUrl) && failedUrl !== safeImageUrl;
  const monogram = (
    <span
      data-testid="v2-news-thumb-monogram"
      className="font-bold text-lg tracking-wider select-none"
      style={{ color: thumb.monogramColor }}
    >
      {thumb.monogram}
    </span>
  );
  if (!showImg) {
    return (
      <div
        className={`relative w-full max-w-full aspect-video border ${theme.border} overflow-hidden flex items-center justify-center`}
        style={{ background: thumb.background }}
        aria-hidden
        data-testid="v2-news-thumb"
        data-thumb="monogram"
      >
        {monogram}
      </div>
    );
  }
  return (
    <div
      className={`relative w-full max-w-full aspect-video border ${theme.border} ${theme.cardBg} p-1`}
      aria-hidden
      data-testid="v2-news-thumb"
      data-thumb="image"
    >
      <div
        className="relative w-full h-full overflow-hidden flex items-center justify-center"
        style={{ background: thumb.background }}
      >
        {monogram}
        <img
          src={safeImageUrl}
          alt=""
          className="absolute inset-0 w-full h-full max-w-full object-cover"
          onError={() => setFailedUrl(safeImageUrl)}
        />
      </div>
    </div>
  );
}

function NewsCard({
  article,
  theme,
  variant,
  asOf
}: {
  article: StoredNewsArticle;
  theme: ThemeConfig;
  variant: "lead" | "supporting" | "more";
  asOf: number;
}) {
  const cat = categoryOf(article.title);
  const mins = estimateReadTimeFromExcerpt(article.summary);
  const dateLabel = formatNewsCardDate(article.publishedAt, asOf);
  const meta =
    mins == null ? dateLabel : dateLabel + " · " + mins + " min read";
  const titleClass =
    variant === "lead"
      ? "text-base font-bold leading-snug line-clamp-3"
      : "text-sm font-bold leading-snug line-clamp-2";
  const safeHref = isSafeArticleUrl(article.url) ? article.url : undefined;
  const cardClass = `block w-full min-h-[44px] p-3 space-y-1.5 text-left border ${theme.border} ${theme.cardBg} ${theme.rounded} outline-none focus-visible:shadow-[0_0_0_1px_rgba(110,231,183,0.12)]`;
  const inner = (
    <>
      <Thumb
        sourceName={article.sourceName}
        theme={theme}
        imageUrl={article.imageUrl || null}
      />
      {cat !== "General" ? (
        <span
          className={`inline-block uppercase text-[10px] px-1.5 py-0.5 border ${theme.border} ${theme.muted} tracking-wide`}
          data-testid="v2-news-card-tag"
        >
          {cat}
        </span>
      ) : null}
      <div className={titleClass}>{article.title}</div>
      <div
        className={`text-[11px] ${theme.muted} tabular-nums`}
        data-testid="v2-news-card-meta"
      >
        {meta}
      </div>
    </>
  );
  if (!safeHref) {
    return (
      <div
        data-testid="v2-news-card"
        data-variant={variant}
        className={cardClass}
      >
        {inner}
      </div>
    );
  }
  return (
    <a
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="v2-news-card"
      data-variant={variant}
      className={cardClass}
    >
      {inner}
    </a>
  );
}

export default function NewsScreen({ theme }: { theme: ThemeConfig }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] =
    useState<NewsReaderCategoryFilter>("All");
  const [articles, setArticles] = useState<StoredNewsArticle[]>([]);
  const [loading, setLoading] = useState(true);
  const [asOf, setAsOf] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);

  const refreshLocal = useCallback(async () => {
    try {
      const rows = await listNewsArticles();
      setArticles(rows);
      try {
        const meta = await getNewsMeta();
        if (meta.lastIngestAt) setAsOf(meta.lastIngestAt);
      } catch {
        /* meta optional */
      }
    } catch {
      /* offline / idb */
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        await refreshLocal();
        const fetched = await fetchNewsHeadlines();
        if (cancelled) return;
        if (fetched.items?.length) {
          await upsertNewsArticles(toStoredArticles(fetched.items));
          await refreshLocal();
        }
        setError(null);
      } catch {
        if (!cancelled) {
          setError(null);
          await refreshLocal();
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshLocal]);

  const results = useMemo(() => {
    const searched = searchNewsArticles(articles, query);
    const categorized =
      category === "All"
        ? searched
        : searched.filter((a) => categoryOf(a.title) === category);
    return sortNewsForEditorial(categorized, asOf);
  }, [articles, query, category, asOf]);
  const searching = query.trim().length > 0;
  const lead = results[0];
  const supporting = results.slice(1, 3);
  const more = results.slice(3);

  return (
    <section
      data-testid="v2-news"
      className={`flex flex-col gap-3 p-4 items-start ${theme.text}`}
    >
      <header
        data-testid="v2-news-masthead"
        className="flex flex-col items-start gap-1 w-full"
      >
        <h1 className={`text-lg font-bold ${theme.font}`}>
          <span className={theme.primary}>0xTERM</span>
          <span className={`${theme.muted} font-normal`}> research</span>
        </h1>
        <p
          data-testid="v2-news-as-of"
          className={`text-[11px] ${theme.muted} tabular-nums`}
        >
          as of {formatNewsAsOf(asOf)}
        </p>
      </header>
      {/*
        Category chips — wrap at ~390 so all seven stay visible (21 Dec lock;
        supersedes #323 horizontal-scroll-only detail; mirrors Holdings wrap).
      */}
      <div
        role="tablist"
        aria-label="News categories"
        data-testid="v2-news-category-tabs"
        className="flex flex-wrap items-center gap-1 w-full min-w-0"
      >
        {NEWS_READER_CATEGORIES.map((pill) => {
          const active = category === pill;
          return (
            <button
              key={pill}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`v2-news-cat-${pill.toLowerCase()}`}
              onClick={() => setCategory(pill)}
              className={`min-h-[44px] px-3 text-[10px] uppercase tracking-widest whitespace-nowrap border ${theme.rounded} ${BTN_TOUCH} ${
                active
                  ? "font-bold border-transparent"
                  : `${theme.border} ${theme.muted} bg-transparent`
              }`}
              style={
                active
                  ? { background: theme.phosphor, color: "#000" }
                  : undefined
              }
            >
              {pill}
            </button>
          );
        })}
      </div>
      <label
        className={fieldLabelClass()}
        data-testid="v2-news-search-label"
      >
        <span className={theme.muted}>Search local archive</span>
        <input
          data-testid="v2-news-search"
          className={fieldClass({ theme })}
          placeholder="Search titles, sources…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>

      {loading && (
        <p className={theme.muted} data-testid="v2-news-loading">
          Loading…
        </p>
      )}
      {error && <p className={theme.warn}>{error}</p>}

      {searching && (
        <p className={`text-[11px] ${theme.muted}`} data-testid="v2-news-query-echo">
          Results for “{query.trim()}”
        </p>
      )}

      {!loading && results.length === 0 ? (
        <p className={theme.muted} data-testid="v2-news-empty">
          {newsEmptyCopy({ archiveCount: articles.length, searching })}
        </p>
      ) : results.length > 0 ? (
        <div className="flex flex-col gap-4 w-full" data-testid="v2-news-list">
          {lead && (
            <div className="grid grid-cols-1 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-3">
              <div className="min-h-0" data-testid="v2-news-lead">
                <NewsCard article={lead} theme={theme} variant="lead" asOf={asOf} />
              </div>
              {supporting.length > 0 && (
                <div
                  data-testid="v2-news-supporting"
                  className={
                    supporting.length === 1
                      ? "grid grid-cols-1 gap-2"
                      : "grid grid-cols-2 gap-2 md:grid-cols-1"
                  }
                >
                  {supporting.map((it) => (
                    <NewsCard
                      key={it.id}
                      article={it}
                      theme={theme}
                      variant="supporting"
                      asOf={asOf}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
          {more.length > 0 && (
            <div data-testid="v2-news-more" className="space-y-2">
              <div
                className={`text-[11px] uppercase tracking-widest ${theme.muted} border-b ${theme.border} pb-1`}
              >
                MORE
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {more.map((it) => (
                  <NewsCard
                    key={it.id}
                    article={it}
                    theme={theme}
                    variant="more"
                    asOf={asOf}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </section>
  );
}
