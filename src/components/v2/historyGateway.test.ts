/**
 * @file historyGateway.test.ts
 * @description Map Hyperliquid fills onto V2 PnL History rows
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  mapFillType,
  mapHlFillsToHistory,
  fetchV2PnlHistory,
  setV2HistoryFetcher,
  loadV2PnlHistory,
  formatFillTimeHkt,
  oldestFillTimeMs
} from "./historyGateway";
import type { HlUserFill } from "@/components/terminal/hyperliquid/info";

vi.mock("@/components/terminal/hyperliquid/info", () => ({
  fetchUserFills: vi.fn()
}));

import { fetchUserFills } from "@/components/terminal/hyperliquid/info";

const fill = (over: Partial<HlUserFill> = {}): HlUserFill => ({
  coin: "ETH",
  px: "2000",
  sz: "0.5",
  side: "B",
  time: Date.parse("2026-12-14T12:00:00.000Z"),
  startPosition: "0",
  ...over
});

describe("historyGateway", () => {
  beforeEach(() => {
    setV2HistoryFetcher(null);
    vi.mocked(fetchUserFills).mockReset();
  });

  it("maps buy/sell and dir into in/out/swap", () => {
    expect(mapFillType(fill({ side: "B" }))).toBe("in");
    expect(mapFillType(fill({ side: "A" }))).toBe("out");
    expect(mapFillType(fill({ side: "buy" }))).toBe("in");
    expect(mapFillType(fill({ side: "sell" }))).toBe("out");
    expect(mapFillType(fill({ dir: "Open Long", side: "B" }))).toBe("in");
    expect(mapFillType(fill({ dir: "Open Short", side: "A" }))).toBe("out");
    expect(mapFillType(fill({ dir: "Close Short", side: "B" }))).toBe("swap");
    expect(mapFillType(fill({ side: "X" }))).toBe("swap");
  });

  it("builds chronological rows with usd = qty * px and no fabricated txUrl", () => {
    const rows = mapHlFillsToHistory([
      fill({ tid: 2, time: Date.parse("2026-12-13T00:00:00.000Z"), sz: "1", px: "10" }),
      fill({ tid: 1, time: Date.parse("2026-12-14T00:00:00.000Z"), sz: "2", px: "5", coin: "BTC" })
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.id).toBe("hl-1");
    expect(rows[0]?.asset).toBe("BTC");
    expect(rows[0]?.usd).toBe(10);
    expect(rows[0]?.txUrl).toBeUndefined();
    expect(rows[1]?.usd).toBe(10);
  });

  it("links the Hyperliquid explorer when a fill has a real hash", () => {
    const hash = "0x957fb2cd520a46a096f9044b0015370201a500b2ed0d657239485e20110e208b";
    const rows = mapHlFillsToHistory([
      fill({ tid: 3, hash }),
      fill({ tid: 4, hash: "0x" + "0".repeat(64) }),
      fill({ tid: 5, hash: "not-a-hash" })
    ]);
    const byId = Object.fromEntries(rows.map((r) => [r.id, r.txUrl]));
    expect(byId["hl-3"]).toBe("https://app.hyperliquid.xyz/explorer/tx/" + hash);
    expect(byId["hl-4"]).toBeUndefined();
    expect(byId["hl-5"]).toBeUndefined();
  });

  it("skips zero-size fills", () => {
    expect(mapHlFillsToHistory([fill({ sz: "0" })])).toHaveLength(0);
  });

  it("fetchV2PnlHistory returns ok rows or error", async () => {
    vi.mocked(fetchUserFills).mockResolvedValueOnce([
      fill({ tid: 9, closedPnl: "1.5", time: 1_700_000_000_000 })
    ]);
    const ok = await fetchV2PnlHistory("0xabc");
    expect(ok.status).toBe("ok");
    if (ok.status === "ok") {
      expect(ok.rows[0]?.id).toBe("hl-9");
      expect(ok.rows[0]?.closedPnlUsd).toBe(1.5);
      expect(ok.sourceFillCount).toBe(1);
      expect(ok.oldestFillTimeMs).toBe(1_700_000_000_000);
    }

    vi.mocked(fetchUserFills).mockRejectedValueOnce(new Error("down"));
    const err = await fetchV2PnlHistory("0xabc");
    expect(err.status).toBe("error");
  });

  it("loadV2PnlHistory uses injected fetcher", async () => {
    setV2HistoryFetcher(async () => ({
      status: "ok",
      rows: [],
      sourceFillCount: 0,
      oldestFillTimeMs: null
    }));
    const res = await loadV2PnlHistory("0xabc");
    expect(res).toEqual({
      status: "ok",
      rows: [],
      sourceFillCount: 0,
      oldestFillTimeMs: null
    });
  });

  it("loadV2PnlHistory defaults to fetchV2PnlHistory when no fetcher set", async () => {
    setV2HistoryFetcher(null);
    vi.mocked(fetchUserFills).mockResolvedValueOnce([]);
    const res = await loadV2PnlHistory("0xabc");
    expect(res).toEqual({
      status: "ok",
      rows: [],
      sourceFillCount: 0,
      oldestFillTimeMs: null
    });
    expect(fetchUserFills).toHaveBeenCalled();
  });

  it("mapHlFillsToHistory drops fills without time and builds id without tid", () => {
    const rows = mapHlFillsToHistory([
      fill({ time: undefined as unknown as number }),
      fill({ tid: undefined, oid: 7, time: 1_700_000_000_000, px: "bad" })
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toContain("hl-1700000000000");
    expect(rows[0]?.usd).toBeNull();
  });

  it("formatFillTimeHkt shows Hong Kong time without milliseconds", () => {
    expect(formatFillTimeHkt("2026-12-18T01:17:51.053Z")).toBe(
      "18 Dec 2026, 09:17:51 HKT"
    );
    expect(formatFillTimeHkt("not-a-time")).toBe("—");
    expect(formatFillTimeHkt(Number.NaN)).toBe("—");
  });

  it("oldestFillTimeMs picks the earliest valid fill time", () => {
    expect(
      oldestFillTimeMs([
        fill({ time: 300 }),
        fill({ time: 100 }),
        fill({ time: undefined as unknown as number })
      ])
    ).toBe(100);
    expect(oldestFillTimeMs([])).toBeNull();
  });
});
