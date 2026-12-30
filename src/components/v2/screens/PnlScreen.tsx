/**
 * @file PnlScreen.tsx
 * @description V2 PnL P1–P4 (#295)
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
"use client";

import { useMemo, useState } from "react";
import type { ThemeConfig } from "@/components/terminal/types";
import { BTN_TOUCH, btnClass } from "@/components/terminal/ui/buttonClasses";
import { V2_PNL_PERIODS, type V2PnlPeriod } from "../nav";
import { useV2 } from "../V2Context";
import type { V2HoldingsStatus } from "./HoldingsScreen";
import { formatFillTimeHkt } from "../historyGateway";
import {
  combinePnlTotal,
  computeRealizedUsd,
  filterHistoryByPeriod,
  historyCapHidesOlder,
  isPnlGloballyEmpty,
  pnlSummaryExplainLines
} from "../pnlDerive";

export type V2PnlSummary = {
  unrealizedUsd: number | null;
  realizedUsd: number | null;
  totalUsd: number | null;
};

export type V2CostBasisRow = {
  symbol: string;
  /** Full Holdings chain label (Ethereum, Arbitrum One, …). */
  chainLabel?: string;
  chainId?: number;
  qty: string;
  avgCostUsd: number | null;
  markUsd: number | null;
  unrealizedUsd: number | null;
  /** True when avg cost came from a recorded snapshot. */
  basisFromSnapshot?: boolean;
};

export type V2HistoryStatus = "idle" | "loading" | "ok" | "error";

export type V2PnlHistoryRow = {
  id: string;
  /** ISO timestamp for filtering; display uses Hong Kong time. */
  time: string;
  type: string;
  asset: string;
  qty: string;
  usd: number | null;
  txUrl?: string;
  /** Hyperliquid closedPnl for this fill; null when missing or non-finite. */
  closedPnlUsd?: number | null;
};

function formatUsd(n: number | null): string {
  if (n == null || Number.isNaN(n)) return "—";
  const sign = n > 0 ? "+" : "";
  return sign + n.toLocaleString(undefined, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2
  });
}

/** Prices (avg cost, mark): unsigned USD, or — when unknown. */
function formatUsdPrice(n: number | null): string {
  if (n == null || Number.isNaN(n)) return "—";
  return n.toLocaleString(undefined, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2
  });
}

export default function PnlScreen({
  theme,
  isConnected,
  summary,
  costBasis,
  history,
  historyStatus = "ok",
  historySourceFillCount = 0,
  historyOldestFillTimeMs = null,
  holdingsCount = 0,
  holdingsStatus = "ok",
  hasSnapshot = false,
  onConnect
}: {
  theme: ThemeConfig;
  isConnected: boolean;
  summary: V2PnlSummary;
  costBasis: V2CostBasisRow[];
  history: V2PnlHistoryRow[];
  historyStatus?: V2HistoryStatus;
  historySourceFillCount?: number;
  historyOldestFillTimeMs?: number | null;
  holdingsCount?: number;
  holdingsStatus?: V2HoldingsStatus;
  hasSnapshot?: boolean;
  onConnect: () => void;
}) {
  const { setNav } = useV2();
  const [period, setPeriod] = useState<V2PnlPeriod>("All");
  const [view, setView] = useState<"summary" | "basis" | "history">("summary");

  const filteredHistory = useMemo(
    () => filterHistoryByPeriod(history, period),
    [history, period]
  );

  const realizedUsd = useMemo(
    () =>
      computeRealizedUsd(history, period, {
        historyStatus,
        sourceFillCount: historySourceFillCount,
        oldestFillTimeMs: historyOldestFillTimeMs
      }),
    [
      history,
      period,
      historyStatus,
      historySourceFillCount,
      historyOldestFillTimeMs
    ]
  );

  const displaySummary = useMemo(() => {
    const unrealizedUsd = summary.unrealizedUsd;
    const totalUsd = combinePnlTotal(unrealizedUsd, realizedUsd);
    return { unrealizedUsd, realizedUsd, totalUsd };
  }, [summary.unrealizedUsd, realizedUsd]);

  const explainLines = useMemo(
    () =>
      pnlSummaryExplainLines({
        unrealizedUsd: displaySummary.unrealizedUsd,
        realizedUsd: displaySummary.realizedUsd,
        totalUsd: displaySummary.totalUsd,
        historyStatus,
        sourceFillCount: historySourceFillCount,
        oldestFillTimeMs: historyOldestFillTimeMs,
        period
      }),
    [
      displaySummary,
      historyStatus,
      historySourceFillCount,
      historyOldestFillTimeMs,
      period
    ]
  );

  const showCapNotice = useMemo(
    () =>
      historyStatus === "ok" &&
      historyCapHidesOlder(
        historySourceFillCount,
        historyOldestFillTimeMs,
        period
      ),
    [
      historyStatus,
      historySourceFillCount,
      historyOldestFillTimeMs,
      period
    ]
  );

  const hasReal =
    holdingsCount > 0 || hasSnapshot || history.length > 0;
  const holdingsPending =
    holdingsStatus === "loading" || holdingsStatus === "idle";

  const empty = useMemo(
    () =>
      holdingsStatus === "ok" &&
      historyStatus === "ok" &&
      isPnlGloballyEmpty(
        holdingsCount,
        hasSnapshot
          ? { label: "", timestamp: 0, holdings: { _: { price: null, balance: "0" } } }
          : null,
        history.length
      ),
    [holdingsStatus, historyStatus, holdingsCount, hasSnapshot, history.length]
  );

  const showLoading = holdingsPending && !hasReal;

  if (!isConnected) {
    return (
      <section data-testid="v2-pnl" className={"flex flex-col gap-4 p-4 " + theme.text}>
        <h1 className={"text-lg font-bold " + theme.primary}>PnL</h1>
        <p className={theme.muted}>
          Connect to track cost basis, realized and unrealized PnL in USD.
        </p>
        <button
          type="button"
          data-testid="v2-pnl-connect"
          onClick={onConnect}
          className={btnClass({ theme, variant: "primary", size: "lg", className: "self-start w-fit" })}
          style={{ background: theme.phosphor, color: "#000" }}
        >
          Connect
        </button>
      </section>
    );
  }

  return (
    <section data-testid="v2-pnl" className={"flex flex-col gap-3 p-4 " + theme.text}>
      <div className="flex items-center justify-between gap-2">
        <h1 className={"text-lg font-bold " + theme.primary}>PnL</h1>
        <button
          type="button"
          className={btnClass({ theme, variant: "ghost", size: "md" })}
          onClick={() => setNav("holdings")}
          data-testid="v2-pnl-to-holdings"
        >
          Holdings
        </button>
      </div>

      <div className="flex gap-1 overflow-x-auto" data-testid="v2-pnl-periods">
        {V2_PNL_PERIODS.map((p) => {
          const active = period === p;
          return (
            <button
              key={p}
              type="button"
              aria-pressed={active}
              onClick={() => setPeriod(p)}
              className={
                "shrink-0 min-h-[44px] px-3 text-[10px] uppercase tracking-widest border " +
                theme.rounded +
                " " +
                BTN_TOUCH +
                " " +
                (active
                  ? "font-bold border-transparent"
                  : theme.border + " " + theme.muted)
              }
              style={
                active
                  ? { background: theme.phosphor, color: "#000" }
                  : undefined
              }
            >
              {p}
            </button>
          );
        })}
      </div>

      <div className="flex gap-1" role="tablist" aria-label="PnL views">
        {(
          [
            ["summary", "Summary"],
            ["basis", "Cost basis"],
            ["history", "History"]
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={view === id}
            data-testid={"v2-pnl-view-" + id}
            onClick={() => setView(id)}
            className={btnClass({
              theme,
              variant: view === id ? "primary" : "secondary",
              size: "md"
            })}
            style={
              view === id
                ? { background: theme.phosphor, color: "#000" }
                : undefined
            }
          >
            {label}
          </button>
        ))}
      </div>

      {showLoading ? (
        <p className={theme.muted} data-testid="v2-pnl-loading">
          Loading…
        </p>
      ) : empty ? (
        <p className={theme.muted} data-testid="v2-pnl-empty">
          No PnL history yet.
        </p>
      ) : view === "summary" ? (
        <div className="flex flex-col gap-2" data-testid="v2-pnl-summary">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {(
              [
                ["Unrealized", displaySummary.unrealizedUsd],
                ["Realized", displaySummary.realizedUsd],
                ["Total", displaySummary.totalUsd]
              ] as const
            ).map(([label, value]) => (
              <div
                key={label}
                className={"border " + theme.border + " " + theme.cardBg + " " + theme.rounded + " p-3"}
              >
                <div className={"text-[10px] uppercase tracking-widest " + theme.muted}>
                  {label}
                </div>
                <div
                  className={
                    "text-lg font-bold tabular-nums " +
                    (value != null && value < 0 ? theme.warn : theme.primary)
                  }
                >
                  {formatUsd(value)}
                </div>
              </div>
            ))}
          </div>
          {explainLines.length > 0 ? (
            <div
              className={"flex flex-col gap-1 text-[11px] " + theme.muted}
              data-testid="v2-pnl-summary-explain"
            >
              {explainLines.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          ) : null}
        </div>
      ) : view === "basis" ? (
        <ul className="flex flex-col gap-1" data-testid="v2-pnl-basis">
          {costBasis.length === 0 ? (
            holdingsStatus === "error" ? (
              <li
                className={"list-none " + theme.warn}
                data-testid="v2-pnl-basis-unavailable"
              >
                Holdings unavailable.
              </li>
            ) : holdingsPending ? (
              <li
                className={"list-none " + theme.muted}
                data-testid="v2-pnl-basis-loading"
              >
                Loading…
              </li>
            ) : (
              <li className={"list-none " + theme.muted}>
                No cost basis rows yet.
              </li>
            )
          ) : (
            costBasis.map((row, idx) => (
              <li
                key={`${row.chainId != null ? String(row.chainId) : row.chainLabel || ""}:${row.symbol}:${idx}`}
                className={"border " + theme.border + " " + theme.cardBg + " " + theme.rounded + " p-3 min-h-[44px]"}
              >
                <div className="flex justify-between gap-2">
                  <span className={"font-bold min-w-0 " + theme.primary}>
                    {row.symbol}{" "}
                    {row.chainLabel ? (
                      <span className={"text-[10px] font-normal " + theme.muted}>
                        {row.chainLabel}
                      </span>
                    ) : null}
                  </span>
                  <span className="tabular-nums shrink-0">{formatUsd(row.unrealizedUsd)}</span>
                </div>
                <div className={"text-[11px] " + theme.muted}>
                  qty {row.qty} · avg {formatUsdPrice(row.avgCostUsd)} · mark{" "}
                  {formatUsdPrice(row.markUsd)}
                </div>
                {row.basisFromSnapshot ? (
                  <div className={"text-[10px] mt-1 " + theme.muted}>
                    Basis from on-platform fills and recorded snapshots.
                  </div>
                ) : null}
              </li>
            ))
          )}
        </ul>
      ) : (
        <ul className="flex flex-col gap-1" data-testid="v2-pnl-history">
          {historyStatus === "loading" || historyStatus === "idle" ? (
            <li
              className={"list-none " + theme.muted}
              data-testid="v2-pnl-history-loading"
            >
              Loading…
            </li>
          ) : historyStatus === "error" ? (
            <li
              className={"list-none " + theme.warn}
              data-testid="v2-pnl-history-error"
            >
              History unavailable.
            </li>
          ) : filteredHistory.length === 0 ? (
            <li className={"list-none " + theme.muted}>No ledger rows yet.</li>
          ) : (
            <>
              {showCapNotice ? (
                <li
                  className={"list-none text-[11px] " + theme.muted}
                  data-testid="v2-pnl-history-cap"
                >
                  Showing the latest 2000 fills. Older fills are not shown.
                </li>
              ) : null}
              {filteredHistory.map((row) => (
                <li
                  key={row.id}
                  className={"border " + theme.border + " " + theme.cardBg + " " + theme.rounded + " p-3"}
                >
                  <div className="flex justify-between gap-2 text-sm">
                    <span className="font-bold">
                      {row.type} · {row.asset}
                    </span>
                    <span className="tabular-nums">{formatUsd(row.usd)}</span>
                  </div>
                  <div className={"text-[11px] " + theme.muted}>
                    {formatFillTimeHkt(row.time)} · {row.qty}
                    {row.txUrl ? (
                      <>
                        {" · "}
                        <a
                          href={row.txUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline"
                        >
                          tx
                        </a>
                      </>
                    ) : null}
                  </div>
                </li>
              ))}
            </>
          )}
        </ul>
      )}
    </section>
  );
}
