/**
 * @file sourceCiteLabels.test.ts
 * @description 21 Dec SourceCite distinct labels + duplicate URL collapse
 */
import { describe, expect, it } from "vitest";
import { sourceCiteLabels } from "./IncidentsPanel";

describe("sourceCiteLabels (21 Dec)", () => {
  it("keeps [source] for a single citation", () => {
    const out = sourceCiteLabels([
      {
        id: "a",
        title: "CoinDesk — Story",
        url: "https://example.com/a"
      }
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].label).toBe("[source]");
  });

  it("uses Part N when publishers match (Chainflip)", () => {
    const out = sourceCiteLabels([
      {
        id: "chainflip-part1",
        title:
          "Chainflip — Incident Report Part 1: Bitcoin and Ethereum Vault Exploit",
        url: "https://chainflip.io/blog/part-1"
      },
      {
        id: "chainflip-part2",
        title: "Chainflip — Incident Report Part 2",
        url: "https://chainflip.io/blog/part-2"
      }
    ]);
    expect(out.map((x) => x.label)).toEqual([
      "[source: Part 1]",
      "[source: Part 2]"
    ]);
  });

  it("uses publisher names when they differ", () => {
    const out = sourceCiteLabels([
      {
        id: "pwn",
        title: "pwn.watch — SignalPlus breached",
        url: "https://pwn.watch/a"
      },
      {
        id: "panews",
        title: "PANews — SignalPlus compensation",
        url: "https://panews.com/b"
      }
    ]);
    expect(out.map((x) => x.label)).toEqual([
      "[source: pwn.watch]",
      "[source: PANews]"
    ]);
  });

  it("collapses duplicate URLs to one link", () => {
    const out = sourceCiteLabels([
      {
        id: "coindesk-mb",
        title: "CoinDesk — Mercado",
        url: "https://www.coindesk.com/same"
      },
      {
        id: "hypernative-press",
        title: "Hypernative — Mercado press",
        url: "https://www.coindesk.com/same"
      }
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].source.id).toBe("coindesk-mb");
    expect(out[0].label).toBe("[source]");
  });

  it("falls back to numbered labels when titles do not distinguish", () => {
    const out = sourceCiteLabels([
      {
        id: "a",
        title: "Same Title",
        url: "https://example.com/1"
      },
      {
        id: "b",
        title: "Same Title",
        url: "https://example.com/2"
      }
    ]);
    expect(out.map((x) => x.label)).toEqual(["[source 1]", "[source 2]"]);
  });
});
