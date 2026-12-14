/**
 * @file moveEstimate.feeError.test.ts
 * @description Native USD on swap fee line; short readable Confirm error text
 */
import { describe, expect, it, vi } from "vitest";
import { mainnet } from "viem/chains";
import {
  formatMoveTxError,
  loadNativePriceUsd,
  swapFeeFromGasPrice
} from "./moveEstimate";

describe("loadNativePriceUsd", () => {
  it("returns the live price when positive and finite", async () => {
    const loader = vi.fn(async () => 3000);
    await expect(loadNativePriceUsd(mainnet, loader)).resolves.toBe(3000);
  });

  it("returns null for unknown, zero, or failing lookups", async () => {
    await expect(
      loadNativePriceUsd(mainnet, async () => null)
    ).resolves.toBeNull();
    await expect(loadNativePriceUsd(mainnet, async () => 0)).resolves.toBeNull();
    await expect(
      loadNativePriceUsd(mainnet, async () => Number.NaN)
    ).resolves.toBeNull();
    await expect(
      loadNativePriceUsd(mainnet, async () => {
        throw new Error("offline");
      })
    ).resolves.toBeNull();
  });
});

describe("swapFeeFromGasPrice", () => {
  it("includes USD when the native asset is priced", () => {
    const fee = swapFeeFromGasPrice(1_000_000_000n, "ETH", 3000);
    expect(fee.status).toBe("ok");
    if (fee.status === "ok") {
      expect(fee.usd).toBeCloseTo(0.75, 6);
      expect(fee.label).toBe("Fee ≈ 0.00025 ETH (≈ $0.75)");
    }
  });

  it("omits USD when the native asset is not priced", () => {
    const fee = swapFeeFromGasPrice(1_000_000_000n, "ETH", null);
    expect(fee.status).toBe("ok");
    if (fee.status === "ok") {
      expect(fee.usd).toBeNull();
      expect(fee.label).toBe("Fee ≈ 0.00025 ETH");
    }
  });

  it("is unavailable when gas price is zero", () => {
    expect(swapFeeFromGasPrice(0n, "ETH", 3000).label).toBe(
      "Fee estimate unavailable."
    );
  });
});

describe("formatMoveTxError", () => {
  it("maps user rejection to readable copy", () => {
    expect(
      formatMoveTxError(new Error("User rejected the request."))
    ).toBe("Transaction rejected.");
    expect(
      formatMoveTxError(
        Object.assign(new Error("denied"), { code: 4001 })
      )
    ).toBe("Transaction rejected.");
    expect(
      formatMoveTxError(
        Object.assign(new Error("wallet"), { cause: { code: 4001 } })
      )
    ).toBe("Transaction rejected.");
  });

  it("drops the RPC URL and request body from a provider dump", () => {
    const dump = new Error(
      "An unknown RPC error occurred.\n\nURL: https://rpc.example/v2/key\nRequest body: {\"method\":\"eth_sendTransaction\"}"
    );
    const out = formatMoveTxError(dump);
    expect(out).toBe("An unknown RPC error occurred.");
    expect(out).not.toMatch(/https?:|eth_sendTransaction/);
  });

  it("prefers shortMessage and never returns a URL-only line", () => {
    const err = Object.assign(
      new Error("URL: https://rpc.example\nRequest Arguments: {}"),
      { shortMessage: "HTTP request failed." }
    );
    expect(formatMoveTxError(err)).toBe("HTTP request failed.");
    expect(formatMoveTxError(new Error("https://rpc.example failed"))).toBe(
      "Transaction failed."
    );
  });

  it("maps insufficient funds and reverts", () => {
    expect(
      formatMoveTxError(new Error("insufficient funds for gas * price + value"))
    ).toBe("Insufficient balance for this transaction.");
    expect(formatMoveTxError(new Error("execution reverted"))).toBe(
      "Transaction reverted."
    );
  });

  it("keeps known app errors", () => {
    expect(formatMoveTxError(new Error("Approval transaction reverted."))).toBe(
      "Approval transaction reverted."
    );
    expect(formatMoveTxError(new Error("Quote unavailable."))).toBe(
      "Quote unavailable."
    );
  });

  it("falls back for long, empty, or non-Error values", () => {
    expect(formatMoveTxError(new Error("x".repeat(200)))).toBe(
      "Transaction failed."
    );
    expect(formatMoveTxError(new Error(""))).toBe("Transaction failed.");
    expect(formatMoveTxError(null)).toBe("Transaction failed.");
    expect(formatMoveTxError("boom")).toBe("boom");
  });
});
