/**
 * @file pricing.ts
 * @description Token / native USD price lookups (DexScreener + on-chain pools)
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
import { parseAbi } from "viem";
import type { Address, Chain, PublicClient } from "viem";
import {
  COMMON_TOKENS,
  DEX_REGISTRY,
  DEXSCREENER_CHAIN,
  NATIVE_TOKEN_ADDRESS,
  WRAPPED_NATIVE,
  uniV2FactoryAbi,
  uniV2PairAbi,
  uniV3FactoryAbi,
  uniV3PoolAbi
} from "./constants";
import {
  fetchSearchPairs,
  fetchTokensV1,
  parseChange24h,
  parsePriceUsd,
  pickDexPair,
  type DexPair
} from "./dexscreener";

const tokenMetaAbi = parseAbi([
  "function token0() view returns (address)",
  "function decimals() view returns (uint8)"
]);

/** Reject on-chain quotes that are clearly not market prices (bad decimals / inverted reserves). */
const ONCHAIN_PRICE_MAX = 1_000_000;
const ONCHAIN_PRICE_MIN = 1e-8;

// Native token USD price via DexScreener (cache per chain in-memory), kept
// together with the native token's own 24h change so a cache hit does not
// drop a change that was already known in this page session.
const nativePriceCache: Record<
  number,
  { priceUsd: number; change24h: number | null } | null
> = {};

export type TokenQuoteUsd = {
  priceUsd: number | null;
  /** 24h % from the same DexScreener pair — null when absent (#22). */
  change24h: number | null;
};

/** Map exotic stable tickers (USD₮0) onto USDT so pickDexPair accepts them. */
function normalizeDexPairsForUsdQuotes(pairs: DexPair[]): DexPair[] {
  return pairs.map((pair) => {
    const raw = pair.quoteToken?.symbol;
    if (!raw) return pair;
    // Strip non-ASCII currency glyphs (e.g. USD₮0 → USDT0) then match.
    const cleaned = Array.from(raw)
      .map((ch) => (ch.charCodeAt(0) < 128 ? ch : ""))
      .join("")
      .toUpperCase();
    if (cleaned === "USDT0" || cleaned === "USD0") {
      return {
        ...pair,
        quoteToken: { ...pair.quoteToken, symbol: "USDT" }
      };
    }
    return pair;
  });
}

const quoteFromPair = (picked: { priceUsd?: string | number | null }): {
  priceUsd: number | null;
  change24h: number | null;
} | null => {
  const usd = parsePriceUsd(picked as never);
  if (usd === null || usd <= 0) return null;
  return {
    priceUsd: usd,
    change24h: parseChange24h(picked as never)
  };
};

const sanitizeOnchainUsd = (priceUsd: number): number | null => {
  if (!Number.isFinite(priceUsd)) return null;
  if (priceUsd < ONCHAIN_PRICE_MIN || priceUsd > ONCHAIN_PRICE_MAX) return null;
  return priceUsd;
};

/**
 * USD price of `tokenAddress` from a DexScreener pair.
 * priceUsd is the base token. When the requested token is the quote token,
 * derive its USD as priceUsd / priceNative (base priced in the quote token).
 */
function usdPriceOfTokenInPair(
  pair: DexPair,
  tokenAddress: string
): number | null {
  const token = tokenAddress.toLowerCase();
  const base = pair.baseToken?.address?.toLowerCase();
  const quoteAddr = pair.quoteToken?.address?.toLowerCase();
  const priceUsd = parsePriceUsd(pair);
  if (base === token) {
    if (priceUsd === null || priceUsd <= 0) return null;
    return priceUsd;
  }
  if (quoteAddr === token && priceUsd !== null && priceUsd > 0) {
    const priceNative = Number(pair.priceNative);
    if (!Number.isFinite(priceNative) || priceNative <= 0) return null;
    return sanitizeOnchainUsd(priceUsd / priceNative);
  }
  return null;
}

function bestQuoteSideUsd(
  pairs: DexPair[],
  tokenAddress: string
): { priceUsd: number; change24h: number | null } | null {
  let best: DexPair | null = null;
  let bestPx: number | null = null;
  let bestLiq = -1;
  const token = tokenAddress.toLowerCase();
  for (const pair of pairs) {
    // Quote-side only. Base-side prices stay on the existing pickDexPair path
    // so majorGuard rejections are not undone here.
    if ((pair.quoteToken?.address || "").toLowerCase() !== token) continue;
    if ((pair.baseToken?.address || "").toLowerCase() === token) continue;
    const px = usdPriceOfTokenInPair(pair, tokenAddress);
    if (px == null) continue;
    const liq = pair.liquidity?.usd ?? 0;
    if (bestPx == null || liq > bestLiq) {
      best = pair;
      bestPx = px;
      bestLiq = liq;
    }
  }
  if (bestPx == null || best == null) return null;
  // The pair's h24 is the base token's change, not the quote token's.
  // Use the quote token's own change from a base-side pair, or leave it missing.
  return {
    priceUsd: bestPx,
    change24h: ownChange24hFromBasePairs(pairs, tokenAddress)
  };
}

const MAJOR_SYMBOLS = new Set(["ETH", "WETH", "BTC", "WBTC", "SOL"]);

/**
 * The token's own 24h change from pairs where it is the base token.
 * A pair's priceChange.h24 describes its base token, so pairs where the token
 * is only the quote token are never used here. Pairs quoted in a non-USD token
 * (for example USDC/WETH) still report the base token's own change.
 * Returns null when no such pair reports a change.
 */
function ownChange24hFromBasePairs(
  pairs: DexPair[],
  tokenAddress: string
): number | null {
  const token = tokenAddress.toLowerCase();
  let best: number | null = null;
  let bestLiq = -1;
  for (const pair of pairs) {
    if ((pair.baseToken?.address || "").toLowerCase() !== token) continue;
    if ((pair.quoteToken?.address || "").toLowerCase() === token) continue;
    const major = MAJOR_SYMBOLS.has((pair.baseToken?.symbol || "").toUpperCase());
    const change = parseChange24h(pair);
    if (change === null) continue;
    // Same sanity guards as price selection: a base price must exist, and
    // majors priced under $0.01 are junk pairs.
    const usd = parsePriceUsd(pair);
    if (usd === null || usd <= 0) continue;
    if (major && usd < 0.01) continue;
    const liq = pair.liquidity?.usd ?? 0;
    if (best === null || liq > bestLiq) {
      best = change;
      bestLiq = liq;
    }
  }
  return best;
}

const onChainOnly = (pairs: DexPair[], slug: string): DexPair[] =>
  pairs.filter((p) => (p.chainId || "").toLowerCase() === slug);

/**
 * Search DexScreener for pairs on this chain and return the token's own
 * 24h change from a base-side pair, or null. Never throws.
 */
async function searchOwnChange24h(
  slug: string,
  queries: string[],
  tokenAddress: string,
  fetchImpl: typeof fetch
): Promise<number | null> {
  for (const q of queries) {
    if (!q) continue;
    try {
      const pairs = normalizeDexPairsForUsdQuotes(
        await fetchSearchPairs(q, fetchImpl)
      );
      const own = ownChange24hFromBasePairs(
        onChainOnly(pairs, slug),
        tokenAddress
      );
      if (own != null) return own;
    } catch {
      // no reliable own change from this query
    }
  }
  return null;
}

/** Resolve ERC-20 decimals: COMMON_TOKENS first, then on-chain `decimals()`. */
async function resolveTokenDecimals(
  chain: Chain,
  address: Address,
  client: PublicClient
): Promise<number> {
  const common = COMMON_TOKENS[chain.id] || {};
  for (const info of Object.values(common)) {
    if (info.address.toLowerCase() === address.toLowerCase()) {
      return info.decimals;
    }
  }
  try {
    const d = (await client.readContract({
      address,
      abi: tokenMetaAbi,
      functionName: "decimals"
    })) as number;
    if (typeof d === "number" && Number.isFinite(d) && d >= 0 && d <= 36) {
      return d;
    }
  } catch {
    // fall through
  }
  return 18;
}

/**
 * Native USD via tokens/v1 on wrapped native (hardened — no search pairs[0]).
 * Falls back to search + pickDexPair when tokens/v1 misses.
 */

const STABLE_SYMBOLS = new Set(["USDC", "USDC.E", "USDT", "DAI"]);

function stableAnchorsOnChain(chain: Chain): { address: Address; decimals: number }[] {
  const common = COMMON_TOKENS[chain.id] || {};
  const out: { address: Address; decimals: number }[] = [];
  for (const info of Object.values(common)) {
    if (STABLE_SYMBOLS.has(info.symbol)) {
      out.push({ address: info.address as Address, decimals: info.decimals });
    }
  }
  return out;
}

/**
 * Price wrapped native in USD via a liquid pool against a $1 stable.
 * Returns null when no pool is available — never invents a figure.
 */
async function quoteWrappedNativeViaStable(
  chain: Chain,
  client: PublicClient
): Promise<number | null> {
  const wrapped = WRAPPED_NATIVE[chain.id];
  if (!wrapped || wrapped === NATIVE_TOKEN_ADDRESS) return null;
  const dexes = DEX_REGISTRY[chain.id] || [];
  if (dexes.length === 0) return null;
  for (const stable of stableAnchorsOnChain(chain)) {
    const px = await quoteTokenVsAnchorUsd(
      client,
      wrapped as Address,
      18,
      stable.address,
      stable.decimals,
      1,
      dexes
    );
    if (px != null) return px;
  }
  return null;
}

/** Human USD price of `token` given an anchor with known USD. */
async function quoteTokenVsAnchorUsd(
  client: PublicClient,
  token: Address,
  tokenDecimals: number,
  anchor: Address,
  anchorDecimals: number,
  anchorUsd: number,
  dexes: { type: string; factory: Address }[]
): Promise<number | null> {
  for (const dex of dexes) {
    if (dex.type === "V3") {
      for (const feeTier of [500, 3000, 10000]) {
        try {
          const pool = (await client.readContract({
            address: dex.factory,
            abi: uniV3FactoryAbi,
            functionName: "getPool",
            args: [token, anchor, feeTier]
          })) as Address;
          if (!pool || pool === NATIVE_TOKEN_ADDRESS) continue;
          const [token0, slot0] = await Promise.all([
            client.readContract({
              address: pool,
              abi: tokenMetaAbi,
              functionName: "token0"
            }),
            client.readContract({
              address: pool,
              abi: uniV3PoolAbi,
              functionName: "slot0"
            })
          ]);
          const sqrtPrice = Number(slot0[0] as bigint) / 2 ** 96;
          if (!Number.isFinite(sqrtPrice) || sqrtPrice <= 0) continue;
          const pRaw = Math.pow(sqrtPrice, 2);
          if (!Number.isFinite(pRaw) || pRaw <= 0) continue;
          const isToken0 =
            (token0 as string).toLowerCase() === token.toLowerCase();
          const dec0 = isToken0 ? tokenDecimals : anchorDecimals;
          const dec1 = isToken0 ? anchorDecimals : tokenDecimals;
          const priceToken0InToken1 = pRaw * Math.pow(10, dec0 - dec1);
          const priceInAnchor = isToken0
            ? priceToken0InToken1
            : 1 / priceToken0InToken1;
          if (!Number.isFinite(priceInAnchor) || priceInAnchor <= 0) continue;
          return sanitizeOnchainUsd(priceInAnchor * anchorUsd);
        } catch {
          continue;
        }
      }
    } else if (dex.type === "V2") {
      try {
        const pair = (await client.readContract({
          address: dex.factory,
          abi: uniV2FactoryAbi,
          functionName: "getPair",
          args: [token, anchor]
        })) as Address;
        if (!pair || pair === NATIVE_TOKEN_ADDRESS) continue;
        const [token0, reserves] = await Promise.all([
          client.readContract({
            address: pair,
            abi: tokenMetaAbi,
            functionName: "token0"
          }),
          client.readContract({
            address: pair,
            abi: uniV2PairAbi,
            functionName: "getReserves"
          })
        ]);
        const isToken0 =
          (token0 as string).toLowerCase() === token.toLowerCase();
        const reserveToken = isToken0 ? reserves[0] : reserves[1];
        const reserveAnchor = isToken0 ? reserves[1] : reserves[0];
        if (reserveToken === 0n || reserveAnchor === 0n) continue;
        const priceInAnchor =
          (Number(reserveAnchor) / Number(reserveToken)) *
          Math.pow(10, tokenDecimals - anchorDecimals);
        if (!Number.isFinite(priceInAnchor) || priceInAnchor <= 0) continue;
        return sanitizeOnchainUsd(priceInAnchor * anchorUsd);
      } catch {
        continue;
      }
    }
  }
  return null;
}

export const getNativeQuoteUsd = async (
  chain: Chain,
  fetchImpl: typeof fetch = fetch,
  client?: PublicClient
): Promise<TokenQuoteUsd> => {
  const cachedNative = nativePriceCache[chain.id];
  if (cachedNative != null) {
    return {
      priceUsd: cachedNative.priceUsd,
      change24h: cachedNative.change24h
    };
  }
  const slug = DEXSCREENER_CHAIN[chain.id];
  let quote: TokenQuoteUsd = { priceUsd: null, change24h: null };
  // Pairs already fetched on this chain, reused to find the native token's own change.
  const seenPairs: DexPair[] = [];
  let searched = false;
  if (slug) {
    const wrapped = WRAPPED_NATIVE[chain.id];
    const nativeSym = chain.nativeCurrency.symbol;
    // Wrapped ticker when it differs (POL → WPOL) — tokens/v1 is address-keyed
    // but pickDexPair still filters by symbol.
    const wrappedSym =
      wrapped && wrapped !== NATIVE_TOKEN_ADDRESS
        ? nativeSym === "POL"
          ? "WPOL"
          : nativeSym === "ETH"
            ? "WETH"
            : nativeSym === "HYPE"
              ? "WHYPE"
              : `W${nativeSym}`
        : null;

    if (wrapped && wrapped !== NATIVE_TOKEN_ADDRESS) {
      try {
        const pairs = normalizeDexPairsForUsdQuotes(await fetchTokensV1(slug, [wrapped], fetchImpl));
        seenPairs.push(...onChainOnly(pairs, slug));
        for (const sym of [nativeSym, wrappedSym].filter(Boolean) as string[]) {
          const picked = pickDexPair(pairs, {
            symbol: sym,
            allowDai: true,
            preferChains: [slug],
            majorGuard: true
          });
          const base = picked?.baseToken?.address?.toLowerCase();
          const q =
            picked && (!base || base === wrapped.toLowerCase())
              ? quoteFromPair(picked)
              : null;
          if (q) {
            quote = q;
            break;
          }
        }
        if (quote.priceUsd === null) {
          const side = bestQuoteSideUsd(pairs, wrapped);
          if (side) quote = side;
        }
      } catch {
        // fall through to search
      }
    }
    if (quote.priceUsd === null) {
      try {
        const queries = [nativeSym, wrappedSym].filter(Boolean) as string[];
        for (const qsym of queries) {
          const pairs = normalizeDexPairsForUsdQuotes(await fetchSearchPairs(qsym, fetchImpl));
          searched = true;
          seenPairs.push(...onChainOnly(pairs, slug));
          // Stay on this chain only — never pick Solana/Ethereum stand-ins for POL.
          const onChain = pairs.filter(
            (p) => (p.chainId || "").toLowerCase() === slug
          );
          if (onChain.length === 0) continue;
          const picked = pickDexPair(onChain, {
            symbol: qsym,
            allowDai: false,
            preferChains: [slug],
            majorGuard: true
          });
          const q = picked ? quoteFromPair(picked) : null;
          if (q) {
            // A pair's h24 is its base token's change. Keep it only when the
            // base is this chain's wrapped native.
            const base = picked?.baseToken?.address?.toLowerCase();
            const ownBase =
              !!wrapped && !!base && base === wrapped.toLowerCase();
            quote = ownBase ? q : { priceUsd: q.priceUsd, change24h: null };
            break;
          }
        }
        if (quote.priceUsd === null && wrapped && wrapped !== NATIVE_TOKEN_ADDRESS) {
          for (const qsym of queries) {
            try {
              const pairs = normalizeDexPairsForUsdQuotes(
                await fetchSearchPairs(qsym, fetchImpl)
              );
              searched = true;
              seenPairs.push(
                ...onChainOnly(pairs, slug)
              );
              const onChain = pairs.filter(
                (p) => (p.chainId || "").toLowerCase() === slug
              );
              const side = bestQuoteSideUsd(onChain, wrapped);
              if (side) {
                quote = side;
                break;
              }
            } catch {
              // leave null
            }
          }
        }
      } catch {
        // leave null
      }
    }
  }
  // Last resort: derive wrapped-native USD from a USDC (etc.) pool at $1.
  // Used when DexScreener has no pairs on this chain (Polygon POL today).
  if (quote.priceUsd === null && client) {
    const derived = await quoteWrappedNativeViaStable(chain, client);
    if (derived != null) quote = { priceUsd: derived, change24h: null };
  }

  // Price came from a quote-side pair or an on-chain pool, which carry no own
  // change. Look for a pair on this chain where the wrapped native is the base.
  const wrappedForOwn = WRAPPED_NATIVE[chain.id];
  if (
    quote.priceUsd != null &&
    quote.change24h == null &&
    slug &&
    wrappedForOwn &&
    wrappedForOwn !== NATIVE_TOKEN_ADDRESS
  ) {
    const nativeSym = chain.nativeCurrency.symbol;
    let own = ownChange24hFromBasePairs(seenPairs, wrappedForOwn);
    if (own == null && !searched) {
      own = await searchOwnChange24h(
        slug,
        [nativeSym, nativeSym === "POL" ? "WPOL" : "W" + nativeSym],
        wrappedForOwn,
        fetchImpl
      );
    }
    if (own != null) quote = { priceUsd: quote.priceUsd, change24h: own };
  }

  // Only cache positive quotes — a null without a client must not block a
  // later on-chain stable derivation for the same chain.
  if (quote.priceUsd != null) {
    nativePriceCache[chain.id] = {
      priceUsd: quote.priceUsd,
      change24h: quote.change24h
    };
  }
  return quote;
};

/** Number-only wrapper kept for the legacy callers. */
export const getNativePriceUsd = async (
  chain: Chain,
  fetchImpl: typeof fetch = fetch,
  client?: PublicClient
): Promise<number | null> => {
  const q = await getNativeQuoteUsd(chain, fetchImpl, client);
  return q.priceUsd;
};

export const getTokenQuoteUsd = async (
  chain: Chain,
  symbol: string,
  address: Address,
  isNative: boolean,
  client: PublicClient,
  fetchImpl: typeof fetch = fetch
): Promise<TokenQuoteUsd> => {
  const slug = DEXSCREENER_CHAIN[chain.id];

  // Native: tokens/v1 on wrapped + pickDexPair (never pairs[0])
  if (isNative) return getNativeQuoteUsd(chain, fetchImpl, client);

  // Wrapped native is the same asset as native for USD marks (Arbitrum WETH, etc.).
  const wrappedNative = WRAPPED_NATIVE[chain.id];
  if (
    wrappedNative &&
    wrappedNative !== NATIVE_TOKEN_ADDRESS &&
    address.toLowerCase() === wrappedNative.toLowerCase()
  ) {
    const nq = await getNativeQuoteUsd(chain, fetchImpl, client);
    if (nq.priceUsd != null) return nq;
    // Fall through to on-chain / stable anchors when DexScreener misses.
  }

  // Pairs already fetched on this chain, reused to find this token's own change.
  const seenPairs: DexPair[] = [];
  let searched = false;
  const withOwnChange = async (q: TokenQuoteUsd): Promise<TokenQuoteUsd> => {
    if (q.priceUsd == null || q.change24h != null || !slug) return q;
    let own = ownChange24hFromBasePairs(seenPairs, address);
    if (own == null && !searched) {
      searched = true;
      own = await searchOwnChange24h(slug, [symbol], address, fetchImpl);
    }
    return own != null ? { priceUsd: q.priceUsd, change24h: own } : q;
  };

  // 1) DexScreener tokens/v1 by address + pickDexPair
  //    Require baseToken.address match so a WETH/USDC pair cannot price USDC as WETH.
  if (slug) {
    try {
      const pairs = normalizeDexPairsForUsdQuotes(await fetchTokensV1(slug, [address], fetchImpl));
      seenPairs.push(...onChainOnly(pairs, slug));
      const picked = pickDexPair(pairs, {
        symbol,
        allowDai: true,
        preferChains: [slug],
        majorGuard: true
      });
      if (picked) {
        const base = picked.baseToken?.address?.toLowerCase();
        if (base === address.toLowerCase()) {
          const q = quoteFromPair(picked);
          if (q) return await withOwnChange(q);
        }
      }
      const side = bestQuoteSideUsd(pairs, address);
      if (side) return await withOwnChange(side);
    } catch {
      // fall through
    }

    // 2) Search + pickDexPair (still no pairs[0])
    try {
      const pairs = normalizeDexPairsForUsdQuotes(await fetchSearchPairs(symbol, fetchImpl));
      searched = true;
      seenPairs.push(...onChainOnly(pairs, slug));
      const onChain = pairs.filter((p) => {
        if ((p.chainId || "").toLowerCase() !== slug) return false;
        const base = p.baseToken?.address?.toLowerCase();
        const baseSym = (p.baseToken?.symbol || "").toLowerCase();
        const quoteAddr = p.quoteToken?.address?.toLowerCase();
        return (
          base === address.toLowerCase() ||
          baseSym === symbol.toLowerCase() ||
          quoteAddr === address.toLowerCase()
        );
      });
      if (onChain.length === 0) {
        // stay on this chain — do not price from another network's ticker
      } else {
        const picked = pickDexPair(onChain, {
          symbol,
          allowDai: false,
          preferChains: [slug],
          majorGuard: true
        });
        if (picked) {
          const base = picked.baseToken?.address?.toLowerCase();
          if (!base || base === address.toLowerCase()) {
            const q = quoteFromPair(picked);
            // Without a base address the pair's h24 cannot be tied to this token.
            if (q && !base) return await withOwnChange({ priceUsd: q.priceUsd, change24h: null });
            if (q) return await withOwnChange(q);
          }
        }
      }
      const side = bestQuoteSideUsd(onChain, address);
      if (side) return await withOwnChange(side);
    } catch {
      // fall through to on-chain
    }
  }

  // 3) On-chain V3 / V2 vs quote anchors (wrapped native, and WETH on Polygon).
  //    Decimal-adjust raw Uniswap prices. Also try WETH on Polygon so stables are
  //    not forced through a bad WPOL native quote when a USDC/WETH pool exists.
  const dexes = DEX_REGISTRY[chain.id] || [];
  if (dexes.length === 0) return { priceUsd: null, change24h: null };

  const tokenDecimals = await resolveTokenDecimals(chain, address, client);

  type QuoteAnchor = { address: Address; usd: number; decimals: number };
  const anchors: QuoteAnchor[] = [];
  const wrapped = WRAPPED_NATIVE[chain.id];
  if (wrapped && wrapped !== NATIVE_TOKEN_ADDRESS) {
    const nq = await getNativeQuoteUsd(chain, fetchImpl, client);
    if (nq.priceUsd != null) {
      anchors.push({ address: wrapped as Address, usd: nq.priceUsd, decimals: 18 });
    }
  }
  // Known USD stables at $1 — pool ratios only; used when DexScreener has no
  // pairs for this chain (Polygon) or as an additional anchor.
  for (const s of stableAnchorsOnChain(chain)) {
    if (s.address.toLowerCase() === address.toLowerCase()) continue;
    anchors.push({ address: s.address, usd: 1, decimals: s.decimals });
  }
  if (anchors.length === 0) return { priceUsd: null, change24h: null };

  for (const anchor of anchors) {
    const px = await quoteTokenVsAnchorUsd(
      client,
      address,
      tokenDecimals,
      anchor.address,
      anchor.decimals,
      anchor.usd,
      dexes
    );
    if (px != null) {
      // On-chain pools give a price but no 24h change. Use the token's own
      // change when a base-side DexScreener pair on this chain reports it.
      return await withOwnChange({ priceUsd: px, change24h: null });
    }
  }
  return { priceUsd: null, change24h: null };
};


/** Number-only wrapper kept for the legacy callers. */
export const getTokenPriceUsd = async (
  chain: Chain,
  symbol: string,
  address: Address,
  isNative: boolean,
  client: PublicClient,
  fetchImpl: typeof fetch = fetch
): Promise<number | null> => {
  const q = await getTokenQuoteUsd(
    chain,
    symbol,
    address,
    isNative,
    client,
    fetchImpl
  );
  return q.priceUsd;
};
