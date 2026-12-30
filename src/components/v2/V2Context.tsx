/**
 * @file V2Context.tsx
 * @description Shared V2 navigation + Eric-loop prefill context (#295)
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode
} from "react";
import type { V2MoveAction, V2PrimaryNav } from "./nav";
import { V2_DEFAULT_NAV } from "./nav";
import {
  persistV2NetworkMode,
  readInitialV2NetworkMode,
  v2DefaultChainIdForMode,
  type V2NetworkMode
} from "./networks";

export type V2Prefill = {
  symbol?: string;
  chainId?: number;
  amount?: string;
};

type V2ContextValue = {
  nav: V2PrimaryNav;
  setNav: (n: V2PrimaryNav) => void;
  moveAction: V2MoveAction | null;
  setMoveAction: (a: V2MoveAction | null) => void;
  prefill: V2Prefill;
  setPrefill: (p: V2Prefill) => void;
  /** Remember last network chip for Eric loop convenience. */
  lastChainId: number | null;
  setLastChainId: (id: number | null) => void;
  /** Active V2 network mode ("mainnet" default; "testnet" when toggled or ?testnet=1). */
  networkMode: V2NetworkMode;
  setNetworkMode: (mode: V2NetworkMode) => void;
  /** Navigate to Move with asset/chain prefilled (≤3 interactions). */
  goTrade: (p: V2Prefill & { action?: V2MoveAction }) => void;
};

const V2Context = createContext<V2ContextValue | null>(null);

export function V2Provider({
  children,
  initialNetworkMode
}: {
  children: ReactNode;
  initialNetworkMode?: V2NetworkMode;
}) {
  const [networkMode, setNetworkModeState] = useState<V2NetworkMode>(
    () => initialNetworkMode ?? readInitialV2NetworkMode()
  );
  const [nav, setNavState] = useState<V2PrimaryNav>(V2_DEFAULT_NAV);
  const [moveAction, setMoveAction] = useState<V2MoveAction | null>(null);
  const [prefill, setPrefill] = useState<V2Prefill>({});
  const [lastChainId, setLastChainId] = useState<number | null>(() =>
    v2DefaultChainIdForMode(initialNetworkMode ?? readInitialV2NetworkMode())
  );

  const setNetworkMode = useCallback((next: V2NetworkMode) => {
    persistV2NetworkMode(next);
    setNetworkModeState(next);
    setLastChainId(v2DefaultChainIdForMode(next));
    setPrefill({});
  }, []);

  const setNav = useCallback((n: V2PrimaryNav) => {
    setNavState(n);
    if (n !== "move") setMoveAction(null);
  }, []);

  const goTrade = useCallback(
    (p: V2Prefill & { action?: V2MoveAction }) => {
      const { action = "swap", ...rest } = p;
      setPrefill(rest);
      if (rest.chainId != null) setLastChainId(rest.chainId);
      setMoveAction(action);
      setNavState("move");
    },
    []
  );

  const value = useMemo(
    () => ({
      nav,
      setNav,
      moveAction,
      setMoveAction,
      prefill,
      setPrefill,
      lastChainId,
      setLastChainId,
      networkMode,
      setNetworkMode,
      goTrade
    }),
    [
      nav,
      setNav,
      moveAction,
      prefill,
      lastChainId,
      networkMode,
      setNetworkMode,
      goTrade
    ]
  );

  return <V2Context.Provider value={value}>{children}</V2Context.Provider>;
}

export function useV2(): V2ContextValue {
  const ctx = useContext(V2Context);
  if (!ctx) throw new Error("useV2 requires V2Provider");
  return ctx;
}
