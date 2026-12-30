/**
 * @file portfolio.ts
 * @description Wallet portfolio holdings builder (native + registered tokens)
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
import { formatEther, formatUnits, type Address, type Chain, type PublicClient } from "viem";
import {
  COMMON_TOKENS,
  NATIVE_TOKEN_ADDRESS,
  SUPPORTED_CHAINS,
  WRAPPED_NATIVE,
  erc20Abi
} from "./constants";
import { getTokenQuoteUsd, getTokenPriceUsd } from "./pricing";
import { isHiddenHolding, type PortfolioPrefs } from "./portfolioPrefs";
import type { CustomTokensMap } from "./types";
import type { TokenResolution } from "./resolveToken";
import type { PortfolioHolding, SnapshotHolding } from "./widgets/PortfolioWidget";

export type FetchPortfolioDeps = {
  getClient: (chain: Chain) => PublicClient;
  fetchImpl?: typeof fetch;
};

export type FetchTokenBalanceDeps = {
  getClient: (chain: Chain) => PublicClient;
  resolveToken: (queryToken: string, chain: Chain) => Promise<TokenResolution>;
};

export const fetchTokenBalanceData = async (
  userAddress: Address,
  targetChain: Chain,
  queryToken: string | undefined,
  deps: FetchTokenBalanceDeps
): Promise<{ balance: string; symbol: string }> => {
  const client = deps.getClient(targetChain);
  if (!queryToken) {
    const bal = await client.getBalance({ address: userAddress });
    return {
      balance: formatEther(bal),
      symbol: targetChain.nativeCurrency.symbol
    };
  }
  const token = await deps.resolveToken(queryToken, targetChain);
  if (token.isNative) {
    const bal = await client.getBalance({ address: userAddress });
    return { balance: formatEther(bal), symbol: token.symbol };
  }
  const bal = await client.readContract({
    address: token.address,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [userAddress]
  });
  return {
    balance: formatUnits(bal as bigint, token.decimals),
    symbol: token.symbol
  };
};

// Reusable holdings builder for `portfolio` (and pinned-portfolio refresh).
// Reads native + registered (COMMON_TOKENS + custom) token balances across
// all chains, pricing via getTokenQuoteUsd (USD + 24h change, #22).
export type PortfolioHoldingsReport = {
  holdings: PortfolioHolding[];
  /** Chains where a balance read failed (not a confirmed zero). */
  failedChainIds: number[];
};

export const fetchPortfolioHoldingsReport = async (
  userAddress: Address,
  customTokens: CustomTokensMap,
  filterType: string | undefined,
  deps: FetchPortfolioDeps,
  account?: "self" | string,
  chains: readonly Chain[] = SUPPORTED_CHAINS
): Promise<PortfolioHoldingsReport> => {
  const { getClient, fetchImpl = fetch } = deps;

  const perChain = await Promise.all(
    chains.map(async (chain) => {
      const chainHoldings: PortfolioHolding[] = [];
      let failed = false;

      // Skip chains with no configured RPC (getClient throws). PORTFOLIO must
      // not hard-fail the whole view when one sibling chain is unconfigured (#206).
      // V2 treats failedChainIds separately when a configured chain's reads fail.
      let client: PublicClient;
      try {
        client = getClient(chain);
      } catch {
        return { chainId: chain.id, holdings: chainHoldings, failed };
      }

      // Custom-first view merged by address: every custom entry (including
      // duplicate symbols), plus COMMON_TOKENS entries not shadowed by a
      // custom token at the same address.
      const customList = customTokens[chain.id] || [];
      const commonMap = COMMON_TOKENS[chain.id] || {};
      const customAddrs = new Set(
        customList.map((t) => t.address.toLowerCase())
      );
      const tokenView =
        filterType === "native"
          ? []
          : [
              ...customList,
              ...Object.values(commonMap).filter(
                (c) => !customAddrs.has(c.address.toLowerCase())
              )
            ].filter((info) => info.address !== NATIVE_TOKEN_ADDRESS);

      const nativeBalPromise: Promise<bigint | null> =
        filterType === "erc20"
          ? Promise.resolve(null)
          : client.getBalance({ address: userAddress }).catch(() => {
              // Failed read — not a confirmed zero. Do not invent balance 0.
              failed = true;
              return null;
            });

      const nativeQuotePromise: Promise<{
        priceUsd: number | null;
        change24h: number | null;
      }> =
        filterType === "erc20"
          ? Promise.resolve({ priceUsd: null, change24h: null })
          : getTokenQuoteUsd(
              chain,
              chain.nativeCurrency.symbol,
              (WRAPPED_NATIVE[chain.id] || NATIVE_TOKEN_ADDRESS) as Address,
              true,
              client,
              fetchImpl
            ).catch(() => ({ priceUsd: null, change24h: null }));

      const readTokenBalances = async (): Promise<(bigint | null)[]> => {
        if (!tokenView.length) return [];
        const canMulticall =
          typeof client.multicall === "function" &&
          Boolean(chain.contracts?.multicall3?.address);
        if (canMulticall) {
          try {
            const results = await client.multicall({
              allowFailure: true,
              contracts: tokenView.map((info) => ({
                address: info.address as Address,
                abi: erc20Abi,
                functionName: "balanceOf" as const,
                args: [userAddress] as const
              }))
            });
            return results.map((r) =>
              r.status === "success" && typeof r.result === "bigint"
                ? r.result
                : null
            );
          } catch {
            // Fall back to parallel individual balanceOf calls when multicall fails.
          }
        }
        const settled = await Promise.allSettled(
          tokenView.map(
            (info) =>
              client.readContract({
                address: info.address as Address,
                abi: erc20Abi,
                functionName: "balanceOf",
                args: [userAddress]
              }) as Promise<bigint>
          )
        );
        return settled.map((r) => (r.status === "fulfilled" ? r.value : null));
      };

      const [nativeBal, nativeQuote, tokenBalances] = await Promise.all([
        nativeBalPromise,
        nativeQuotePromise,
        readTokenBalances()
      ]);

      if (filterType !== "erc20" && nativeBal != null) {
        const nativeBalance = formatEther(nativeBal);
        const nativePrice = nativeQuote.priceUsd;
        const nativeValue =
          nativePrice !== null ? nativePrice * parseFloat(nativeBalance) : null;
        chainHoldings.push({
          chainName: chain.name,
          chainId: chain.id,
          symbol: chain.nativeCurrency.symbol,
          type: "native",
          balance: nativeBalance,
          priceUsd: nativePrice,
          valueUsd: nativeValue,
          change24h: nativeQuote.change24h,
          priceSource: nativePrice !== null ? "api" : "—",
          isTestnet: !!chain.testnet,
          account
        });
      }

      const nonZeroTokens = tokenView
        .map((info, idx) => {
          const bal = tokenBalances[idx];
          if (bal == null || bal <= 0n) return null;
          const decimals = info.decimals ?? 18;
          const formatted = formatUnits(bal, decimals);
          if (parseFloat(formatted) === 0) return null;
          return { info, formatted };
        })
        .filter(
          (
            entry
          ): entry is { info: (typeof tokenView)[number]; formatted: string } =>
            entry !== null
        );

      const pricedTokens = await Promise.all(
        nonZeroTokens.map(async ({ info, formatted }) => {
          const addr = info.address as Address;
          const symbol = info.symbol;
          let quote: { priceUsd: number | null; change24h: number | null } = {
            priceUsd: null,
            change24h: null
          };
          try {
            quote = await getTokenQuoteUsd(
              chain,
              symbol,
              addr,
              false,
              client,
              fetchImpl
            );
          } catch {
            // pricing miss — still surface the confirmed token balance
          }
          const price = quote.priceUsd;
          return {
            chainName: chain.name,
            chainId: chain.id,
            symbol,
            type: "erc20" as const,
            address: addr,
            balance: formatted,
            priceUsd: price,
            valueUsd: price !== null ? price * parseFloat(formatted) : null,
            change24h: quote.change24h,
            priceSource: price !== null ? "api" : "—",
            isTestnet: !!chain.testnet,
            account
          };
        })
      );

      chainHoldings.push(...pricedTokens);
      return { chainId: chain.id, holdings: chainHoldings, failed };
    })
  );

  const holdings: PortfolioHolding[] = [];
  const failedChainIds = new Set<number>();
  for (const entry of perChain) {
    holdings.push(...entry.holdings);
    if (entry.failed) failedChainIds.add(entry.chainId);
  }

  return { holdings, failedChainIds: [...failedChainIds] };
};

export const fetchPortfolioHoldings = async (
  userAddress: Address,
  customTokens: CustomTokensMap,
  filterType: string | undefined,
  deps: FetchPortfolioDeps,
  account?: "self" | string
): Promise<PortfolioHolding[]> => {
  const report = await fetchPortfolioHoldingsReport(
    userAddress,
    customTokens,
    filterType,
    deps,
    account
  );
  return report.holdings;
};

// Snapshot variant of fetchPortfolioHoldings: builds an address-keyed map so
// duplicate symbols on one chain don't collide. Used by the `snapshot` command.
export const fetchPortfolioSnapshot = async (
  userAddress: Address,
  customTokens: CustomTokensMap,
  deps: FetchPortfolioDeps
): Promise<Record<string, SnapshotHolding>> => {
  const { getClient, fetchImpl = fetch } = deps;
  const holdings: Record<string, SnapshotHolding> = {};

  for (const chain of SUPPORTED_CHAINS) {
    // Skip unconfigured RPCs — same as fetchPortfolioHoldings (#206).
    let client: PublicClient;
    try {
      client = getClient(chain);
    } catch {
      continue;
    }

    let nativeBal: bigint | null = null;
    try {
      nativeBal = await client.getBalance({ address: userAddress });
    } catch {
      nativeBal = null;
    }
    let nativePrice: number | null = null;
    try {
      nativePrice = await getTokenPriceUsd(
        chain,
        chain.nativeCurrency.symbol,
        (WRAPPED_NATIVE[chain.id] || NATIVE_TOKEN_ADDRESS) as Address,
        true,
        client,
        fetchImpl
      );
    } catch {
      nativePrice = null;
    }
    if (nativeBal != null) {
      holdings[`${chain.id}:${chain.nativeCurrency.symbol}`] = {
        price: nativePrice,
        balance: formatEther(nativeBal)
      };
    }

    const customList = customTokens[chain.id] || [];
    const commonMap = COMMON_TOKENS[chain.id] || {};
    const customAddrs = new Set(
      customList.map((t) => t.address.toLowerCase())
    );
    const view = [
      ...customList,
      ...Object.values(commonMap).filter(
        (c) => !customAddrs.has(c.address.toLowerCase())
      )
    ];
    for (const info of view) {
      if (info.address === NATIVE_TOKEN_ADDRESS) continue;
      const symbol = info.symbol;
      const addr = info.address as Address;
      try {
        const bal = (await client.readContract({
          address: addr,
          abi: erc20Abi,
          functionName: "balanceOf",
          args: [userAddress]
        })) as bigint;
        const decimals = info.decimals ?? 18;
        // address-keyed so duplicate symbols don't collide in the snapshot
        holdings[`${chain.id}:${addr.toLowerCase()}`] = {
          price: await getTokenPriceUsd(chain, symbol, addr, false, client, fetchImpl),
          balance: formatUnits(bal, decimals)
        };
      } catch {
        // skip failed reads
      }
    }
  }

  return holdings;
};

export type PortfolioView = {
  holdings: PortfolioHolding[];
  /** Self rows hidden by prefs — shown as `{n} hidden` in the widget. */
  hiddenCount: number;
};

export type FetchPortfolioViewDeps = FetchPortfolioDeps & {
  readPrefs: () => PortfolioPrefs;
};

/**
 * Multi-account view for `pf` / `portfolio` (#22): fetches self + watch
 * addresses, tags accounts, and drops prefs-hidden holdings. Watch-address
 * rows are kept (read-only accounts, no P/L baseline in v1).
 */
export const fetchPortfolioView = async (
  self: Address,
  customTokens: CustomTokensMap,
  filterType: string | undefined,
  deps: FetchPortfolioViewDeps
): Promise<PortfolioView> => {
  const prefs = deps.readPrefs();
  const accounts = [self, ...prefs.watchAddresses];
  const holdings: PortfolioHolding[] = [];
  let hiddenCount = 0;

  for (const [i, addr] of accounts.entries()) {
    const account = i === 0 ? ("self" as const) : addr;
    const rows = await fetchPortfolioHoldings(
      addr,
      customTokens,
      filterType,
      deps,
      account
    );
    for (const h of rows) {
      if (isHiddenHolding(prefs, h)) {
        if (i === 0) hiddenCount += 1;
        continue;
      }
      holdings.push(h);
    }
  }

  return { holdings, hiddenCount };
};
