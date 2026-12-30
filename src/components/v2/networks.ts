/**
 * @file networks.ts
 * @description V2 mainnet-only network set (#295)
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
import {
  mainnet,
  arbitrum,
  base,
  polygon,
  optimism,
  hyperEvm,
  sepolia,
  arbitrumSepolia,
  baseSepolia,
  polygonAmoy,
  optimismSepolia,
  hyperliquidEvmTestnet,
  type Chain
} from "viem/chains";

export type V2NetworkMode = "mainnet" | "testnet";

/** Day-one mainnets — default mode; testnets only activate when user toggles Testnet mode or passes ?testnet=1. */
export const V2_MAINNET_CHAINS: readonly Chain[] = [
  mainnet,
  arbitrum,
  base,
  polygon,
  optimism,
  hyperEvm
] as const;

export const V2_MAINNET_IDS: readonly number[] = V2_MAINNET_CHAINS.map(
  (c) => c.id
);

/** Matching testnet set for opt-in Testnet mode and live release verification. */
export const V2_TESTNET_CHAINS: readonly Chain[] = [
  sepolia,
  arbitrumSepolia,
  baseSepolia,
  polygonAmoy,
  optimismSepolia,
  hyperliquidEvmTestnet
] as const;

export const V2_TESTNET_IDS: readonly number[] = V2_TESTNET_CHAINS.map(
  (c) => c.id
);

export const V2_NETWORK_MODE_STORAGE_KEY = "0xterm_v2_network_mode";

export function isV2Mainnet(chainId: number | null | undefined): boolean {
  if (chainId == null) return false;
  return (V2_MAINNET_IDS as readonly number[]).includes(chainId);
}

export function isV2Testnet(chainId: number | null | undefined): boolean {
  if (chainId == null) return false;
  return (V2_TESTNET_IDS as readonly number[]).includes(chainId);
}

export function v2ChainsForMode(mode: V2NetworkMode): readonly Chain[] {
  return mode === "testnet" ? V2_TESTNET_CHAINS : V2_MAINNET_CHAINS;
}

export function v2ChainIdsForMode(mode: V2NetworkMode): readonly number[] {
  return mode === "testnet" ? V2_TESTNET_IDS : V2_MAINNET_IDS;
}

export function isV2ChainForMode(
  chainId: number | null | undefined,
  mode: V2NetworkMode = "mainnet"
): boolean {
  return mode === "testnet" ? isV2Testnet(chainId) : isV2Mainnet(chainId);
}

export function v2DefaultChainIdForMode(mode: V2NetworkMode): number {
  return mode === "testnet" ? sepolia.id : mainnet.id;
}

export function v2ChainShortName(chainId: number): string {
  const SHORT: Record<number, string> = {
    1: "ETH",
    42161: "ARB",
    8453: "BASE",
    137: "POLYGON",
    10: "OP",
    999: "HYPE",
    11155111: "SEP",
    421614: "ARB SEP",
    84532: "BASE SEP",
    80002: "AMOY",
    11155420: "OP SEP",
    998: "HYPE TEST"
  };
  return SHORT[chainId] || String(chainId);
}

export function v2ChainById(
  chainId: number,
  mode?: V2NetworkMode
): Chain | undefined {
  if (mode) {
    return v2ChainsForMode(mode).find((c) => c.id === chainId);
  }
  return (
    V2_MAINNET_CHAINS.find((c) => c.id === chainId) ||
    V2_TESTNET_CHAINS.find((c) => c.id === chainId)
  );
}

export function parseV2NetworkModeFromSearch(
  search: string
): V2NetworkMode | null {
  const params = new URLSearchParams(search);
  const testnetParam = params.get("testnet")?.trim().toLowerCase();
  if (testnetParam === "1" || testnetParam === "true" || testnetParam === "yes") {
    return "testnet";
  }
  if (testnetParam === "0" || testnetParam === "false" || testnetParam === "no") {
    return "mainnet";
  }
  const networkParam = params.get("network")?.trim().toLowerCase();
  if (networkParam === "testnet") return "testnet";
  if (networkParam === "mainnet") return "mainnet";
  return null;
}

export function persistV2NetworkMode(mode: V2NetworkMode): void {
  if (typeof window === "undefined") return;
  try {
    if (mode === "testnet") {
      window.sessionStorage.setItem(V2_NETWORK_MODE_STORAGE_KEY, "testnet");
    } else {
      window.sessionStorage.removeItem(V2_NETWORK_MODE_STORAGE_KEY);
    }
  } catch {
    // Ignore restricted storage environments.
  }
}

export function readInitialV2NetworkMode(): V2NetworkMode {
  if (typeof window === "undefined") return "mainnet";
  const fromUrl = parseV2NetworkModeFromSearch(window.location.search);
  if (fromUrl) {
    persistV2NetworkMode(fromUrl);
    return fromUrl;
  }
  try {
    if (
      window.sessionStorage.getItem(V2_NETWORK_MODE_STORAGE_KEY) === "testnet"
    ) {
      return "testnet";
    }
  } catch {
    // Ignore restricted storage environments.
  }
  return "mainnet";
}

/**
 * Build the relative URL for switching between mainnet and testnet mode.
 * Preserves pathname, unrelated query params, and hash.
 */
export function buildV2NetworkModeUrl(
  currentHref: string,
  next: V2NetworkMode
): string {
  const url = new URL(currentHref, "https://app.0xterm.xyz");
  url.searchParams.delete("network");
  if (next === "testnet") {
    url.searchParams.set("testnet", "1");
  } else {
    url.searchParams.delete("testnet");
  }
  return `${url.pathname}${url.search}${url.hash}`;
}
