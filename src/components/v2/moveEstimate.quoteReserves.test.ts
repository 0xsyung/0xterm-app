/**
 * @file moveEstimate.quoteReserves.test.ts
 * @description V2 quote computed from reserves; pair has no getAmountOut (it reverts there)
 */
import { describe, expect, it, vi } from "vitest";
import { mainnet } from "viem/chains";
import type { Address, PublicClient } from "viem";
import { quoteSwapRoute, v2AmountOut } from "./moveEstimate";

const PAIR = "0xb4e16d0168e52d35cacd2c6185b44281ec28c9dc" as Address;
const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const WETH = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";

// Reserves shaped like the live ETH/USDC V2 pair: token0 USDC, token1 WETH.
const RESERVE_USDC = 20_000_000n * 10n ** 6n;
const RESERVE_WETH = 6_000n * 10n ** 18n;

function pairClient(opts: { pair?: Address; reserves?: [bigint, bigint] } = {}) {
  const calls: { address: string; functionName: string }[] = [];
  const readContract = vi.fn(
    async (a: { address: string; functionName: string }) => {
      calls.push({ address: a.address, functionName: a.functionName });
      if (a.functionName === "getAmountOut") {
        // Real Uniswap V2 pair contracts do not implement getAmountOut.
        throw new Error("execution reverted");
      }
      switch (a.functionName) {
        case "getPair":
          return opts.pair ?? PAIR;
        case "token0":
          return USDC;
        case "getReserves": {
          const [r0, r1] = opts.reserves ?? [RESERVE_USDC, RESERVE_WETH];
          return [r0, r1, 0];
        }
        default:
          throw new Error("unexpected " + a.functionName);
      }
    }
  );
  return { client: { readContract } as unknown as PublicClient, calls };
}

describe("v2AmountOut", () => {
  it("matches the Uniswap V2 formula with the 0.3% fee", () => {
    // 1 in, reserves 100 / 200: 1*997*200 / (100*1000 + 997) = 1973
    expect(v2AmountOut(1n, 100n, 200n)).toBe(1n);
    // 1000 in, reserves 100000 / 100000: 997000 * 100000 / (100000000 + 997000)
    expect(v2AmountOut(1000n, 100000n, 100000n)).toBe(987n);
  });

  it("returns 0 for non-positive inputs", () => {
    expect(v2AmountOut(0n, 100n, 200n)).toBe(0n);
    expect(v2AmountOut(1n, 0n, 200n)).toBe(0n);
    expect(v2AmountOut(1n, 100n, 0n)).toBe(0n);
  });
});

describe("quoteSwapRoute on a V2 pair", () => {
  it("quotes ETH to USDC from reserves without calling getAmountOut on the pair", async () => {
    const { client, calls } = pairClient();
    const q = await quoteSwapRoute({
      client,
      chain: mainnet,
      tokenInSymbol: "ETH",
      tokenOutSymbol: "USDC",
      amountIn: "0.01",
      slippagePct: 0.5
    });
    expect(calls.some((c) => c.functionName === "getAmountOut")).toBe(false);
    expect(q.status).toBe("ok");
    if (q.status === "ok") {
      const expected = v2AmountOut(10n ** 16n, RESERVE_WETH, RESERVE_USDC);
      expect(q.amountOutWei).toBe(expected);
      expect(q.amountOutWei).toBeGreaterThan(0n);
      expect(q.minOutWei).toBe(expected - (expected * 50n) / 10000n);
      expect(q.label).toMatch(/^≈ .+ USDC$/);
    }
  });

  it("quotes USDC to ETH with reserves ordered by token0", async () => {
    const { client, calls } = pairClient();
    const q = await quoteSwapRoute({
      client,
      chain: mainnet,
      tokenInSymbol: "USDC",
      tokenOutSymbol: "ETH",
      amountIn: "100",
      slippagePct: 0.5
    });
    expect(calls.some((c) => c.functionName === "getAmountOut")).toBe(false);
    expect(q.status).toBe("ok");
    if (q.status === "ok") {
      expect(q.amountOutWei).toBe(
        v2AmountOut(100n * 10n ** 6n, RESERVE_USDC, RESERVE_WETH)
      );
    }
    expect(WETH).toBeTruthy();
  });

  it("stays unavailable when there is no pair", async () => {
    const { client } = pairClient({
      pair: "0x0000000000000000000000000000000000000000"
    });
    const q = await quoteSwapRoute({
      client,
      chain: mainnet,
      tokenInSymbol: "ETH",
      tokenOutSymbol: "USDC",
      amountIn: "0.01",
      slippagePct: 0.5
    });
    expect(q.status).toBe("unavailable");
    expect(q.label).toBe("Quote unavailable.");
  });

  it("stays unavailable when reserves are empty", async () => {
    const { client } = pairClient({ reserves: [0n, 0n] });
    const q = await quoteSwapRoute({
      client,
      chain: mainnet,
      tokenInSymbol: "ETH",
      tokenOutSymbol: "USDC",
      amountIn: "0.01",
      slippagePct: 0.5
    });
    expect(q.status).toBe("unavailable");
  });
});
