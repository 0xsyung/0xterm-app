/**
 * @file moveEstimate.allowance.test.ts
 * @description Token-in swap allowance guard before Confirm Swap (wallet calls mocked)
 */
import { describe, expect, it, vi } from "vitest";
import { decodeFunctionData, parseAbi, type Address, type Hex } from "viem";
import { ensureRouterAllowance } from "./moveEstimate";

const ABI = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)"
]);
const TOKEN = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" as Address;
const OWNER = "0x1111111111111111111111111111111111111111" as Address;
const ROUTER = "0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D" as Address;

function setup(allowance: bigint, statuses: string[] = ["success", "success"]) {
  const readContract = vi.fn(async () => allowance);
  let i = 0;
  const waitForTransactionReceipt = vi.fn(async ({ hash }: { hash: Hex }) => ({
    status: statuses[i++] || "success",
    transactionHash: hash
  }));
  let n = 0;
  const sendTransactionAsync = vi.fn(
    async (_a: { to: Address; data?: Hex }) => ("0x" + String(++n).padStart(2, "0")) as Hex
  );
  return {
    args: {
      client: { readContract, waitForTransactionReceipt } as never,
      sendTransactionAsync,
      token: TOKEN,
      owner: OWNER,
      spender: ROUTER,
      amountWei: 1_000_000n,
      chainId: 1
    },
    readContract,
    waitForTransactionReceipt,
    sendTransactionAsync
  };
}

function approvedAmount(data: Hex): bigint {
  const d = decodeFunctionData({ abi: ABI, data });
  expect(d.functionName).toBe("approve");
  expect((d.args[0] as string).toLowerCase()).toBe(ROUTER.toLowerCase());
  return d.args[1] as bigint;
}

describe("ensureRouterAllowance", () => {
  it("does not approve when allowance already covers the amount", async () => {
    const s = setup(1_000_000n);
    await expect(ensureRouterAllowance(s.args)).resolves.toBeNull();
    expect(s.readContract).toHaveBeenCalledTimes(1);
    expect(s.sendTransactionAsync).not.toHaveBeenCalled();
  });

  it("approves the router for the amount and waits for the receipt when allowance is zero", async () => {
    const s = setup(0n);
    const hash = await ensureRouterAllowance(s.args);
    expect(hash).toBe("0x01");
    expect(s.sendTransactionAsync).toHaveBeenCalledTimes(1);
    const call = s.sendTransactionAsync.mock.calls[0][0] as { to: string; data: Hex };
    expect(call.to.toLowerCase()).toBe(TOKEN.toLowerCase());
    expect(approvedAmount(call.data)).toBe(1_000_000n);
    expect(s.waitForTransactionReceipt).toHaveBeenCalledWith({ hash: "0x01" });
  });

  it("resets a non-zero short allowance to 0 before approving the amount", async () => {
    const s = setup(5n);
    await ensureRouterAllowance(s.args);
    expect(s.sendTransactionAsync).toHaveBeenCalledTimes(2);
    const first = s.sendTransactionAsync.mock.calls[0][0] as { data: Hex };
    const second = s.sendTransactionAsync.mock.calls[1][0] as { data: Hex };
    expect(approvedAmount(first.data)).toBe(0n);
    expect(approvedAmount(second.data)).toBe(1_000_000n);
  });

  it("throws when the approval reverts", async () => {
    const s = setup(0n, ["reverted"]);
    await expect(ensureRouterAllowance(s.args)).rejects.toThrow(
      "Approval transaction reverted."
    );
  });

  it("throws and stops when the reset approval reverts", async () => {
    const s = setup(5n, ["reverted"]);
    await expect(ensureRouterAllowance(s.args)).rejects.toThrow(
      "Approval reset transaction reverted."
    );
    expect(s.sendTransactionAsync).toHaveBeenCalledTimes(1);
  });

  it("propagates a wallet rejection of the approval", async () => {
    const s = setup(0n);
    s.sendTransactionAsync.mockRejectedValueOnce(
      new Error("User rejected the request.")
    );
    await expect(ensureRouterAllowance(s.args)).rejects.toThrow(/rejected/);
    expect(s.waitForTransactionReceipt).not.toHaveBeenCalled();
  });
});
