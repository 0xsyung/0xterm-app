/**
 * @file V2Shell.tsx
 * @description V2 portfolio manager shell (#295) — Holdings/PnL/Move/News/Reports
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAccount, useConfig, useDisconnect } from "wagmi";
import { useAppKit } from "@reown/appkit/react";
import { getV2Theme } from "./theme";
import { V2Provider, useV2 } from "./V2Context";
import V2Header from "./V2Header";
import HoldingsScreen, {
  type V2HoldingRow,
  type V2HoldingsStatus
} from "./screens/HoldingsScreen";
import { loadV2Holdings } from "./holdingsGateway";
import { loadV2PnlHistory } from "./historyGateway";
import type {
  V2CostBasisRow,
  V2HistoryStatus,
  V2PnlHistoryRow,
  V2PnlSummary
} from "./screens/PnlScreen";
import {
  deriveCostBasis,
  derivePnlSummary,
  type V2Snapshot
} from "./pnlDerive";
import { readPortfolioSnapshot } from "@/components/terminal/pnl";

const PnlScreen = dynamic(() => import("./screens/PnlScreen"), { ssr: false });
const MoveScreen = dynamic(() => import("./screens/MoveScreen"), { ssr: false });
const NewsScreen = dynamic(() => import("./screens/NewsScreen"), { ssr: false });
const ReportsScreen = dynamic(() => import("./screens/ReportsScreen"), {
  ssr: false
});
import {
  buildV2NetworkModeUrl,
  isV2ChainForMode,
  type V2NetworkMode
} from "./networks";
import {
  shouldClearStaleSession,
  staleSessionBannerForMode
} from "./staleSession";

/** Background holdings retry interval while holdings is in error. */
const HOLDINGS_RETRY_MS = 5_000;
/** Upper bound to wait for async wallet disconnect before mode reload. */
const MODE_DISCONNECT_TIMEOUT_MS = 800;

function navigateToNetworkMode(next: V2NetworkMode): void {
  if (typeof window === "undefined") return;
  // jsdom in Vitest does not support full page navigation; skip location.assign there.
  if (typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent)) {
    return;
  }
  const target = buildV2NetworkModeUrl(window.location.href, next);
  window.location.assign(target);
}

function V2ShellInner() {
  const theme = getV2Theme();
  const { nav, setNav, setLastChainId, networkMode, setNetworkMode } = useV2();
  const { address, isConnected, chainId } = useAccount();
  const { disconnect, disconnectAsync } = useDisconnect();
  const { open, close } = useAppKit();
  const wagmiConfig = useConfig();
  const hlNetwork = networkMode === "testnet" ? "testnet" : "mainnet";

  useEffect(() => {
    if (chainId && isV2ChainForMode(chainId, networkMode)) {
      setLastChainId(chainId);
    }
  }, [chainId, networkMode, setLastChainId]);

  const onWalletOpen = useCallback(() => {
    void open();
  }, [open]);

  const onDisconnect = useCallback(() => {
    disconnect();
  }, [disconnect]);

  const togglingModeRef = useRef(false);
  const onToggleNetworkMode = useCallback(() => {
    if (togglingModeRef.current) return;
    togglingModeRef.current = true;
    const next: V2NetworkMode =
      networkMode === "testnet" ? "mainnet" : "testnet";
    const finish = () => {
      setNetworkMode(next);
      navigateToNetworkMode(next);
      togglingModeRef.current = false;
    };
    if (!isConnected) {
      finish();
      return;
    }
    const disconnectTask = Promise.allSettled([
      disconnectAsync ? disconnectAsync() : Promise.resolve(disconnect()),
      close()
    ]);
    const timeoutTask = new Promise<void>((resolve) => {
      window.setTimeout(resolve, MODE_DISCONNECT_TIMEOUT_MS);
    });
    void Promise.race([disconnectTask, timeoutTask]).finally(finish);
  }, [
    networkMode,
    isConnected,
    disconnect,
    disconnectAsync,
    close,
    setNetworkMode
  ]);

  const [staleBanner, setStaleBanner] = useState<string | null>(null);
  const clearingStaleRef = useRef(false);
  useEffect(() => {
    if (
      !shouldClearStaleSession({
        isConnected: !!isConnected,
        chainId,
        mode: networkMode
      })
    ) {
      clearingStaleRef.current = false;
      return;
    }
    if (clearingStaleRef.current) return;
    clearingStaleRef.current = true;
    disconnect();
    void close();
    setStaleBanner(staleSessionBannerForMode(networkMode));
  }, [isConnected, chainId, networkMode, disconnect, close]);

  const [holdings, setHoldings] = useState<V2HoldingRow[]>([]);
  const [holdingsStatus, setHoldingsStatus] =
    useState<V2HoldingsStatus>("idle");
  // Holdings load guard: one load at a time; only the latest load id may
  // write state, so results from before a disconnect, address change, or
  // chain change are ignored.
  const holdingsLoadIdRef = useRef(0);
  const holdingsInFlightRef = useRef(false);
  const holdingsStatusRef = useRef<V2HoldingsStatus>("idle");
  // Set when a return to Holdings was skipped because a retry was already
  // running. If that retry then fails, the return retry runs when it ends
  // instead of waiting for the next background tick.
  const holdingsReturnRetryQueuedRef = useRef(false);
  const startHoldingsLoadRef = useRef<
    ((kind: "initial" | "retry") => void) | null
  >(null);

  const updateHoldingsStatus = useCallback((next: V2HoldingsStatus) => {
    holdingsStatusRef.current = next;
    setHoldingsStatus(next);
  }, []);

  const startHoldingsLoad = useCallback(
    (kind: "initial" | "retry") => {
      if (!isConnected || !address) return;
      if (kind === "retry") {
        // Retries only recover an error, and never overlap a running load.
        if (holdingsStatusRef.current !== "error") return;
        if (holdingsInFlightRef.current) return;
      }
      holdingsReturnRetryQueuedRef.current = false;
      const loadId = ++holdingsLoadIdRef.current;
      holdingsInFlightRef.current = true;
      if (kind === "initial") {
        setHoldings((prev) => (prev.length === 0 ? prev : []));
        updateHoldingsStatus("loading");
      }
      void loadV2Holdings(address, wagmiConfig, networkMode).then(
        (rows) => {
          if (loadId !== holdingsLoadIdRef.current) return;
          holdingsInFlightRef.current = false;
          holdingsReturnRetryQueuedRef.current = false;
          setHoldings(rows);
          updateHoldingsStatus("ok");
        },
        () => {
          if (loadId !== holdingsLoadIdRef.current) return;
          holdingsInFlightRef.current = false;
          // A failed retry keeps "Holdings unavailable." with — (no Loading…).
          setHoldings([]);
          updateHoldingsStatus("error");
          if (kind === "retry" && holdingsReturnRetryQueuedRef.current) {
            holdingsReturnRetryQueuedRef.current = false;
            startHoldingsLoadRef.current?.("retry");
          }
        }
      );
    },
    [isConnected, address, wagmiConfig, networkMode, updateHoldingsStatus]
  );
  useEffect(() => {
    startHoldingsLoadRef.current = startHoldingsLoad;
  }, [startHoldingsLoad]);

  const invalidateHoldingsLoad = useCallback(() => {
    holdingsLoadIdRef.current += 1;
    holdingsInFlightRef.current = false;
    holdingsReturnRetryQueuedRef.current = false;
  }, []);

  useEffect(() => {
    if (!isConnected || !address) {
      invalidateHoldingsLoad();
      setHoldings((prev) => (prev.length === 0 ? prev : []));
      updateHoldingsStatus("idle");
      return;
    }
    startHoldingsLoad("initial");
    return invalidateHoldingsLoad;
  }, [
    isConnected,
    address,
    chainId,
    wagmiConfig,
    networkMode,
    startHoldingsLoad,
    invalidateHoldingsLoad,
    updateHoldingsStatus
  ]);

  // Retry when the user returns to Holdings from another primary tab while
  // holdings is in error.
  const prevNavRef = useRef(nav);
  useEffect(() => {
    const prev = prevNavRef.current;
    prevNavRef.current = nav;
    if (nav === "holdings" && prev !== "holdings") {
      if (
        isConnected &&
        address &&
        holdingsStatusRef.current === "error" &&
        holdingsInFlightRef.current
      ) {
        holdingsReturnRetryQueuedRef.current = true;
        return;
      }
      startHoldingsLoad("retry");
    }
  }, [nav, isConnected, address, startHoldingsLoad]);

  // Background retry every 5 seconds, start to start, while connected and in error,
  // whichever screen is open. Stops once holdings loads (status leaves error).
  useEffect(() => {
    if (!isConnected || !address || holdingsStatus !== "error") return;
    const timer = window.setInterval(() => {
      startHoldingsLoad("retry");
    }, HOLDINGS_RETRY_MS);
    return () => window.clearInterval(timer);
  }, [isConnected, address, chainId, holdingsStatus, startHoldingsLoad]);

  const [snapshot, setSnapshot] = useState<V2Snapshot>(null);
  useEffect(() => {
    if (!isConnected || !address || networkMode === "testnet") {
      setSnapshot(null);
      return;
    }
    try {
      const storage =
        typeof window !== "undefined" ? window.localStorage : null;
      setSnapshot(readPortfolioSnapshot(storage, address));
    } catch {
      setSnapshot(null);
    }
  }, [isConnected, address, holdings, networkMode]);

  const summary: V2PnlSummary = useMemo(
    () => derivePnlSummary(holdings, snapshot),
    [holdings, snapshot]
  );
  const costBasis: V2CostBasisRow[] = useMemo(
    () => deriveCostBasis(holdings, snapshot),
    [holdings, snapshot]
  );
  const [history, setHistory] = useState<V2PnlHistoryRow[]>([]);
  const [historyStatus, setHistoryStatus] =
    useState<V2HistoryStatus>("idle");
  const [historySourceFillCount, setHistorySourceFillCount] = useState(0);
  const [historyOldestFillTimeMs, setHistoryOldestFillTimeMs] = useState<
    number | null
  >(null);
  useEffect(() => {
    if (!isConnected || !address) {
      setHistory([]);
      setHistoryStatus("idle");
      setHistorySourceFillCount(0);
      setHistoryOldestFillTimeMs(null);
      return;
    }
    let cancelled = false;
    setHistory([]);
    setHistorySourceFillCount(0);
    setHistoryOldestFillTimeMs(null);
    setHistoryStatus("loading");
    void loadV2PnlHistory(address, hlNetwork).then(
      (res) => {
        if (cancelled) return;
        if (res.status === "ok") {
          setHistory(res.rows);
          setHistorySourceFillCount(res.sourceFillCount);
          setHistoryOldestFillTimeMs(res.oldestFillTimeMs);
          setHistoryStatus("ok");
        } else {
          setHistory([]);
          setHistorySourceFillCount(0);
          setHistoryOldestFillTimeMs(null);
          setHistoryStatus("error");
        }
      },
      () => {
        if (cancelled) return;
        setHistory([]);
        setHistorySourceFillCount(0);
        setHistoryOldestFillTimeMs(null);
        setHistoryStatus("error");
      }
    );
    return () => {
      cancelled = true;
    };
  }, [isConnected, address, hlNetwork]);
  const hasSnapshot = !!snapshot && Object.keys(snapshot.holdings || {}).length > 0;

  const gridBg = theme.hasGrid
    ? {
        backgroundImage:
          "linear-gradient(" +
          theme.gridColor +
          " 1px, transparent 1px), linear-gradient(90deg, " +
          theme.gridColor +
          " 1px, transparent 1px)",
        backgroundSize: "24px 24px"
      }
    : undefined;

  return (
    <div
      data-testid="v2-shell"
      data-network-mode={networkMode}
      className={"w-full h-full min-h-0 flex flex-col overflow-hidden " + theme.bg + " " + theme.text + " " + theme.font}
      style={gridBg}
    >
      <V2Header
        theme={theme}
        nav={nav}
        onNavChange={setNav}
        walletAddress={address ?? null}
        isWalletConnected={!!isConnected}
        onWalletOpen={onWalletOpen}
        onDisconnect={onDisconnect}
        networkMode={networkMode}
        onToggleNetworkMode={onToggleNetworkMode}
      />
      {networkMode === "testnet" ? (
        <div
          role="status"
          data-testid="v2-testnet-banner"
          className={"shrink-0 flex items-center justify-between gap-2 px-[calc(0.75rem_+_env(safe-area-inset-left))] pr-[calc(0.75rem_+_env(safe-area-inset-right))] py-1.5 text-[11px] leading-snug border-b " + theme.border + " " + theme.warn}
        >
          <span className="min-w-0">
            Testnet mode active — balances and transactions use test networks.
          </span>
          <button
            type="button"
            data-testid="v2-testnet-exit"
            onClick={onToggleNetworkMode}
            className={"shrink-0 min-h-[36px] px-2.5 uppercase tracking-widest text-[10px] border " + theme.border + " " + theme.rounded}
          >
            Mainnet
          </button>
        </div>
      ) : null}
      {staleBanner ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="v2-stale-session-banner"
          className={"shrink-0 flex items-start gap-2 px-[calc(0.75rem_+_env(safe-area-inset-left))] pr-[calc(0.75rem_+_env(safe-area-inset-right))] py-2 text-[11px] leading-snug border-b " + theme.border + " " + theme.warn}
        >
          <span className="flex-1 min-w-0">{staleBanner}</span>
          <button
            type="button"
            data-testid="v2-stale-session-dismiss"
            className={"shrink-0 min-h-[44px] px-3 uppercase tracking-widest text-[10px] border " + theme.border + " " + theme.rounded}
            onClick={() => setStaleBanner(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}
      <main
        className="flex-1 min-h-0 overflow-y-auto"
        data-testid="v2-main"
      >
        {nav === "holdings" ? (
          <HoldingsScreen
            theme={theme}
            isConnected={!!isConnected}
            holdings={holdings}
            holdingsStatus={holdingsStatus}
            onConnect={onWalletOpen}
          />
        ) : nav === "pnl" ? (
          <PnlScreen
            theme={theme}
            isConnected={!!isConnected}
            summary={summary}
            costBasis={costBasis}
            history={history}
            historyStatus={historyStatus}
            historySourceFillCount={historySourceFillCount}
            historyOldestFillTimeMs={historyOldestFillTimeMs}
            holdingsCount={holdings.length}
            holdingsStatus={holdingsStatus}
            hasSnapshot={hasSnapshot}
            onConnect={onWalletOpen}
          />
        ) : nav === "move" ? (
          <MoveScreen
            theme={theme}
            isConnected={!!isConnected}
            onConnect={onWalletOpen}
          />
        ) : nav === "news" ? (
          <NewsScreen theme={theme} />
        ) : (
          <ReportsScreen theme={theme} />
        )}
      </main>
    </div>
  );
}

export default function V2Shell() {
  return (
    <V2Provider>
      <V2ShellInner />
    </V2Provider>
  );
}
