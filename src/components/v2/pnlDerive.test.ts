/**
 * @file pnlDerive.test.ts
 * @description Period filter + summary/cost-basis honesty for V2 PnL
 */
import { describe, expect, it } from "vitest";
import {
  combinePnlTotal,
  computeRealizedUsd,
  deriveCostBasis,
  derivePnlSummary,
  filterHistoryByPeriod,
  historyCapHidesOlder,
  isPnlGloballyEmpty,
  periodCutoffMs,
  pnlSummaryExplainLines,
  realizedCoversPeriod,
  HL_USER_FILLS_CAP
} from "./pnlDerive";
import type { V2PnlHistoryRow } from "./screens/PnlScreen";

const holding = {
  symbol: "ETH",
  chainId: 1,
  chainLabel: "Ethereum",
  qty: "2",
  valueUsd: 6000,
  change24h: 1,
  pctOfPortfolio: 100,
  type: "native" as const,
  priceUsd: 3000
};

describe("pnlDerive period filter", () => {
  const now = Date.parse("2026-12-14T00:00:00.000Z");
  const history: V2PnlHistoryRow[] = [
    {
      id: "1",
      time: "2026-12-13T12:00:00.000Z",
      type: "in",
      asset: "ETH",
      qty: "1",
      usd: 3000
    },
    {
      id: "2",
      time: "2026-11-01T12:00:00.000Z",
      type: "out",
      asset: "ETH",
      qty: "0.5",
      usd: 1000
    }
  ];

  it("All keeps every row; 24h drops older rows", () => {
    expect(filterHistoryByPeriod(history, "All", now)).toHaveLength(2);
    expect(filterHistoryByPeriod(history, "24h", now).map((r) => r.id)).toEqual([
      "1"
    ]);
    expect(periodCutoffMs("All", now)).toBeNull();
    expect(periodCutoffMs("24h", now)).toBe(now - 24 * 60 * 60 * 1000);
  });
});

describe("pnlDerive summary and cost basis", () => {
  it("shows em dash unknowns; never invents $0.00 realized", () => {
    const empty = derivePnlSummary([], null);
    expect(empty.unrealizedUsd).toBeNull();
    expect(empty.realizedUsd).toBeNull();
    expect(empty.totalUsd).toBeNull();

    const snap = {
      label: "t",
      timestamp: 1,
      holdings: { "1:ETH": { price: 2800, balance: "2" } }
    };
    const withSnap = derivePnlSummary([holding], snap);
    expect(withSnap.unrealizedUsd).toBeCloseTo(400);
    expect(withSnap.realizedUsd).toBeNull();
    expect(withSnap.totalUsd).toBeCloseTo(400);

    const basis = deriveCostBasis([holding], snap);
    expect(basis).toHaveLength(1);
    expect(basis[0]?.avgCostUsd).toBe(2800);
    expect(basis[0]?.basisFromSnapshot).toBe(true);
    expect(basis[0]?.chainLabel).toBe("Ethereum");
    expect(basis[0]?.chainId).toBe(1);
  });

  it("global empty only with no holdings, snapshot, or history", () => {
    expect(isPnlGloballyEmpty(0, null, 0)).toBe(true);
    expect(isPnlGloballyEmpty(1, null, 0)).toBe(false);
    expect(
      isPnlGloballyEmpty(0, { label: "", timestamp: 0, holdings: { a: { price: 1, balance: "1" } } }, 0)
    ).toBe(false);
  });
});

describe("pnlDerive extra branches", () => {
  it("covers 7d and 30d cutoffs and realized-only total", () => {
    const now = Date.parse("2026-12-14T00:00:00.000Z");
    expect(periodCutoffMs("7d", now)).toBe(now - 7 * 24 * 60 * 60 * 1000);
    expect(periodCutoffMs("30d", now)).toBe(now - 30 * 24 * 60 * 60 * 1000);
    const onlyRealized = derivePnlSummary([], null, { realizedUsd: 12 });
    expect(onlyRealized.realizedUsd).toBe(12);
    expect(onlyRealized.totalUsd).toBe(12);
  });

  it("cost basis without snapshot leaves avg as em-dash source", () => {
    const basis = deriveCostBasis(
      [
        {
          symbol: "ETH",
          chainId: 1,
          chainLabel: "Ethereum",
          qty: "1",
          valueUsd: 3000,
          change24h: null,
          pctOfPortfolio: 100,
          priceUsd: 3000
        }
      ],
      null
    );
    expect(basis[0]?.avgCostUsd).toBeNull();
    expect(basis[0]?.basisFromSnapshot).toBe(false);
    expect(basis[0]?.markUsd).toBe(3000);
  });
});


describe("pnlDerive realized and cap", () => {
  const now = Date.parse("2026-12-18T12:00:00.000Z");
  const row = (
    over: Partial<V2PnlHistoryRow> & Pick<V2PnlHistoryRow, "id" | "time">
  ): V2PnlHistoryRow => ({
    type: "swap",
    asset: "ETH",
    qty: "1",
    usd: 10,
    closedPnlUsd: 1,
    ...over
  });

  it("empty complete history yields realized 0", () => {
    expect(
      computeRealizedUsd([], "All", {
        historyStatus: "ok",
        sourceFillCount: 0,
        oldestFillTimeMs: null,
        nowMs: now
      })
    ).toBe(0);
  });

  it("2000-fill All does not cover; shorter windows can when oldest is before cutoff", () => {
    expect(realizedCoversPeriod(HL_USER_FILLS_CAP, now - 1000, "All", now)).toBe(
      false
    );
    expect(historyCapHidesOlder(HL_USER_FILLS_CAP, now - 1000, "All", now)).toBe(
      true
    );
    const oldestBefore24h = now - 25 * 60 * 60 * 1000;
    expect(
      realizedCoversPeriod(HL_USER_FILLS_CAP, oldestBefore24h, "24h", now)
    ).toBe(true);
    expect(
      historyCapHidesOlder(HL_USER_FILLS_CAP, oldestBefore24h, "24h", now)
    ).toBe(false);
    const oldestInside24h = now - 60 * 60 * 1000;
    expect(
      realizedCoversPeriod(HL_USER_FILLS_CAP, oldestInside24h, "24h", now)
    ).toBe(false);
    expect(
      historyCapHidesOlder(HL_USER_FILLS_CAP, oldestInside24h, "24h", now)
    ).toBe(true);
  });

  it("sums closedPnl in period and refuses a missing closedPnl", () => {
    const history = [
      row({ id: "a", time: new Date(now - 1000).toISOString(), closedPnlUsd: 2 }),
      row({ id: "b", time: new Date(now - 2000).toISOString(), closedPnlUsd: -0.5 })
    ];
    expect(
      computeRealizedUsd(history, "24h", {
        historyStatus: "ok",
        sourceFillCount: 2,
        oldestFillTimeMs: now - 2000,
        nowMs: now
      })
    ).toBeCloseTo(1.5);

    const missing = [
      row({ id: "a", time: new Date(now - 1000).toISOString(), closedPnlUsd: null })
    ];
    expect(
      computeRealizedUsd(missing, "24h", {
        historyStatus: "ok",
        sourceFillCount: 1,
        oldestFillTimeMs: now - 1000,
        nowMs: now
      })
    ).toBeNull();
  });

  it("history error and loading leave realized unknown", () => {
    expect(
      computeRealizedUsd([], "All", {
        historyStatus: "error",
        sourceFillCount: 0,
        oldestFillTimeMs: null,
        nowMs: now
      })
    ).toBeNull();
    expect(
      computeRealizedUsd([], "All", {
        historyStatus: "loading",
        sourceFillCount: 0,
        oldestFillTimeMs: null,
        nowMs: now
      })
    ).toBeNull();
  });

  it("combinePnlTotal and explain lines follow the lock order", () => {
    expect(combinePnlTotal(null, null)).toBeNull();
    expect(combinePnlTotal(5, null)).toBe(5);
    expect(combinePnlTotal(null, 3)).toBe(3);
    expect(combinePnlTotal(5, 3)).toBe(8);

    const cutOff = pnlSummaryExplainLines({
      unrealizedUsd: null,
      realizedUsd: null,
      totalUsd: null,
      historyStatus: "ok",
      sourceFillCount: HL_USER_FILLS_CAP,
      oldestFillTimeMs: now - 1000,
      period: "All",
      nowMs: now
    });
    expect(cutOff[0]).toMatch(/no recorded cost basis/);
    expect(cutOff[1]).toMatch(/older Hyperliquid fills/);

    const histFail = pnlSummaryExplainLines({
      unrealizedUsd: null,
      realizedUsd: null,
      totalUsd: null,
      historyStatus: "error",
      sourceFillCount: 0,
      oldestFillTimeMs: null,
      period: "All",
      nowMs: now
    });
    expect(histFail.some((l) => /history is unavailable/.test(l))).toBe(true);

    const known = pnlSummaryExplainLines({
      unrealizedUsd: null,
      realizedUsd: 0,
      totalUsd: 0,
      historyStatus: "ok",
      sourceFillCount: 0,
      oldestFillTimeMs: null,
      period: "All",
      nowMs: now
    });
    expect(known).toContain(
      "Realized is closed PnL from Hyperliquid fills in this period."
    );
    expect(known).toContain("Total is the known side only.");
  });
});
