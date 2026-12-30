/**
 * @file moveEstimate.test.ts
 * @description Fee/quote unavailable vs valued; Confirm submitSend present
 */
import { describe, expect, it, vi } from "vitest";
import {
  estimateErc20TransferFee,
  estimateSendFee,
  quoteSwapRoute,
  submitSend,
  txExplorerUrl
} from "./moveEstimate";
import { mainnet } from "viem/chains";
import type { Address, PublicClient } from "viem";

describe("moveEstimate fee and quote", () => {
  it("returns unavailable when estimateGas fails", async () => {
    const client = {
      estimateGas: vi.fn(async () => {
        throw new Error("boom");
      }),
      getGasPrice: vi.fn(async () => 1n)
    } as unknown as PublicClient;
    const fee = await estimateSendFee({
      client,
      account: "0x1111111111111111111111111111111111111111",
      to: "0x2222222222222222222222222222222222222222",
      valueWei: 1n,
      nativeSymbol: "ETH"
    });
    expect(fee.status).toBe("unavailable");
    expect(fee.label).toBe("Fee estimate unavailable.");
  });

  it("returns valued fee when gas and price work", async () => {
    const client = {
      estimateGas: vi.fn(async () => 21000n),
      getGasPrice: vi.fn(async () => 1_000_000_000n)
    } as unknown as PublicClient;
    const fee = await estimateSendFee({
      client,
      account: "0x1111111111111111111111111111111111111111",
      to: "0x2222222222222222222222222222222222222222",
      valueWei: 1n,
      nativeSymbol: "ETH",
      nativePriceUsd: 3000
    });
    expect(fee.status).toBe("ok");
    if (fee.status === "ok") {
      expect(fee.nativeSymbol).toBe("ETH");
      expect(fee.label).toMatch(/Fee ≈/);
      expect(fee.usd).not.toBeNull();
    }
  });

  it("returns Quote unavailable when tokens cannot resolve", async () => {
    const client = {
      readContract: vi.fn()
    } as unknown as PublicClient;
    const q = await quoteSwapRoute({
      client,
      chain: mainnet,
      tokenInSymbol: "NOTATOKEN",
      tokenOutSymbol: "ALSONOT",
      amountIn: "1",
      slippagePct: 0.5
    });
    expect(q.status).toBe("unavailable");
    expect(q.label).toBe("Quote unavailable.");
  });
});

describe("submitSend handler", () => {
  it("is present and forwards native send to wallet", async () => {
    const sendTransactionAsync = vi.fn(async () => "0xabc" as `0x${string}`);
    const hash = await submitSend({
      sendTransactionAsync,
      account: "0x1111111111111111111111111111111111111111",
      to: "0x2222222222222222222222222222222222222222",
      valueWei: 5n,
      chainId: 1
    });
    expect(hash).toBe("0xabc");
    expect(sendTransactionAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "0x2222222222222222222222222222222222222222",
        value: 5n,
        chainId: 1
      })
    );
  });

  it("builds explorer urls when known", () => {
    expect(txExplorerUrl(1, "0x1")).toBe("https://etherscan.io/tx/0x1");
    expect(txExplorerUrl(9999, "0x1")).toBeNull();
  });
});


describe("estimateErc20TransferFee", () => {
  it("returns unavailable on failure", async () => {
    const client = {
      estimateGas: vi.fn(async () => {
        throw new Error("no");
      }),
      getGasPrice: vi.fn(async () => 1n)
    } as unknown as PublicClient;
    const fee = await estimateErc20TransferFee({
      client,
      account: "0x1111111111111111111111111111111111111111",
      token: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      to: "0x2222222222222222222222222222222222222222",
      amountWei: 1n,
      nativeSymbol: "ETH"
    });
    expect(fee.status).toBe("unavailable");
  });

  it("returns valued fee when gas works", async () => {
    const client = {
      estimateGas: vi.fn(async () => 65000n),
      getGasPrice: vi.fn(async () => 2_000_000_000n)
    } as unknown as PublicClient;
    const fee = await estimateErc20TransferFee({
      client,
      account: "0x1111111111111111111111111111111111111111",
      token: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
      to: "0x2222222222222222222222222222222222222222",
      amountWei: 1n,
      nativeSymbol: "ETH"
    });
    expect(fee.status).toBe("ok");
  });
});

describe("submitSend erc20", () => {
  it("encodes transfer and sends to token", async () => {
    const sendTransactionAsync = vi.fn(async () => "0xdef" as `0x${string}`);
    const hash = await submitSend({
      sendTransactionAsync,
      account: "0x1111111111111111111111111111111111111111",
      to: "0x2222222222222222222222222222222222222222",
      valueWei: 0n,
      chainId: 1,
      erc20: {
        token: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
        amountWei: 10n
      }
    });
    expect(hash).toBe("0xdef");
    expect(sendTransactionAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
        chainId: 1
      })
    );
  });
});

describe("quoteSwapRoute valued path", () => {
  it("returns valued quote for ETH/USDC when V2 reserves exist", async () => {
    const client = {
      readContract: vi.fn(async ({ functionName }: { functionName: string }) => {
        if (functionName === "getPair") {
          return "0x1111111111111111111111111111111111111111";
        }
        if (functionName === "token0") {
          return "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2";
        }
        if (functionName === "getReserves") {
          return [10n ** 24n, 10n ** 12n, 0];
        }
        if (functionName === "getAmountOut") {
          return 1_000_000n;
        }
        return 0n;
      })
    } as unknown as PublicClient;
    const q = await quoteSwapRoute({
      client,
      chain: mainnet,
      tokenInSymbol: "ETH",
      tokenOutSymbol: "USDC",
      amountIn: "1",
      slippagePct: 0.5
    });
    expect(q.status).toBe("ok");
    if (q.status === "ok") {
      expect(q.tokenOut).toMatch(/USDC/i);
      // Computed from reserves with the V2 0.3% fee (pair has no getAmountOut).
      expect(q.amountOutWei).toBe(996_999n);
      expect(q.minOutWei).toBeLessThan(q.amountOutWei);
    }
  });
});

describe("moveEstimate edge cases", () => {
  it("zero gas is unavailable", async () => {
    const client = {
      estimateGas: vi.fn(async () => 0n),
      getGasPrice: vi.fn(async () => 1n)
    } as unknown as PublicClient;
    const fee = await estimateSendFee({
      client,
      account: "0x1111111111111111111111111111111111111111",
      to: "0x2222222222222222222222222222222222222222",
      valueWei: 1n,
      nativeSymbol: "ETH"
    });
    expect(fee.status).toBe("unavailable");
  });

  it("non-positive amount yields Quote unavailable", async () => {
    const client = { readContract: vi.fn() } as unknown as PublicClient;
    const q = await quoteSwapRoute({
      client,
      chain: mainnet,
      tokenInSymbol: "ETH",
      tokenOutSymbol: "USDC",
      amountIn: "0",
      slippagePct: 0.5
    });
    expect(q.status).toBe("unavailable");
  });

  it("never treats ETH as native on Polygon or HyperEVM", async () => {
    const { isNativeSymbolForChain, resolveKnownToken } = await import("./moveEstimate");
    const { polygon, hyperEvm } = await import("viem/chains");
    expect(isNativeSymbolForChain("ETH", mainnet)).toBe(true);
    expect(isNativeSymbolForChain("ETH", polygon)).toBe(false);
    expect(isNativeSymbolForChain("ETH", hyperEvm)).toBe(false);
    expect(isNativeSymbolForChain("POL", polygon)).toBe(true);
    expect(isNativeSymbolForChain("HYPE", hyperEvm)).toBe(true);
    expect(resolveKnownToken("ETH", polygon)).toBeNull();
    expect(resolveKnownToken("ETH", hyperEvm)).toBeNull();
    expect(resolveKnownToken("POL", polygon)?.isNative).toBe(true);
    expect(resolveKnownToken("HYPE", hyperEvm)?.isNative).toBe(true);
  });

  it("resolves mixed-case COMMON_TOKENS symbols (cbBTC, cbETH, pUSD)", async () => {
    const { resolveKnownToken } = await import("./moveEstimate");
    const { base, polygon } = await import("viem/chains");
    expect(resolveKnownToken("cbBTC", mainnet)?.symbol).toBe("cbBTC");
    expect(resolveKnownToken("CBBTC", base)?.symbol).toBe("cbBTC");
    expect(resolveKnownToken("cbeth", mainnet)?.symbol).toBe("cbETH");
    expect(resolveKnownToken("pUSD", polygon)?.symbol).toBe("pUSD");
    expect(resolveKnownToken("pusd", polygon)?.symbol).toBe("pUSD");
  });

  it("parses slippage accurately (0 preserved, negative and >50 rejected)", async () => {
    const { parseSlippagePct } = await import("./moveEstimate");
    expect(parseSlippagePct("")).toBe(0.5);
    expect(parseSlippagePct("0")).toBe(0);
    expect(parseSlippagePct("0.5")).toBe(0.5);
    expect(parseSlippagePct("50")).toBe(50);
    expect(parseSlippagePct("-1")).toBeNull();
    expect(parseSlippagePct("50.1")).toBeNull();
    expect(parseSlippagePct("100")).toBeNull();
    expect(parseSlippagePct("abc")).toBeNull();
  });

  it("rejects self-swap and invalid slippage in quoteSwapRoute", async () => {
    const client = { readContract: vi.fn() } as unknown as PublicClient;
    const selfEth = await quoteSwapRoute({
      client,
      chain: mainnet,
      tokenInSymbol: "ETH",
      tokenOutSymbol: "ETH",
      amountIn: "1",
      slippagePct: 0.5
    });
    expect(selfEth.status).toBe("unavailable");
    const wrapSelf = await quoteSwapRoute({
      client,
      chain: mainnet,
      tokenInSymbol: "ETH",
      tokenOutSymbol: "WETH",
      amountIn: "1",
      slippagePct: 0.5
    });
    expect(wrapSelf.status).toBe("unavailable");
    const badSlip = await quoteSwapRoute({
      client,
      chain: mainnet,
      tokenInSymbol: "ETH",
      tokenOutSymbol: "USDC",
      amountIn: "1",
      slippagePct: 100
    });
    expect(badSlip.status).toBe("unavailable");
    expect(client.readContract).not.toHaveBeenCalled();
  });

  it("handles non-finite values in formatFeeUsd without throwing", async () => {
    const { formatFeeUsd } = await import("./moveEstimate");
    expect(formatFeeUsd(Number.NaN)).toBe("—");
    expect(formatFeeUsd(Number.POSITIVE_INFINITY)).toBe("—");
  });
});
