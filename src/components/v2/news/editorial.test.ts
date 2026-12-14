/**
 * @file editorial.test.ts
 * @description Future-dated lead ordering, excerpt read time, Sentiment empty copy
 */
import { describe, expect, it } from "vitest";
import {
  estimateReadTimeFromExcerpt,
  formatNewsCardDate,
  isFutureDated,
  newsEmptyCopy,
  sortNewsForEditorial
} from "./editorial";
import type { StoredNewsArticle } from "./store";

function article(
  partial: Partial<StoredNewsArticle> & Pick<StoredNewsArticle, "id" | "title" | "publishedAt" | "ingestedAt">
): StoredNewsArticle {
  return {
    summary: "",
    body: "",
    sourceName: "Test",
    url: "https://example.com/" + partial.id,
    imageUrl: "",
    searchText: partial.title.toLowerCase(),
    ...partial
  };
}

describe("news editorial helpers", () => {
  const asOf = Date.parse("2026-12-14T00:00:00.000Z");

  it("does not let future-dated stories sort ahead of as-of stories", () => {
    const future = article({
      id: "f",
      title: "Future",
      publishedAt: asOf + 60 * 60 * 1000,
      ingestedAt: asOf + 1000
    });
    const current = article({
      id: "c",
      title: "Current",
      publishedAt: asOf - 1000,
      ingestedAt: asOf
    });
    expect(isFutureDated(future.publishedAt, asOf)).toBe(true);
    const sorted = sortNewsForEditorial([future, current], asOf);
    expect(sorted.map((a) => a.id)).toEqual(["c", "f"]);
    expect(formatNewsCardDate(future.publishedAt, asOf)).toBe("—");
  });

  it("read time uses excerpt words and omits when empty", () => {
    expect(estimateReadTimeFromExcerpt("")).toBeNull();
    expect(estimateReadTimeFromExcerpt(undefined)).toBeNull();
    const words = Array.from({ length: 400 }, () => "word").join(" ");
    expect(estimateReadTimeFromExcerpt(words)).toBe(2);
    const shortTitleHeuristicWouldBe1 = "Short headline";
    expect(estimateReadTimeFromExcerpt(shortTitleHeuristicWouldBe1)).toBe(1);
    expect(estimateReadTimeFromExcerpt(words)).not.toBe(1);
  });

  it("Sentiment/category empty uses No matching news when archive has rows", () => {
    expect(newsEmptyCopy({ archiveCount: 0, searching: false })).toBe(
      "No news accumulated yet."
    );
    // Empty archive stays "No news accumulated yet." even while searching.
    expect(newsEmptyCopy({ archiveCount: 0, searching: true })).toBe(
      "No news accumulated yet."
    );
    expect(newsEmptyCopy({ archiveCount: 5, searching: false })).toBe(
      "No matching news."
    );
  });
});
