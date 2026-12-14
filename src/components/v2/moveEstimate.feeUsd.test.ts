/**
 * @file moveEstimate.feeUsd.test.ts
 * @description Non-zero fee USD never displays as $0 (native Send, ERC-20 Send, Swap)
 */
import { describe, expect, it, vi } from "vitest";
import type { Address, PublicClient } from "viem";
import {
  estimateErc20TransferFee,
  estimateSendFee,
  formatFeeUsd,
  swapFeeFromGasPrice
} from "./moveEstimate";

const A = "0x1111111111111111111111111111111111111111" as Address;
const B = "0x2222222222222222222222222222222222222222" as Address;

// 21000 gas × ~0.0424 gwei ≈ 0.000000891047157 ETH, as seen at 390.
const client = {
  estimateGas: vi.fn(async () => 21000n),
  getGasPrice: vi.fn(async () => 42430817n)
} as unknown as PublicClient;

describe("formatFeeUsd", () => {
  it("keeps two decimals for amounts of half a cent or more", () => {
    expect(formatFeeUsd(0.75)).toBe("0.75");
    expect(formatFeeUsd(12.5)).toBe("12.5");
    expect(formatFeeUsd(0)).toBe("0");
  });

  it("shows significant digits for non-zero amounts under half a cent", () => {
    const out = formatFeeUsd(0.000000891047157 * 3000);
    expect(out).not.toMatch(/^0(\.0+)?$/);
    expect(Number(out)).toBeGreaterThan(0);
    expect(formatFeeUsd(0.0026)).toBe("0.0026");
  });
});

describe("fee paths keep non-zero USD visible", () => {
  it("native Send", async () => {
    const fee = await estimateSendFee({
      client,
      account: A,
      to: B,
      valueWei: 1n,
      nativeSymbol: "ETH",
      nativePriceUsd: 3000
    });
    expect(fee.status).toBe("ok");
    expect(fee.label).toMatch(/ETH \(≈ \$0\.0*1|ETH \(≈ \$0\.0*[1-9]/);
    expect(fee.label).not.toMatch(/\$0\)/);
  });

  it("ERC-20 Send", async () => {
    const fee = await estimateErc20TransferFee({
      client,
      account: A,
      token: B,
      to: A,
      amountWei: 1n,
      nativeSymbol: "ETH",
      nativePriceUsd: 3000
    });
    expect(fee.status).toBe("ok");
    expect(fee.label).toMatch(/\(≈ \$/);
    expect(fee.label).not.toMatch(/\$0\)/);
  });

  it("Swap", () => {
    const fee = swapFeeFromGasPrice(42430817n, "ETH", 3000);
    expect(fee.status).toBe("ok");
    expect(fee.label).toMatch(/\(≈ \$/);
    expect(fee.label).not.toMatch(/\$0\)/);
  });

  it("keeps USD off when the native price is unknown", async () => {
    const send = await estimateSendFee({
      client,
      account: A,
      to: B,
      valueWei: 1n,
      nativeSymbol: "ETH",
      nativePriceUsd: null
    });
    expect(send.label).not.toMatch(/\$/);
    expect(swapFeeFromGasPrice(42430817n, "ETH", null).label).not.toMatch(/\$/);
  });
});
