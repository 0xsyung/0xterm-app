/**
 * @file HoldingsScreen.tsx
 * @description V2 Holdings H1–H4 (#295)
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
"use client";

import { useEffect, useMemo, useState } from "react";
import { useAccount } from "wagmi";
import type { ThemeConfig } from "@/components/terminal/types";
import {
  loadV2OpenPositions,
  type V2OpenPosition
} from "../positionsGateway";
import { BTN_TOUCH, btnClass } from "@/components/terminal/ui/buttonClasses";
import {
  v2ChainChipsForMode,
  type V2ChainChipId
} from "../nav";
import { useV2 } from "../V2Context";

export type V2HoldingRow = {
  symbol: string;
  chainId: number;
  chainLabel: string;
  qty: string;
  valueUsd: number | null;
  change24h: number | null;
  pctOfPortfolio: number | null;
  /** Present when mapped from portfolio — used for PnL snapshot keys. */
  type?: "native" | "erc20" | "vault" | "poly";
  address?: string;
  priceUsd?: number | null;
};

function formatUsd(n: number | null): string {
  if (n == null || Number.isNaN(n)) return "—";
  return n.toLocaleString(undefined, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2
  });
}

function formatPct(n: number | null): string {
  if (n == null || Number.isNaN(n)) return "—";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(2)}%`;
}

export type V2HoldingsStatus = "idle" | "loading" | "ok" | "error";

export default function HoldingsScreen({
  theme,
  isConnected,
  holdings,
  holdingsStatus = "ok",
  onConnect
}: {
  theme: ThemeConfig;
  isConnected: boolean;
  holdings: V2HoldingRow[];
  /** Distinguishes loading / failed / empty. Default ok for presentational tests. */
  holdingsStatus?: V2HoldingsStatus;
  onConnect: () => void;
}) {
  const { goTrade, networkMode } = useV2();
  const chainChips = useMemo(
    () => v2ChainChipsForMode(networkMode),
    [networkMode]
  );
  const hlNetwork = networkMode === "testnet" ? "testnet" : "mainnet";
  const [chip, setChip] = useState<V2ChainChipId>("all");
  const [selectedEntry, setSelectedEntry] = useState<{
    owner: string | undefined;
    row: V2HoldingRow;
  } | null>(null);
  const [showPositions, setShowPositions] = useState(false);
  const { address: walletAddress } = useAccount();
  const selected =
    selectedEntry && selectedEntry.owner === walletAddress
      ? selectedEntry.row
      : null;
  const setSelected = (row: V2HoldingRow | null) =>
    setSelectedEntry(row ? { owner: walletAddress, row } : null);
  const [positionsStatus, setPositionsStatus] = useState<
    "idle" | "loading" | "ok" | "error"
  >("idle");
  const [positions, setPositions] = useState<V2OpenPosition[]>([]);
  const activeChip: V2ChainChipId = chainChips.some((c) => c.id === chip)
    ? chip
    : "all";

  useEffect(() => {
    if (!showPositions || !walletAddress) {
      setPositionsStatus("idle");
      setPositions([]);
      return;
    }
    let cancelled = false;
    setPositions([]);
    setPositionsStatus("loading");
    void loadV2OpenPositions(walletAddress, hlNetwork).then(
      (res) => {
        if (cancelled) return;
        if (res.status === "ok") {
          setPositions(res.positions);
          setPositionsStatus("ok");
        } else {
          setPositions([]);
          setPositionsStatus("error");
        }
      },
      () => {
        if (cancelled) return;
        setPositions([]);
        setPositionsStatus("error");
      }
    );
    return () => {
      cancelled = true;
    };
  }, [showPositions, walletAddress, hlNetwork]);

  const filtered = useMemo(() => {
    if (activeChip === "all") return holdings;
    const meta = chainChips.find((c) => c.id === activeChip);
    if (!meta || meta.chainId == null) return holdings;
    return holdings.filter((h) => h.chainId === meta.chainId);
  }, [holdings, activeChip, chainChips]);

  const totalUsd = useMemo(() => {
    if (holdingsStatus === "loading" || holdingsStatus === "idle") return null;
    if (holdingsStatus === "error") return null;
    return filtered.reduce(
      (acc, h) => acc + (h.valueUsd != null ? h.valueUsd : 0),
      0
    );
  }, [filtered, holdingsStatus]);

  // Weighted 24h over the rows under the selected chip. A row is covered when it
  // has a USD value and its own 24h change; a missing change is never counted as 0.
  // `partial` is true when some listed rows are covered and some are not.
  const change24hSummary = useMemo((): {
    change: number | null;
    partial: boolean;
  } => {
    const none = { change: null, partial: false };
    if (holdingsStatus !== "ok") return none;
    const priced = filtered.filter((h) => h.change24h != null && h.valueUsd != null);
    if (!priced.length) return none;
    const w = priced.reduce((a, h) => a + (h.valueUsd || 0), 0);
    if (w <= 0) return none;
    const change = priced.reduce(
      (a, h) => a + ((h.change24h || 0) * (h.valueUsd || 0)) / w,
      0
    );
    return { change, partial: priced.length < filtered.length };
  }, [filtered, holdingsStatus]);
  const change24h = change24hSummary.change;
  const change24hPartial =
    change24hSummary.partial && change24h != null && !Number.isNaN(change24h);

  if (!isConnected) {
    return (
      <section
        data-testid="v2-holdings"
        className={`flex flex-col gap-4 p-4 ${theme.text}`}
      >
        <h1 className={`text-lg font-bold ${theme.primary}`}>Holdings</h1>
        <p className={theme.muted}>
          Connect a wallet to view unified multi-chain balances in USD.
        </p>
        <button
          type="button"
          data-testid="v2-holdings-connect"
          onClick={onConnect}
          className={btnClass({ theme, variant: "primary", size: "lg", className: "self-start w-fit" })}
          style={{ background: theme.phosphor, color: "#000" }}
        >
          Connect
        </button>
      </section>
    );
  }

  if (selected) {
    return (
      <section
        data-testid="v2-holdings-detail"
        className={`flex flex-col gap-3 p-4 ${theme.text}`}
      >
        <button
          type="button"
          className={btnClass({ theme, variant: "ghost", size: "md" })}
          onClick={() => setSelected(null)}
        >
          ← Back
        </button>
        <h2 className={`text-base font-bold ${theme.primary}`}>
          {selected.symbol}
        </h2>
        <p className={`text-sm ${theme.muted}`}>
          {selected.chainLabel} · {selected.qty} · {formatUsd(selected.valueUsd)}
        </p>
        <div className="flex flex-wrap gap-2">
          {(["send", "receive", "swap"] as const).map((action) => (
            <button
              key={action}
              type="button"
              data-testid={`v2-holding-action-${action}`}
              className={btnClass({
                theme,
                variant: "secondary",
                size: "lg",
                className: "capitalize min-h-[44px]"
              })}
              onClick={() =>
                goTrade({
                  action,
                  symbol: selected.symbol,
                  chainId: selected.chainId
                })
              }
            >
              {action}
            </button>
          ))}
        </div>
      </section>
    );
  }

  if (showPositions) {
    const formatPx = (n: number | null) =>
      n == null || !Number.isFinite(n) ? "—" : n.toLocaleString(undefined, { maximumFractionDigits: 6 });
    const formatPnl = (n: number | null) => {
      if (n == null || !Number.isFinite(n)) return "—";
      const sign = n > 0 ? "+" : "";
      return sign + n.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 2 });
    };
    return (
      <section
        data-testid="v2-holdings-positions"
        className={"flex flex-col gap-3 p-4 " + theme.text}
      >
        <button
          type="button"
          className={btnClass({ theme, variant: "ghost", size: "md" })}
          onClick={() => setShowPositions(false)}
        >
          ← Back
        </button>
        <h2 className={"text-base font-bold " + theme.primary}>Positions</h2>
        {positionsStatus === "loading" || positionsStatus === "idle" ? (
          <p className={theme.muted} data-testid="v2-positions-loading">
            Loading…
          </p>
        ) : positionsStatus === "error" ? (
          <p className={theme.warn} data-testid="v2-positions-error">
            Positions unavailable.
          </p>
        ) : positions.length === 0 ? (
          <p className={theme.muted} data-testid="v2-positions-empty">
            No open positions.
          </p>
        ) : (
          <ul className="flex flex-col gap-1" data-testid="v2-positions-list">
            {positions.map((pos) => (
              <li
                key={pos.coin + ":" + pos.side}
                data-testid="v2-position-row"
                className={
                  "border " +
                  theme.border +
                  " " +
                  theme.cardBg +
                  " " +
                  theme.rounded +
                  " p-3 min-h-[44px]"
                }
              >
                <div className="flex flex-col gap-1 md:flex-row md:items-center md:justify-between md:gap-3">
                  <div className="min-w-0">
                    <div className={"font-bold text-sm " + theme.primary}>
                      {pos.coin}{" "}
                      <span className={"text-[10px] uppercase " + theme.muted}>
                        {pos.side}
                      </span>
                    </div>
                    <div className={"text-[11px] tabular-nums " + theme.muted}>
                      size {pos.size} · entry {formatPx(pos.entryPx)} · mark{" "}
                      {formatPx(pos.markPx)}
                    </div>
                  </div>
                  <div
                    className={
                      "text-sm tabular-nums font-bold " +
                      (pos.unrealizedPnl != null && pos.unrealizedPnl < 0
                        ? theme.warn
                        : theme.primary)
                    }
                  >
                    {formatPnl(pos.unrealizedPnl)}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }

  return (
    <section
      data-testid="v2-holdings"
      className={`flex flex-col gap-3 p-4 min-h-0 ${theme.text}`}
    >
      <div
        className="flex flex-col items-start gap-2"
        data-testid="v2-holdings-header"
      >
        <div>
          <div className={`text-[10px] uppercase tracking-widest ${theme.muted}`}>
            Portfolio
          </div>
          <div
            className={`text-2xl font-bold tabular-nums ${theme.primary}`}
            data-testid="v2-holdings-total"
          >
            {formatUsd(totalUsd)}
          </div>
          <div
            className={`text-sm tabular-nums ${
              change24h != null && change24h < 0 ? theme.warn : theme.primary
            }`}
            data-testid="v2-holdings-change"
          >
            24h {formatPct(change24h)}
            {change24hPartial ? (
              <span className={theme.muted} data-testid="v2-holdings-change-partial">
                {" · partial"}
              </span>
            ) : null}
          </div>
        </div>
        <button
          type="button"
          data-testid="v2-holdings-positions-link"
          className={btnClass({
            theme,
            variant: "secondary",
            size: "md",
            className: "self-start w-fit min-h-[44px]"
          })}
          onClick={() => setShowPositions(true)}
        >
          Positions
        </button>
      </div>

      <div
        className="flex flex-wrap gap-1"
        data-testid="v2-chain-chips"
        role="group"
        aria-label="Chain filter"
      >
        {chainChips.map((c) => {
          const active = activeChip === c.id;
          return (
            <button
              key={c.id}
              type="button"
              data-testid={`v2-chain-chip-${c.id}`}
              aria-pressed={active}
              onClick={() => setChip(c.id as V2ChainChipId)}
              className={`shrink-0 min-h-[44px] px-3 text-[10px] uppercase tracking-widest border ${theme.rounded} ${BTN_TOUCH} ${
                active
                  ? "font-bold border-transparent"
                  : `${theme.border} ${theme.muted} bg-transparent`
              }`}
              style={
                active
                  ? { background: theme.phosphor, color: "#000" }
                  : undefined
              }
            >
              {c.label}
            </button>
          );
        })}
      </div>

      {holdingsStatus === "loading" || holdingsStatus === "idle" ? (
        <p className={theme.muted} data-testid="v2-holdings-loading">
          Loading…
        </p>
      ) : holdingsStatus === "error" ? (
        <p className={theme.warn} data-testid="v2-holdings-error">
          Holdings unavailable.
        </p>
      ) : filtered.length === 0 ? (
        <p className={theme.muted} data-testid="v2-holdings-empty">
          No assets match this filter.
        </p>
      ) : (
        <ul className="flex flex-col gap-1" data-testid="v2-holdings-list">
          {filtered.map((h, idx) => (
            <li key={`${h.chainId}:${h.address || h.type || ""}:${h.symbol}:${idx}`}>
              <button
                type="button"
                className={`w-full text-left min-h-[44px] px-3 py-2 border ${theme.border} ${theme.cardBg} ${theme.rounded} ${BTN_TOUCH}`}
                onClick={() => setSelected(h)}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className={`font-bold text-sm ${theme.primary}`}>
                      {h.symbol}{" "}
                      <span className={`text-[10px] ${theme.muted}`}>
                        {h.chainLabel}
                      </span>
                    </div>
                    <div className={`text-[11px] tabular-nums ${theme.muted}`}>
                      {h.qty}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm tabular-nums font-bold">
                      {formatUsd(h.valueUsd)}
                    </div>
                    <div className={`text-[10px] ${theme.muted}`}>
                      {h.pctOfPortfolio != null
                        ? `${h.pctOfPortfolio.toFixed(1)}%`
                        : "—"}
                    </div>
                  </div>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
