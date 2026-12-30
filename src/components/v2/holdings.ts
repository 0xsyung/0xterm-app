/**
 * @file holdings.ts
 * @description Map terminal portfolio holdings onto V2 Holdings rows
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
import type { PortfolioHolding } from "@/components/terminal/widgets/PortfolioWidget";
import type { V2HoldingRow } from "./screens/HoldingsScreen";
import { isV2ChainForMode, type V2NetworkMode } from "./networks";

/** True when a fetched balance should appear in Holdings (zeros stay hidden). */
export function hasVisibleBalance(balance: string): boolean {
  const n = Number(balance);
  return Number.isFinite(n) && n > 0;
}

/**
 * Map live portfolio holdings rows to V2 table rows.
 * Hides zero balances, filters to the active V2 chain mode, and never invents qty/USD.
 * Keeps address/type/priceUsd so PnL snapshot keys match.
 */
export function mapPortfolioHoldingsToV2(
  rows: readonly PortfolioHolding[],
  mode: V2NetworkMode = "mainnet"
): V2HoldingRow[] {
  const visible = rows.filter(
    (h) => isV2ChainForMode(h.chainId, mode) && hasVisibleBalance(h.balance)
  );
  const totalUsd = visible.reduce(
    (acc, h) => acc + (h.valueUsd != null ? h.valueUsd : 0),
    0
  );
  return visible.map((h) => ({
    symbol: h.symbol,
    chainId: h.chainId,
    chainLabel: h.chainName,
    qty: h.balance,
    valueUsd: h.valueUsd,
    change24h: h.change24h,
    pctOfPortfolio:
      h.valueUsd != null && totalUsd > 0 ? (h.valueUsd / totalUsd) * 100 : null,
    type: h.type,
    address: h.address,
    priceUsd: h.priceUsd
  }));
}
