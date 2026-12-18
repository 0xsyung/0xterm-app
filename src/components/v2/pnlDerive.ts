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


/** Hyperliquid userFills hard cap. */
export const HL_USER_FILLS_CAP = 2000;

/**
 * True when the returned fill set covers the whole selected period for realized PnL.
 * Fewer than 2000 fills → complete. 2000 fills cover a window only when the oldest
 * returned fill is earlier than the period start. All never covers a 2000-fill set.
 */
export function realizedCoversPeriod(
  sourceFillCount: number,
  oldestFillTimeMs: number | null,
  period: V2PnlPeriod,
  nowMs: number = Date.now()
): boolean {
  if (sourceFillCount < HL_USER_FILLS_CAP) return true;
  if (period === "All") return false;
  const cutoff = periodCutoffMs(period, nowMs);
  if (cutoff == null) return false;
  if (oldestFillTimeMs == null || !Number.isFinite(oldestFillTimeMs)) return false;
  return oldestFillTimeMs < cutoff;
}

/**
 * Cap notice when the source returned 2000 fills and older fills in this period
 * may be missing. All always notices a 2000-fill response.
 */
export function historyCapHidesOlder(
  sourceFillCount: number,
  oldestFillTimeMs: number | null,
  period: V2PnlPeriod,
  nowMs: number = Date.now()
): boolean {
  if (sourceFillCount < HL_USER_FILLS_CAP) return false;
  if (period === "All") return true;
  const cutoff = periodCutoffMs(period, nowMs);
  if (cutoff == null) return true;
  if (oldestFillTimeMs == null || !Number.isFinite(oldestFillTimeMs)) return true;
  return oldestFillTimeMs >= cutoff;
}

export type RealizedComputeStatus = "idle" | "loading" | "ok" | "error";

/**
 * Realized USD from Hyperliquid closedPnl on fills in the period, only when the
 * returned set covers the period. Never subtracts fees. Empty complete history → 0.
 */
export function computeRealizedUsd(
  history: readonly V2PnlHistoryRow[],
  period: V2PnlPeriod,
  opts: {
    historyStatus: RealizedComputeStatus;
    sourceFillCount: number;
    oldestFillTimeMs: number | null;
    nowMs?: number;
  }
): number | null {
  const nowMs = opts.nowMs ?? Date.now();
  if (opts.historyStatus === "loading" || opts.historyStatus === "idle") {
    return null;
  }
  if (opts.historyStatus === "error") return null;
  if (
    !realizedCoversPeriod(
      opts.sourceFillCount,
      opts.oldestFillTimeMs,
      period,
      nowMs
    )
  ) {
    return null;
  }
  const rows = filterHistoryByPeriod(history, period, nowMs);
  let sum = 0;
  for (const row of rows) {
    if (row.closedPnlUsd == null || !Number.isFinite(row.closedPnlUsd)) {
      return null;
    }
    sum += row.closedPnlUsd;
  }
  return sum;
}

/** Combine unrealized + realized into Total per the lock. */
export function combinePnlTotal(
  unrealizedUsd: number | null,
  realizedUsd: number | null
): number | null {
  if (unrealizedUsd != null && realizedUsd != null) {
    return unrealizedUsd + realizedUsd;
  }
  if (unrealizedUsd != null) return unrealizedUsd;
  if (realizedUsd != null) return realizedUsd;
  return null;
}

export type PnlSummaryExplainOpts = {
  unrealizedUsd: number | null;
  realizedUsd: number | null;
  totalUsd: number | null;
  historyStatus: RealizedComputeStatus;
  sourceFillCount: number;
  oldestFillTimeMs: number | null;
  period: V2PnlPeriod;
  nowMs?: number;
};

/** Muted explanation lines under Summary cards, lock order. */
export function pnlSummaryExplainLines(
  opts: PnlSummaryExplainOpts
): string[] {
  const lines: string[] = [];
  const nowMs = opts.nowMs ?? Date.now();
  if (opts.unrealizedUsd == null) {
    lines.push(
      "Unrealized is — because no recorded cost basis is stored for this wallet."
    );
  }
  if (opts.realizedUsd == null) {
    if (opts.historyStatus === "error") {
      lines.push("Realized is — because history is unavailable.");
    } else if (
      opts.historyStatus === "ok" &&
      historyCapHidesOlder(
        opts.sourceFillCount,
        opts.oldestFillTimeMs,
        opts.period,
        nowMs
      )
    ) {
      lines.push(
        "Realized is — because older Hyperliquid fills for this period are not included."
      );
    }
    // loading/idle: no extra realized line
  } else {
    lines.push(
      "Realized is closed PnL from Hyperliquid fills in this period."
    );
  }
  const onlyOneKnown =
    (opts.unrealizedUsd != null && opts.realizedUsd == null) ||
    (opts.unrealizedUsd == null && opts.realizedUsd != null);
  if (onlyOneKnown && opts.totalUsd != null) {
    lines.push("Total is the known side only.");
  }
  return lines;
}
