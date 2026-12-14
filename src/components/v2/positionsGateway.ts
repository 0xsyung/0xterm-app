/**
 * @file positionsGateway.ts
 * @description Lazy Hyperliquid clearinghouse positions loader for V2 Holdings Positions
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
import {
  fetchAllMids,
  fetchClearinghouseState,
  midPxForCoin,
  type HlPosition
} from "@/components/terminal/hyperliquid/info";
import type { HlNetwork } from "@/components/terminal/hyperliquid/config";

export type V2OpenPosition = {
  coin: string;
  size: number;
  side: "LONG" | "SHORT";
  entryPx: number | null;
  markPx: number | null;
  unrealizedPnl: number | null;
};

export type V2PositionsResult =
  | { status: "ok"; positions: V2OpenPosition[] }
  | { status: "error"; message: string };

export type V2PositionsFetcher = (
  userAddress: string,
  network?: HlNetwork
) => Promise<V2PositionsResult>;

let fetcher: V2PositionsFetcher | null = null;

export function setV2PositionsFetcher(next: V2PositionsFetcher | null): void {
  fetcher = next;
}

function parseNum(raw: string | undefined | null): number | null {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export function mapHlPositions(
  assetPositions: { position: HlPosition; type: string }[] | undefined,
  mids?: Record<string, string> | null
): V2OpenPosition[] {
  const out: V2OpenPosition[] = [];
  for (const row of assetPositions || []) {
    const p = row.position;
    if (!p) continue;
    const size = Number(p.szi);
    if (!Number.isFinite(size) || size === 0) continue;
    const mid =
      mids != null ? parseNum(midPxForCoin(mids, p.coin) ?? undefined) : null;
    out.push({
      coin: p.coin,
      size,
      side: size > 0 ? "LONG" : "SHORT",
      entryPx: parseNum(p.entryPx),
      markPx: mid,
      unrealizedPnl: parseNum(p.unrealizedPnl)
    });
  }
  return out;
}

export async function fetchV2OpenPositions(
  userAddress: string,
  network: HlNetwork = "mainnet"
): Promise<V2PositionsResult> {
  try {
    const [state, mids] = await Promise.all([
      fetchClearinghouseState(network, userAddress),
      fetchAllMids(network).catch(() => null)
    ]);
    return {
      status: "ok",
      positions: mapHlPositions(state.assetPositions, mids)
    };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "Positions unavailable."
    };
  }
}

export async function loadV2OpenPositions(
  userAddress: string,
  network: HlNetwork = "mainnet"
): Promise<V2PositionsResult> {
  if (!fetcher) {
    fetcher = fetchV2OpenPositions;
  }
  return fetcher(userAddress, network);
}
