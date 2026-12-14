/**
 * @file editorial.ts
 * @description V2 News editorial helpers — future-dated ordering/display + excerpt read time
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
import { formatNewsEditorialDate } from "@/components/terminal/news";
import type { StoredNewsArticle } from "./store";

/** Stories whose publishedAt is more than 15 minutes after as-of are future-dated. */
export const FUTURE_DATE_GRACE_MS = 15 * 60 * 1000;

export function isFutureDated(
  publishedAt: number,
  asOfMs: number,
  graceMs: number = FUTURE_DATE_GRACE_MS
): boolean {
  if (!Number.isFinite(publishedAt) || !Number.isFinite(asOfMs)) return false;
  return publishedAt > asOfMs + graceMs;
}

/**
 * Current (as-of or earlier) stories sort by publishedAt desc first;
 * future-dated stories follow, ordered by ingestedAt desc.
 */
export function sortNewsForEditorial(
  articles: readonly StoredNewsArticle[],
  asOfMs: number
): StoredNewsArticle[] {
  const current: StoredNewsArticle[] = [];
  const future: StoredNewsArticle[] = [];
  for (const a of articles) {
    if (isFutureDated(a.publishedAt, asOfMs)) future.push(a);
    else current.push(a);
  }
  current.sort((a, b) => b.publishedAt - a.publishedAt);
  future.sort((a, b) => b.ingestedAt - a.ingestedAt);
  return [...current, ...future];
}

/** Calendar date for a card: em dash when future-dated vs as-of. */
export function formatNewsCardDate(
  publishedAt: number,
  asOfMs: number
): string {
  if (isFutureDated(publishedAt, asOfMs)) return "—";
  return formatNewsEditorialDate(publishedAt);
}

/**
 * Excerpt-based read time. Returns null when there is no excerpt (omit the segment).
 * minutes = max(1, round(wordCount / 200)).
 */
export function estimateReadTimeFromExcerpt(
  summary: string | null | undefined
): number | null {
  const text = (summary ?? "").trim();
  if (!text) return null;
  const words = text.split(/\s+/).filter(Boolean).length;
  if (words <= 0) return null;
  return Math.max(1, Math.round(words / 200));
}

/** Empty-copy for News list. */
export function newsEmptyCopy(opts: {
  archiveCount: number;
  searching: boolean;
}): string {
  // "No news accumulated yet." only when the local archive is empty,
  // whether or not the user is searching or filtering by category.
  if (opts.archiveCount === 0) {
    return "No news accumulated yet.";
  }
  return "No matching news.";
}
