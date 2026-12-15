/**
 * @file pnlDerive.test.ts
 * @description Period filter + summary/cost-basis honesty for V2 PnL
 */
import { describe, expect, it } from "vitest";
import {
  deriveCostBasis,
  derivePnlSummary,
  filterHistoryByPeriod,
  isPnlGloballyEmpty,
  periodCutoffMs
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
