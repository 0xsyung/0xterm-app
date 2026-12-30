/**
 * @file moveEstimate.ts
 * @description V2 Move fee estimate + swap quote helpers (honest unavailable on failure)
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
import {
  encodeFunctionData,
  formatEther,
  formatUnits,
  parseAbi,
  parseUnits,
  type Address,
  type Chain,
  type Hex,
  type PublicClient
} from "viem";
import {
  DEX_REGISTRY,
  NATIVE_TOKEN_ADDRESS,
  WRAPPED_NATIVE,
  findCommonToken,
  uniV2FactoryAbi,
  uniV2PairAbi
} from "@/components/terminal/constants";

export type FeeEstimate =
  | {
      status: "ok";
      nativeAmount: string;
      nativeSymbol: string;
      usd: number | null;
      label: string;
    }
  | { status: "unavailable"; label: string };

export type SwapQuote =
  | {
      status: "ok";
      amountOut: string;
      tokenOut: string;
      minOut: string;
      amountOutWei: bigint;
      minOutWei: bigint;
      label: string;
    }
  | { status: "unavailable"; label: string };

export const MAX_SLIPPAGE_PCT = 50;

/**
 * Parse a user-entered slippage percentage. Empty input defaults to 0.5%.
 * Explicit "0" is preserved as 0 (not coerced to 0.5). Negative, non-finite,
 * or > MAX_SLIPPAGE_PCT values return null so callers refuse unsafe quotes.
 */
export function parseSlippagePct(raw: string | number): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 && raw <= MAX_SLIPPAGE_PCT
      ? raw
      : null;
  }
  const trimmed = raw.trim();
  if (!trimmed) return 0.5;
  const n = Number(trimmed);
  if (!Number.isFinite(n) || n < 0 || n > MAX_SLIPPAGE_PCT) return null;
  return n;
}

const ERC20_TRANSFER_ABI = parseAbi([
  "function transfer(address to, uint256 amount) returns (bool)"
]);

export type ResolvedMoveToken = {
  address: Address;
  symbol: string;
  decimals: number;
  isNative: boolean;
};

/**
 * Strictly check whether `symbol` is the native gas currency of `chain`.
 * Never treats "ETH" as native on non-ETH chains (e.g. Polygon POL, HyperEVM HYPE).
 */
export function isNativeSymbolForChain(
  symbol: string,
  chain: Chain | undefined
): boolean {
  const sym = symbol.trim().toUpperCase();
  if (!chain || !sym) return false;
  if (sym === chain.nativeCurrency.symbol.toUpperCase()) return true;
  if ((chain.id === 137 || chain.id === 80002) && (sym === "POL" || sym === "MATIC")) {
    return true;
  }
  if ((chain.id === 999 || chain.id === 998) && sym === "HYPE") return true;
  return false;
}

export function resolveKnownToken(
  symbol: string,
  chain: Chain
): ResolvedMoveToken | null {
  const sym = symbol.trim().toUpperCase();
  if (!sym) return null;
  if (isNativeSymbolForChain(sym, chain)) {
    return {
      address: NATIVE_TOKEN_ADDRESS as Address,
      symbol: chain.nativeCurrency.symbol,
      decimals: chain.nativeCurrency.decimals ?? 18,
      isNative: true
    };
  }
  const hit = findCommonToken(chain.id, symbol);
  if (!hit) return null;
  const isNative =
    hit.address.toLowerCase() === NATIVE_TOKEN_ADDRESS.toLowerCase();
  return {
    address: hit.address as Address,
    symbol: hit.symbol || sym,
    decimals: hit.decimals,
    isNative
  };
}

/** Native send gas estimate × fee data. Never invents a USD figure. */
export async function estimateSendFee(opts: {
  client: PublicClient;
  account: Address;
  to: Address;
  valueWei: bigint;
  nativeSymbol: string;
  nativePriceUsd?: number | null;
}): Promise<FeeEstimate> {
  try {
    const [gas, fee] = await Promise.all([
      opts.client.estimateGas({
        account: opts.account,
        to: opts.to,
        value: opts.valueWei
      }),
      opts.client.getGasPrice()
    ]);
    if (gas <= 0n || fee <= 0n) {
      return { status: "unavailable", label: "Fee estimate unavailable." };
    }
    const wei = gas * fee;
    const nativeAmount = formatEther(wei);
    const rawUsd =
      opts.nativePriceUsd != null && Number.isFinite(opts.nativePriceUsd)
        ? Number(nativeAmount) * opts.nativePriceUsd
        : null;
    const usd = rawUsd != null && Number.isFinite(rawUsd) ? rawUsd : null;
    const usdPart =
      usd != null
        ? " (≈ $" +
          formatFeeUsd(usd) +
          ")"
        : "";
    return {
      status: "ok",
      nativeAmount,
      nativeSymbol: opts.nativeSymbol,
      usd,
      label: "Fee ≈ " + nativeAmount + " " + opts.nativeSymbol + usdPart
    };
  } catch {
    return { status: "unavailable", label: "Fee estimate unavailable." };
  }
}

/** ERC-20 transfer fee estimate (gas × fee data). */
export async function estimateErc20TransferFee(opts: {
  client: PublicClient;
  account: Address;
  token: Address;
  to: Address;
  amountWei: bigint;
  nativeSymbol: string;
  nativePriceUsd?: number | null;
}): Promise<FeeEstimate> {
  try {
    const data = encodeFunctionData({
      abi: ERC20_TRANSFER_ABI,
      functionName: "transfer",
      args: [opts.to, opts.amountWei]
    });
    const [gas, fee] = await Promise.all([
      opts.client.estimateGas({
        account: opts.account,
        to: opts.token,
        data
      }),
      opts.client.getGasPrice()
    ]);
    if (gas <= 0n || fee <= 0n) {
      return { status: "unavailable", label: "Fee estimate unavailable." };
    }
    const wei = gas * fee;
    const nativeAmount = formatEther(wei);
    const rawUsd =
      opts.nativePriceUsd != null && Number.isFinite(opts.nativePriceUsd)
        ? Number(nativeAmount) * opts.nativePriceUsd
        : null;
    const usd = rawUsd != null && Number.isFinite(rawUsd) ? rawUsd : null;
    const usdPart =
      usd != null
        ? " (≈ $" +
          formatFeeUsd(usd) +
          ")"
        : "";
    return {
      status: "ok",
      nativeAmount,
      nativeSymbol: opts.nativeSymbol,
      usd,
      label: "Fee ≈ " + nativeAmount + " " + opts.nativeSymbol + usdPart
    };
  } catch {
    return { status: "unavailable", label: "Fee estimate unavailable." };
  }
}

/**
 * Uniswap V2 amount out from reserves: amountIn * 997 * reserveOut /
 * (reserveIn * 1000 + amountIn * 997). Returns 0 for non-positive inputs.
 */
export function v2AmountOut(
  amountIn: bigint,
  reserveIn: bigint,
  reserveOut: bigint
): bigint {
  if (amountIn <= 0n || reserveIn <= 0n || reserveOut <= 0n) return 0n;
  const amountInWithFee = amountIn * 997n;
  return (
    (amountInWithFee * reserveOut) / (reserveIn * 1000n + amountInWithFee)
  );
}

function pickDex(chainId: number) {
  const list = DEX_REGISTRY[chainId] || [];
  return list.find((d) => d.type === "V2") || null;
}

/** Quote existing Uniswap V2/V3 route. Honest unavailable on failure. */
export async function quoteSwapRoute(opts: {
  client: PublicClient;
  chain: Chain;
  tokenInSymbol: string;
  tokenOutSymbol: string;
  amountIn: string;
  slippagePct: number;
}): Promise<SwapQuote> {
  const unavailable = (): SwapQuote => ({
    status: "unavailable",
    label: "Quote unavailable."
  });
  try {
    const amountNum = Number(opts.amountIn);
    if (!Number.isFinite(amountNum) || amountNum <= 0) return unavailable();

    const slip = parseSlippagePct(opts.slippagePct);
    if (slip === null) return unavailable();

    const dex = pickDex(opts.chain.id);
    if (!dex) return unavailable();

    const fromToken = resolveKnownToken(opts.tokenInSymbol, opts.chain);
    const toToken = resolveKnownToken(opts.tokenOutSymbol, opts.chain);
    if (!fromToken || !toToken) return unavailable();

    const amountInWei = parseUnits(opts.amountIn, fromToken.decimals);
    const wrapped = WRAPPED_NATIVE[opts.chain.id];
    const addrIn = fromToken.isNative
      ? ((wrapped as Address) || fromToken.address)
      : fromToken.address;
    const addrOut = toToken.isNative
      ? ((wrapped as Address) || toToken.address)
      : toToken.address;
    if (
      addrIn.toLowerCase() === addrOut.toLowerCase() ||
      addrIn.toLowerCase() === NATIVE_TOKEN_ADDRESS.toLowerCase() ||
      addrOut.toLowerCase() === NATIVE_TOKEN_ADDRESS.toLowerCase()
    ) {
      return unavailable();
    }

    let expectedOutWei = 0n;
    if (dex.type === "V2") {
      const pair = (await opts.client.readContract({
        address: dex.factory as Address,
        abi: uniV2FactoryAbi,
        functionName: "getPair",
        args: [addrIn, addrOut]
      })) as Address;
      if (pair && pair.toLowerCase() !== NATIVE_TOKEN_ADDRESS.toLowerCase()) {
        const [token0, reserves] = await Promise.all([
          opts.client.readContract({
            address: pair,
            abi: uniV2PairAbi,
            functionName: "token0"
          }),
          opts.client.readContract({
            address: pair,
            abi: uniV2PairAbi,
            functionName: "getReserves"
          })
        ]);
        const inIsToken0 =
          (token0 as string).toLowerCase() === addrIn.toLowerCase();
        const typed = reserves as readonly [bigint, bigint, number];
        const reserveIn = inIsToken0 ? typed[0] : typed[1];
        const reserveOut = inIsToken0 ? typed[1] : typed[0];
        if (reserveIn > 0n && reserveOut > 0n) {
          // Uniswap V2 pairs have no getAmountOut; compute it from reserves
          // with the V2 formula (0.3% fee), as the router library does.
          expectedOutWei = v2AmountOut(amountInWei, reserveIn, reserveOut);
        }
      }
    } else {
      expectedOutWei = 0n;
    }
    if (expectedOutWei <= 0n) return unavailable();

    const tolerated =
      (expectedOutWei * BigInt(Math.round(slip * 100))) / 10000n;
    const minOutWei =
      expectedOutWei > tolerated ? expectedOutWei - tolerated : 0n;
    const amountOut = formatUnits(expectedOutWei, toToken.decimals);
    const minOut = formatUnits(minOutWei, toToken.decimals);
    const outSym = toToken.symbol || opts.tokenOutSymbol;
    return {
      status: "ok",
      amountOut,
      tokenOut: outSym,
      minOut,
      amountOutWei: expectedOutWei,
      minOutWei,
      label: "≈ " + amountOut + " " + outSym
    };
  } catch {
    return unavailable();
  }
}

export type SubmitSendArgs = {
  sendTransactionAsync: (args: {
    to: Address;
    value?: bigint;
    data?: Hex;
    chainId?: number;
  }) => Promise<Hex>;
  account: Address;
  to: Address;
  valueWei: bigint;
  chainId: number;
  /** When set, encode ERC-20 transfer instead of native value send. */
  erc20?: { token: Address; amountWei: bigint };
};

export async function submitSend(args: SubmitSendArgs): Promise<Hex> {
  if (args.erc20) {
    const data = encodeFunctionData({
      abi: ERC20_TRANSFER_ABI,
      functionName: "transfer",
      args: [args.to, args.erc20.amountWei]
    });
    return args.sendTransactionAsync({
      to: args.erc20.token,
      data,
      chainId: args.chainId
    });
  }
  return args.sendTransactionAsync({
    to: args.to,
    value: args.valueWei,
    chainId: args.chainId
  });
}

const ERC20_ALLOWANCE_ABI = parseAbi([
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)"
]);

export type EnsureAllowanceArgs = {
  client: Pick<PublicClient, "readContract" | "waitForTransactionReceipt">;
  sendTransactionAsync: SubmitSendArgs["sendTransactionAsync"];
  token: Address;
  owner: Address;
  spender: Address;
  amountWei: bigint;
  chainId: number;
};

/**
 * Token-in swap guard, mirroring the terminal SwapWidget: read the ERC-20
 * allowance for the V2 router and, when it is short, approve the router through
 * the connected wallet and wait for the approval receipt before the swap.
 * A non-zero but short allowance is reset to 0 first (USDT-style tokens reject
 * changing a non-zero allowance directly). Throws on rejection, failure, or a
 * reverted approval so the caller never swaps on a short allowance.
 * Returns the approval hash when an approval was sent, otherwise null.
 */
export async function ensureRouterAllowance(
  args: EnsureAllowanceArgs
): Promise<Hex | null> {
  const allowance = (await args.client.readContract({
    address: args.token,
    abi: ERC20_ALLOWANCE_ABI,
    functionName: "allowance",
    args: [args.owner, args.spender]
  })) as bigint;
  if (allowance >= args.amountWei) return null;

  const approve = (amount: bigint) =>
    args.sendTransactionAsync({
      to: args.token,
      data: encodeFunctionData({
        abi: ERC20_ALLOWANCE_ABI,
        functionName: "approve",
        args: [args.spender, amount]
      }),
      chainId: args.chainId
    });

  if (allowance > 0n) {
    const resetHash = await approve(0n);
    const resetReceipt = await args.client.waitForTransactionReceipt({
      hash: resetHash
    });
    if (resetReceipt.status === "reverted") {
      throw new Error("Approval reset transaction reverted.");
    }
  }
  const hash = await approve(args.amountWei);
  const receipt = await args.client.waitForTransactionReceipt({ hash });
  if (receipt.status === "reverted") {
    throw new Error("Approval transaction reverted.");
  }
  return hash;
}

/**
 * Live native-asset USD price for the chain (DexScreener via the terminal
 * pricing helper). Returns null when the price is unknown so callers keep USD
 * off the fee line instead of inventing a figure.
 */
export async function loadNativePriceUsd(
  chain: Chain,
  loader?: (chain: Chain) => Promise<number | null>
): Promise<number | null> {
  try {
    const load =
      loader ??
      (await import("@/components/terminal/pricing")).getNativePriceUsd;
    const price = await load(chain);
    return price != null && Number.isFinite(price) && price > 0 ? price : null;
  } catch {
    return null;
  }
}

/** Swap fee line from gas price × 250000 gas. USD only when native is priced. */
export function swapFeeFromGasPrice(
  gasPrice: bigint,
  nativeSymbol: string,
  nativePriceUsd: number | null
): FeeEstimate {
  if (gasPrice <= 0n) {
    return { status: "unavailable", label: "Fee estimate unavailable." };
  }
  const nativeAmount = formatEther(250000n * gasPrice);
  const rawUsd =
    nativePriceUsd != null && Number.isFinite(nativePriceUsd)
      ? Number(nativeAmount) * nativePriceUsd
      : null;
  const usd = rawUsd != null && Number.isFinite(rawUsd) ? rawUsd : null;
  const usdPart =
    usd != null
      ? " (≈ $" +
        formatFeeUsd(usd) +
        ")"
      : "";
  return {
    status: "ok",
    nativeAmount,
    nativeSymbol,
    usd,
    label: "Fee ≈ " + nativeAmount + " " + nativeSymbol + usdPart
  };
}

const MOVE_KNOWN_ERRORS = new Set([
  "Quote unavailable.",
  "Approval transaction reverted.",
  "Approval reset transaction reverted.",
  "Transaction reverted.",
  "Token not recognized for send.",
  "Network client unavailable."
]);

const MOVE_MAX_ERROR_CHARS = 120;

/**
 * Short, readable Confirm failure text. Never returns the raw provider dump
 * (RPC URL, request arguments, eth_sendTransaction body). Prefers the wallet
 * library's shortMessage, maps rejection / funds / revert cases, and falls
 * back to "Transaction failed." when the message is long or carries request
 * details.
 */
export function formatMoveTxError(err: unknown): string {
  const e = (err && typeof err === "object" ? err : {}) as {
    shortMessage?: unknown;
    message?: unknown;
    details?: unknown;
    code?: unknown;
    cause?: unknown;
  };
  const full =
    typeof err === "string"
      ? err
      : [e.shortMessage, e.message, e.details]
          .filter((v) => typeof v === "string")
          .join("\n") || String(err);
  const cause = e.cause as { code?: unknown } | undefined;
  if (
    e.code === 4001 ||
    cause?.code === 4001 ||
    /user rejected|user denied|rejected the request|denied transaction/i.test(
      full
    )
  ) {
    return "Transaction rejected.";
  }
  if (/insufficient funds/i.test(full)) {
    return "Insufficient balance for this transaction.";
  }
  if (err == null || (typeof err !== "string" && typeof err !== "object")) {
    return "Transaction failed.";
  }
  if (err instanceof Error && !err.message.trim() && !e.shortMessage) {
    return "Transaction failed.";
  }
  const short =
    typeof e.shortMessage === "string" && e.shortMessage.trim()
      ? e.shortMessage
      : full;
  const first = short.split("\n")[0].trim();
  if (MOVE_KNOWN_ERRORS.has(first)) return first;
  if (/execution reverted|transaction reverted/i.test(full)) {
    return "Transaction reverted.";
  }
  if (
    !first ||
    first.length > MOVE_MAX_ERROR_CHARS ||
    /https?:\/\/|eth_sendTransaction|Request Arguments|Raw Call Arguments|[{}]/i.test(
      first
    )
  ) {
    return "Transaction failed.";
  }
  return first;
}

/**
 * Fee USD text (without the $). Two decimals normally; a non-zero amount that
 * would round to 0 at two decimals keeps enough decimals to show its first
 * significant digits, so a real fee never displays as $0.
 */
export function formatFeeUsd(usd: number): string {
  if (!Number.isFinite(usd)) return "—";
  const abs = Math.abs(usd);
  if (abs === 0 || abs >= 0.005) {
    return usd.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
  const digits = Math.min(20, Math.ceil(-Math.log10(abs)) + 1);
  return usd.toLocaleString(undefined, {
    maximumFractionDigits: digits,
    minimumFractionDigits: 0
  });
}

/** Build explorer tx URL when a hash exists. */
export function txExplorerUrl(chainId: number, hash: string): string | null {
  const bases: Record<number, string> = {
    1: "https://etherscan.io/tx/",
    42161: "https://arbiscan.io/tx/",
    8453: "https://basescan.org/tx/",
    137: "https://polygonscan.com/tx/",
    10: "https://optimistic.etherscan.io/tx/",
    999: "https://explorer.hyperliquid.xyz/tx/",
    11155111: "https://sepolia.etherscan.io/tx/",
    421614: "https://sepolia.arbiscan.io/tx/",
    84532: "https://sepolia.basescan.org/tx/",
    80002: "https://amoy.polygonscan.com/tx/",
    11155420: "https://sepolia-optimism.etherscan.io/tx/",
    998: "https://testnet.purrsec.com/tx/"
  };
  const base = bases[chainId];
  if (!base || !hash) return null;
  return base + hash;
}
