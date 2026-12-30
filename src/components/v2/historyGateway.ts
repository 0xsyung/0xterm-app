/**
 * @file historyGateway.ts
 * @description Lazy PnL History loader from Hyperliquid userFills (real rows only)
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
import {
  fetchUserFills,
  type HlUserFill
} from "@/components/terminal/hyperliquid/info";
import type { HlNetwork } from "@/components/terminal/hyperliquid/config";
import type { V2PnlHistoryRow } from "./screens/PnlScreen";

export type V2HistoryResult =
  | {
      status: "ok";
      rows: V2PnlHistoryRow[];
      sourceFillCount: number;
      oldestFillTimeMs: number | null;
    }
  | { status: "error"; message: string };

export type V2HistoryFetcher = (
  userAddress: string,
  network?: HlNetwork
) => Promise<V2HistoryResult>;

let fetcher: V2HistoryFetcher | null = null;

export function setV2HistoryFetcher(next: V2HistoryFetcher | null): void {
  fetcher = next;
}

const HL_EXPLORER_TX = "https://app.hyperliquid.xyz/explorer/tx/";
const HL_TESTNET_EXPLORER_TX =
  "https://app.hyperliquid-testnet.xyz/explorer/tx/";

const HKT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec"
] as const;

/** Format a fill time in Hong Kong (UTC+8, no DST). Unknown → —. */
export function formatFillTimeHkt(isoOrMs: string | number): string {
  const ms =
    typeof isoOrMs === "number" ? isoOrMs : Date.parse(String(isoOrMs));
  if (!Number.isFinite(ms)) return "—";
  const hkt = new Date(ms + 8 * 60 * 60 * 1000);
  const day = hkt.getUTCDate();
  const month = HKT_MONTHS[hkt.getUTCMonth()];
  const year = hkt.getUTCFullYear();
  const hh = String(hkt.getUTCHours()).padStart(2, "0");
  const mm = String(hkt.getUTCMinutes()).padStart(2, "0");
  const ss = String(hkt.getUTCSeconds()).padStart(2, "0");
  return `${day} ${month} ${year}, ${hh}:${mm}:${ss} HKT`;
}

/** Link a fill only when Hyperliquid returned a real transaction hash. */
function hlTxLink(
  hash: string | undefined,
  network: HlNetwork = "mainnet"
): { txUrl?: string } {
  if (!hash) return {};
  const h = hash.trim().toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(h)) return {};
  if (/^0x0+$/.test(h)) return {};
  const base = network === "testnet" ? HL_TESTNET_EXPLORER_TX : HL_EXPLORER_TX;
  return { txUrl: base + h };
}

function parseClosedPnlUsd(fill: HlUserFill): number | null {
  if (fill.closedPnl == null || fill.closedPnl === "") return null;
  const n = Number(fill.closedPnl);
  return Number.isFinite(n) ? n : null;
}

/** Map HL side/dir onto in | out | swap for the History table. */
export function mapFillType(fill: HlUserFill): string {
  const dir = (fill.dir || "").toLowerCase();
  if (dir.includes("open") && dir.includes("long")) return "in";
  if (dir.includes("open") && dir.includes("short")) return "out";
  if (dir.includes("close")) return "swap";
  const side = (fill.side || "").toLowerCase();
  if (side === "b" || side === "buy") return "in";
  if (side === "a" || side === "sell") return "out";
  return "swap";
}

export function oldestFillTimeMs(
  fills: readonly HlUserFill[]
): number | null {
  let oldest: number | null = null;
  for (const f of fills) {
    if (!f || f.time == null || !Number.isFinite(f.time)) continue;
    if (oldest == null || f.time < oldest) oldest = f.time;
  }
  return oldest;
}

export function mapHlFillsToHistory(
  fills: readonly HlUserFill[],
  network: HlNetwork = "mainnet"
): V2PnlHistoryRow[] {
  const rows: V2PnlHistoryRow[] = [];
  for (const f of fills) {
    if (!f || f.time == null || !Number.isFinite(f.time)) continue;
    const qtyNum = Number(f.sz);
    const pxNum = Number(f.px);
    if (!Number.isFinite(qtyNum) || qtyNum === 0) continue;
    const usd =
      Number.isFinite(pxNum) && pxNum > 0 ? Math.abs(qtyNum) * pxNum : null;
    const id =
      f.tid != null
        ? `hl-${f.tid}`
        : `hl-${f.time}-${f.coin}-${f.oid ?? ""}`;
    rows.push({
      id,
      time: new Date(f.time).toISOString(),
      type: mapFillType(f),
      asset: f.coin,
      qty: String(f.sz),
      usd,
      closedPnlUsd: parseClosedPnlUsd(f),
      ...hlTxLink(f.hash, network),
    });
  }
  rows.sort((a, b) => Date.parse(b.time) - Date.parse(a.time));
  return rows;
}

export async function fetchV2PnlHistory(
  userAddress: string,
  network: HlNetwork = "mainnet"
): Promise<V2HistoryResult> {
  try {
    const fills = await fetchUserFills(network, userAddress);
    return {
      status: "ok",
      rows: mapHlFillsToHistory(fills, network),
      sourceFillCount: fills.length,
      oldestFillTimeMs: oldestFillTimeMs(fills)
    };
  } catch (e) {
    return {
      status: "error",
      message: e instanceof Error ? e.message : "History unavailable."
    };
  }
}

export async function loadV2PnlHistory(
  userAddress: string,
  network: HlNetwork = "mainnet"
): Promise<V2HistoryResult> {
  if (!fetcher) {
    fetcher = fetchV2PnlHistory;
  }
  return fetcher(userAddress, network);
}
