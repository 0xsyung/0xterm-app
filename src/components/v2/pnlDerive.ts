/**
 * @file pnlDerive.ts
 * @description Derive V2 PnL summary / cost basis / period-filtered history from holdings + snapshot
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
import {
  computePnl,
  snapKeyForHolding,
  type SnapshotHoldingLike
} from "@/components/terminal/pnlMath";
import type { V2PnlPeriod } from "./nav";
import type {
  V2CostBasisRow,
  V2PnlHistoryRow,
  V2PnlSummary
} from "./screens/PnlScreen";
import type { V2HoldingRow } from "./screens/HoldingsScreen";

export type V2PnlHoldingInput = V2HoldingRow & {
  type?: "native" | "erc20" | "vault" | "poly";
  address?: string;
  priceUsd?: number | null;
};

export type V2Snapshot = {
  label: string;
  timestamp: number;
  holdings: Record<string, SnapshotHoldingLike>;
} | null;

/** Milliseconds cutoff for a period chip; null = All (no cutoff). */
export function periodCutoffMs(
  period: V2PnlPeriod,
  nowMs: number = Date.now()
): number | null {
  switch (period) {
    case "24h":
      return nowMs - 24 * 60 * 60 * 1000;
    case "7d":
      return nowMs - 7 * 24 * 60 * 60 * 1000;
    case "30d":
      return nowMs - 30 * 24 * 60 * 60 * 1000;
    case "All":
    default:
      return null;
  }
}

/** History rows whose time falls in the selected window. */
export function filterHistoryByPeriod(
  history: readonly V2PnlHistoryRow[],
  period: V2PnlPeriod,
  nowMs: number = Date.now()
): V2PnlHistoryRow[] {
  const cutoff = periodCutoffMs(period, nowMs);
  if (cutoff == null) return [...history];
  return history.filter((row) => {
    const t = Date.parse(row.time);
    if (!Number.isFinite(t)) return false;
    return t >= cutoff;
  });
}

function toPnlHolding(h: V2PnlHoldingInput) {
  const qty = parseFloat(h.qty);
  const priceUsd =
    h.priceUsd != null && Number.isFinite(h.priceUsd)
      ? h.priceUsd
      : h.valueUsd != null && Number.isFinite(qty) && qty > 0
        ? h.valueUsd / qty
        : null;
  return {
    chainId: h.chainId,
    symbol: h.symbol,
    type: h.type ?? "native",
    address: h.address,
    balance: h.qty,
    priceUsd,
    valueUsd: h.valueUsd,
    isTestnet: false as const
  };
}

/**
 * Summary cards from live holdings + snapshot.
 * Unrealized = computePnl.pnlPrice when snapshot prices exist; else —.
 * Realized stays — unless a real realized figure is supplied (never invent).
 * Total = both when known; else the known side; else —.
 */
export function derivePnlSummary(
  holdings: readonly V2PnlHoldingInput[],
  snapshot: V2Snapshot,
  opts?: { realizedUsd?: number | null }
): V2PnlSummary {
  const snapHoldings = snapshot?.holdings ?? null;
  const hasSnapPrices =
    !!snapHoldings &&
    Object.values(snapHoldings).some(
      (s) => s && s.price != null && Number.isFinite(s.price)
    );
  const unrealizedUsd = hasSnapPrices
    ? computePnl(holdings.map(toPnlHolding), snapHoldings).pnlPrice
    : null;
  const realizedUsd =
    opts?.realizedUsd != null && Number.isFinite(opts.realizedUsd)
      ? opts.realizedUsd
      : null;
  let totalUsd: number | null = null;
  if (unrealizedUsd != null && realizedUsd != null) {
    totalUsd = unrealizedUsd + realizedUsd;
  } else if (unrealizedUsd != null) {
    totalUsd = unrealizedUsd;
  } else if (realizedUsd != null) {
    totalUsd = realizedUsd;
  }
  return { unrealizedUsd, realizedUsd, totalUsd };
}

/**
 * Cost-basis rows for visible holdings. Avg cost from snapshot price when present.
 * Always list holdings even when avg cost unknown. Empty only when no holdings.
 */
export function deriveCostBasis(
  holdings: readonly V2PnlHoldingInput[],
  snapshot: V2Snapshot
): V2CostBasisRow[] {
  const snapHoldings = snapshot?.holdings ?? null;
  return holdings.map((h) => {
    const row = toPnlHolding(h);
    const key = snapKeyForHolding(row);
    const snap = snapHoldings?.[key];
    const avgCostUsd =
      snap && snap.price != null && Number.isFinite(snap.price)
        ? snap.price
        : null;
    const qty = parseFloat(h.qty);
    const markUsd =
      row.priceUsd != null && Number.isFinite(row.priceUsd)
        ? row.priceUsd
        : null;
    let unrealizedUsd: number | null = null;
    if (
      avgCostUsd != null &&
      markUsd != null &&
      Number.isFinite(qty)
    ) {
      unrealizedUsd = (markUsd - avgCostUsd) * qty;
    } else if (
      avgCostUsd != null &&
      h.valueUsd != null &&
      Number.isFinite(qty)
    ) {
      unrealizedUsd = h.valueUsd - avgCostUsd * qty;
    }
    return {
      symbol: h.symbol,
      chainId: h.chainId,
      chainLabel: h.chainLabel,
      qty: h.qty,
      avgCostUsd,
      markUsd,
      unrealizedUsd,
      basisFromSnapshot: avgCostUsd != null
    };
  });
}

/** True when the global empty line should show. */
export function isPnlGloballyEmpty(
  holdingsCount: number,
  snapshot: V2Snapshot,
  historyCount: number
): boolean {
  const hasSnap =
    !!snapshot &&
    !!snapshot.holdings &&
    Object.keys(snapshot.holdings).length > 0;
  return holdingsCount === 0 && !hasSnap && historyCount === 0;
}
