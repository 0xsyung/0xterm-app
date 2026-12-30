/** @vitest-environment jsdom */
/**
 * @file MoveScreen.confirm.test.tsx
 * @description Move Confirm submit: fee/quote states, pending, rejection, token-in approve (wallet calls mocked only)
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeFunctionData, parseAbi, type Hex } from "viem";
import { useEffect, type ReactNode } from "react";
import { FINANCE_THEME } from "../theme";
import { V2Provider, useV2 } from "../V2Context";

const PAIR = "0x00000000000000000000000000000000000000aa";
const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const DAI = "0x6b175474e89094c44da98b954eedeac495271d0f";
const ROUTER = "0x7a250d5630b4cf539739df2c5dacb4c659f2488d";
const WALLET = "0x18ae8e344728339b70258d13b73d28b95061ceca";
const APPROVE_ABI = parseAbi([
  "function approve(address spender, uint256 amount) returns (bool)"
]);

type Sent = { to: string; data?: Hex; value?: bigint; chainId?: number };

const state = {
  allowance: 0n as bigint,
  send: vi.fn(async (_a: Sent): Promise<Hex> => "0xswap"),
  receiptStatus: "success" as string,
  noPair: false
};

const client = {
  estimateGas: vi.fn(async () => 21000n),
  getGasPrice: vi.fn(async () => 1_000_000_000n),
  readContract: vi.fn(async (a: { functionName: string }) => {
    switch (a.functionName) {
      case "getPair":
        return state.noPair
          ? "0x0000000000000000000000000000000000000000"
          : PAIR;
      case "token0":
        return "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2";
      case "getReserves":
        return [1_000n * 10n ** 18n, 3_000_000n * 10n ** 6n, 0];
      case "getAmountOut":
        return 2_000_000n;
      case "allowance":
        return state.allowance;
      default:
        return 0n;
    }
  }),
  waitForTransactionReceipt: vi.fn(async () => ({
    status: state.receiptStatus
  }))
};

const price = { value: null as number | null };
vi.mock("@/components/terminal/pricing", () => ({
  getNativePriceUsd: vi.fn(async () => price.value)
}));

const switchChainMock = vi.fn(async () => undefined);
let mockWalletChainId: number | undefined = 1;

vi.mock("wagmi", () => ({
  useAccount: () => ({
    address: "0x18aE8E344728339b70258d13B73D28B95061cEcA" as Hex,
    chainId: mockWalletChainId
  }),
  usePublicClient: () => client,
  useSendTransaction: () => ({
    sendTransactionAsync: (a: Sent) => state.send(a)
  }),
  useSwitchChain: () => ({
    switchChainAsync: switchChainMock
  })
}));

import MoveScreen from "./MoveScreen";

function Seed({
  action,
  children
}: {
  action: "send" | "swap" | "receive" | null;
  children: ReactNode;
}) {
  const { setMoveAction } = useV2();
  useEffect(() => {
    setMoveAction(action);
  }, [action, setMoveAction]);
  return <>{children}</>;
}

function renderMove(
  action: "send" | "swap" | "receive" | null,
  isConnected = true
) {
  const onConnect = vi.fn();
  render(
    <V2Provider>
      <Seed action={action}>
        <MoveScreen
          theme={FINANCE_THEME}
          isConnected={isConnected}
          onConnect={onConnect}
        />
      </Seed>
    </V2Provider>
  );
  return { onConnect };
}

function change(id: string, value: string) {
  fireEvent.change(screen.getByTestId(id), { target: { value } });
}

async function openSwapConfirm(asset: string, tokenOut: string) {
  change("v2-move-asset", asset);
  change("v2-move-token-out", tokenOut);
  change("v2-move-amount", "1");
  await waitFor(() => {
    expect(screen.getByTestId("v2-move-quote").textContent).toMatch(/^≈/);
  });
  fireEvent.click(screen.getByTestId("v2-move-review"));
  return screen.getByTestId("v2-move-confirm-cta") as HTMLButtonElement;
}

function sent(): Sent[] {
  return state.send.mock.calls.map((c) => c[0]);
}

describe("MoveScreen Confirm", () => {
  afterEach(() => {
    cleanup();
    state.allowance = 0n;
    state.receiptStatus = "success";
    state.noPair = false;
    state.send = vi.fn(async () => "0xswap" as Hex);
    client.estimateGas.mockImplementation(async () => 21000n);
    price.value = null;
  });

  it("disconnected shows Connect and calls onConnect", () => {
    const { onConnect } = renderMove(null, false);
    fireEvent.click(screen.getByTestId("v2-move-connect"));
    expect(onConnect).toHaveBeenCalled();
  });

  it("hub cards select Send, Swap, and Receive", () => {
    renderMove(null);
    expect(screen.getByTestId("v2-move-hub")).not.toBeNull();
    fireEvent.click(screen.getByTestId("v2-move-card-receive"));
    expect(screen.getByTestId("v2-move-receive")).not.toBeNull();
    fireEvent.click(screen.getByText("← Move"));
    fireEvent.click(screen.getByTestId("v2-move-card-swap"));
    expect(screen.getByTestId("v2-move-swap")).not.toBeNull();
    fireEvent.click(screen.getByText("← Move"));
    fireEvent.click(screen.getByTestId("v2-move-card-send"));
    expect(screen.getByTestId("v2-move-send")).not.toBeNull();
  });

  it("native Send shows a live fee, submits through the wallet, and links the tx", async () => {
    renderMove("send");
    expect(
      (screen.getByTestId("v2-move-review") as HTMLButtonElement)
    ).not.toBeNull();
    change("v2-move-amount", "0.5");
    change("v2-move-recipient", "0x2222222222222222222222222222222222222222");
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-fee").textContent).toMatch(/Fee ≈/);
    });
    fireEvent.click(screen.getByTestId("v2-move-review"));
    fireEvent.click(screen.getByTestId("v2-move-confirm-cta"));
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-tx-success").textContent).toMatch(
        /Confirmed/
      );
    });
    expect(sent()).toHaveLength(1);
    expect(sent()[0].to.toLowerCase()).toBe(
      "0x2222222222222222222222222222222222222222"
    );
    expect(sent()[0].value).toBe(500_000_000_000_000_000n);
    const link = screen.getByTestId("v2-move-tx-success").querySelector("a");
    expect(link?.getAttribute("href")).toBe("https://etherscan.io/tx/0xswap");
  });

  it("ERC-20 Send encodes transfer and unknown token shows fee unavailable", async () => {
    renderMove("send");
    change("v2-move-asset", "USDC");
    change("v2-move-amount", "2");
    change("v2-move-recipient", "0x2222222222222222222222222222222222222222");
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-fee").textContent).toMatch(/Fee ≈/);
    });
    fireEvent.click(screen.getByTestId("v2-move-review"));
    fireEvent.click(screen.getByTestId("v2-move-confirm-cta"));
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-tx-success")).not.toBeNull();
    });
    expect(sent()[0].to.toLowerCase()).toBe(USDC);

    fireEvent.click(screen.getByText("← Move"));
    fireEvent.click(screen.getByTestId("v2-move-card-send"));
    change("v2-move-asset", "NOPE");
    change("v2-move-amount", "1");
    change("v2-move-recipient", "0x2222222222222222222222222222222222222222");
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-fee").textContent).toBe(
        "Fee estimate unavailable."
      );
    });
  });

  it("invalid checksum recipient shows the warning and bad recipient disables Confirm Send", async () => {
    renderMove("send");
    change("v2-move-amount", "1");
    change("v2-move-recipient", "not-an-address");
    expect(screen.getByTestId("v2-checksum-warn")).not.toBeNull();
    fireEvent.click(screen.getByTestId("v2-move-review"));
    expect(
      (screen.getByTestId("v2-move-confirm-cta") as HTMLButtonElement).disabled
    ).toBe(true);
  });

  it("fee estimate failure shows Fee estimate unavailable", async () => {
    client.estimateGas.mockImplementation(async () => {
      throw new Error("rpc down");
    });
    renderMove("send");
    change("v2-move-amount", "1");
    change("v2-move-recipient", "0x2222222222222222222222222222222222222222");
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-fee").textContent).toBe(
        "Fee estimate unavailable."
      );
    });
  });

  it("Send rejection stays on Confirm, shows the error, and claims no success", async () => {
    state.send = vi.fn(async () => {
      throw new Error("User rejected the request.");
    });
    renderMove("send");
    change("v2-move-amount", "1");
    change("v2-move-recipient", "0x2222222222222222222222222222222222222222");
    fireEvent.click(screen.getByTestId("v2-move-review"));
    fireEvent.click(screen.getByTestId("v2-move-confirm-cta"));
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-tx-error").textContent).toBe(
        "Transaction rejected."
      );
    });
    expect(screen.getByTestId("v2-move-confirm")).not.toBeNull();
    expect(screen.queryByTestId("v2-move-tx-success")).toBeNull();
  });

  it("Send failure with a short non-Error string shows that short text", async () => {
    state.send = vi.fn(async () => {
      throw "boom";
    });
    renderMove("send");
    change("v2-move-amount", "1");
    change("v2-move-recipient", "0x2222222222222222222222222222222222222222");
    fireEvent.click(screen.getByTestId("v2-move-review"));
    fireEvent.click(screen.getByTestId("v2-move-confirm-cta"));
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-tx-error").textContent).toBe("boom");
    });
  });

  it("Swap with no route shows Quote unavailable and disables Confirm Swap", async () => {
    state.noPair = true;
    renderMove("swap");
    change("v2-move-amount", "1");
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-quote").textContent).toBe(
        "Quote unavailable."
      );
    });
    fireEvent.click(screen.getByTestId("v2-move-review"));
    expect(screen.getByTestId("v2-move-min-out").textContent).toMatch(
      /unavailable/
    );
    expect(
      (screen.getByTestId("v2-move-confirm-cta") as HTMLButtonElement).disabled
    ).toBe(true);
  });

  it("native-in Swap submits swapExactETHForTokens with value and no approve", async () => {
    renderMove("swap");
    change("v2-move-slippage", "1");
    const cta = await openSwapConfirm("ETH", "USDC");
    expect(screen.getByTestId("v2-move-min-out").textContent).toMatch(/Min out: /);
    fireEvent.click(cta);
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-tx-success")).not.toBeNull();
    });
    expect(sent()).toHaveLength(1);
    expect(sent()[0].to.toLowerCase()).toBe(ROUTER);
    expect(sent()[0].value).toBe(10n ** 18n);
    expect(
      client.readContract.mock.calls.some(
        (c) => (c[0] as { functionName: string }).functionName === "allowance"
      )
    ).toBe(false);
  });

  it("token-in Swap approves the router when allowance is short, then swaps", async () => {
    renderMove("swap");
    const cta = await openSwapConfirm("USDC", "DAI");
    fireEvent.click(cta);
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-tx-success")).not.toBeNull();
    });
    const calls = sent();
    expect(calls).toHaveLength(2);
    expect(calls[0].to.toLowerCase()).toBe(USDC);
    const approve = decodeFunctionData({
      abi: APPROVE_ABI,
      data: calls[0].data as Hex
    });
    expect((approve.args[0] as string).toLowerCase()).toBe(ROUTER);
    expect(approve.args[1]).toBe(1_000_000n);
    expect(client.waitForTransactionReceipt).toHaveBeenCalled();
    expect(calls[1].to.toLowerCase()).toBe(ROUTER);
  });

  it("token-in Swap to native ETH uses swapExactTokensForETH after approve", async () => {
    renderMove("swap");
    const cta = await openSwapConfirm("USDC", "ETH");
    fireEvent.click(cta);
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-tx-success")).not.toBeNull();
    });
    expect(sent()).toHaveLength(2);
    expect(sent()[1].to.toLowerCase()).toBe(ROUTER);
  });

  it("token-in Swap skips approve when allowance already covers the amount", async () => {
    state.allowance = 10n ** 12n;
    renderMove("swap");
    const cta = await openSwapConfirm("USDC", "DAI");
    fireEvent.click(cta);
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-tx-success")).not.toBeNull();
    });
    expect(sent()).toHaveLength(1);
    expect(sent()[0].to.toLowerCase()).toBe(ROUTER);
  });

  it("token-in Swap shows Confirming and disables repeat taps while approving", async () => {
    let release!: (h: Hex) => void;
    state.send = vi.fn(
      () =>
        new Promise<Hex>((r) => {
          release = r;
        })
    );
    renderMove("swap");
    const cta = await openSwapConfirm("USDC", "DAI");
    fireEvent.click(cta);
    await waitFor(() => {
      expect(cta.textContent).toBe("Confirming…");
    });
    expect(cta.disabled).toBe(true);
    fireEvent.click(cta);
    expect(state.send).toHaveBeenCalledTimes(1);
    release("0xapprove");
    await waitFor(() => {
      expect(state.send).toHaveBeenCalledTimes(2);
    });
  });

  it("approval rejection stays on Confirm, shows rejected, and never swaps", async () => {
    state.send = vi.fn(async () => {
      throw new Error("User rejected the request.");
    });
    renderMove("swap");
    const cta = await openSwapConfirm("USDC", "DAI");
    fireEvent.click(cta);
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-tx-error").textContent).toBe(
        "Transaction rejected."
      );
    });
    expect(state.send).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("v2-move-confirm")).not.toBeNull();
    expect(screen.queryByTestId("v2-move-tx-success")).toBeNull();
  });

  it("reverted approval stays on Confirm with the error and never swaps", async () => {
    state.receiptStatus = "reverted";
    renderMove("swap");
    const cta = await openSwapConfirm("USDC", "DAI");
    fireEvent.click(cta);
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-tx-error").textContent).toBe(
        "Approval transaction reverted."
      );
    });
    expect(state.send).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("v2-move-tx-success")).toBeNull();
  });

  it("swap failure after approve stays on Confirm and shows the error", async () => {
    let n = 0;
    state.send = vi.fn(async () => {
      n += 1;
      if (n === 2) throw new Error("execution reverted");
      return "0xapprove" as Hex;
    });
    renderMove("swap");
    const cta = await openSwapConfirm("USDC", "DAI");
    fireEvent.click(cta);
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-tx-error").textContent).toBe(
        "Transaction reverted."
      );
    });
    expect(screen.queryByTestId("v2-move-tx-success")).toBeNull();
  });

  it("chain select updates the chain", () => {
    renderMove("swap");
    change("v2-move-chain", "42161");
    expect(
      (screen.getByTestId("v2-move-chain") as HTMLSelectElement).value
    ).toBe("42161");
  });

  it("provider failure dump shows a short wrapped error without RPC URL or request body", async () => {
    const dump = [
      "An unknown RPC error occurred.",
      "",
      "URL: https://eth-mainnet.example-rpc.io/v2/abc123",
      "Request body: " +
        JSON.stringify({
          method: "eth_sendTransaction",
          params: [
            {
              from: "0x18aE8E344728339b70258d13B73D28B95061cEcA",
              to: "0x2222222222222222222222222222222222222222",
              value: "0xde0b6b3a7640000"
            }
          ]
        })
    ].join("\n");
    state.send = vi.fn(async () => {
      throw Object.assign(new Error(dump), {
        shortMessage: "An unknown RPC error occurred."
      });
    });
    renderMove("send");
    change("v2-move-amount", "1");
    change("v2-move-recipient", "0x2222222222222222222222222222222222222222");
    fireEvent.click(screen.getByTestId("v2-move-review"));
    fireEvent.click(screen.getByTestId("v2-move-confirm-cta"));
    const err = await screen.findByTestId("v2-move-tx-error");
    expect(err.textContent).toBe("An unknown RPC error occurred.");
    expect(err.textContent).not.toMatch(/https?:\/\//);
    expect(err.textContent).not.toMatch(/eth_sendTransaction|Request body/);
    expect(err.className).toMatch(/break-words/);
    expect(err.className).toMatch(/overflow-wrap:anywhere/);
    const panel = screen.getByTestId("v2-move-confirm");
    expect(panel.className).toMatch(/\bw-full\b/);
    expect(panel.className).toMatch(/max-w-full/);
    expect(screen.queryByTestId("v2-move-tx-success")).toBeNull();
  });

  it("long single-line provider message without shortMessage falls back to Transaction failed", async () => {
    state.send = vi.fn(async () => {
      throw new Error(
        "HTTP request failed at https://rpc.example/" + "x".repeat(200)
      );
    });
    renderMove("send");
    change("v2-move-amount", "1");
    change("v2-move-recipient", "0x2222222222222222222222222222222222222222");
    fireEvent.click(screen.getByTestId("v2-move-review"));
    fireEvent.click(screen.getByTestId("v2-move-confirm-cta"));
    const err = await screen.findByTestId("v2-move-tx-error");
    expect(err.textContent).toBe("Transaction failed.");
  });

  it("native Send fee shows USD when the native asset is priced", async () => {
    price.value = 3000;
    renderMove("send");
    change("v2-move-amount", "0.5");
    change("v2-move-recipient", "0x2222222222222222222222222222222222222222");
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-fee").textContent).toMatch(
        /Fee ≈ 0\.000021 ETH \(≈ \$0\.06\)/
      );
    });
  });

  it("native Send fee omits USD when the native asset is not priced", async () => {
    renderMove("send");
    change("v2-move-amount", "0.5");
    change("v2-move-recipient", "0x2222222222222222222222222222222222222222");
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-fee").textContent).toBe(
        "Fee ≈ 0.000021 ETH"
      );
    });
  });

  it("Swap fee shows USD when the native asset is priced", async () => {
    price.value = 3000;
    renderMove("swap");
    change("v2-move-amount", "1");
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-fee").textContent).toMatch(
        /Fee ≈ 0\.00025 ETH \(≈ \$0\.75\)/
      );
    });
  });

  it("reverted Send receipt shows Transaction reverted and does not claim Confirmed", async () => {
    state.receiptStatus = "reverted";
    renderMove("send");
    change("v2-move-amount", "0.5");
    change("v2-move-recipient", "0x2222222222222222222222222222222222222222");
    fireEvent.click(screen.getByTestId("v2-move-review"));
    fireEvent.click(screen.getByTestId("v2-move-confirm-cta"));
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-tx-error").textContent).toBe(
        "Transaction reverted."
      );
    });
    expect(screen.queryByTestId("v2-move-tx-success")).toBeNull();
  });

  it("calls switchChainAsync when wallet chain differs from selected chain", async () => {
    switchChainMock.mockClear();
    mockWalletChainId = 1;
    renderMove("send");
    change("v2-move-chain", "42161");
    change("v2-move-amount", "0.1");
    change("v2-move-recipient", "0x2222222222222222222222222222222222222222");
    fireEvent.click(screen.getByTestId("v2-move-review"));
    fireEvent.click(screen.getByTestId("v2-move-confirm-cta"));
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-tx-success")).not.toBeNull();
    });
    expect(switchChainMock).toHaveBeenCalledWith({ chainId: 42161 });
    mockWalletChainId = 1;
  });

  it("closes Confirm card when form inputs are edited after Review", async () => {
    renderMove("send");
    change("v2-move-amount", "0.5");
    change("v2-move-recipient", "0x2222222222222222222222222222222222222222");
    fireEvent.click(screen.getByTestId("v2-move-review"));
    expect(screen.getByTestId("v2-move-confirm")).not.toBeNull();
    change("v2-move-amount", "1.0");
    expect(screen.queryByTestId("v2-move-confirm")).toBeNull();
  });

  it("rejects out-of-range slippage and disables Confirm Swap", async () => {
    renderMove("swap");
    change("v2-move-amount", "1");
    change("v2-move-slippage", "100");
    expect(screen.getByTestId("v2-move-slippage-error").textContent).toMatch(
      /0% and 50%/
    );
    fireEvent.click(screen.getByTestId("v2-move-review"));
    expect(
      (screen.getByTestId("v2-move-confirm-cta") as HTMLButtonElement).disabled
    ).toBe(true);
  });

  it("switching to Polygon updates default native asset to POL and refuses ETH as native", async () => {
    mockWalletChainId = 137;
    renderMove("send");
    change("v2-move-chain", "137");
    expect((screen.getByTestId("v2-move-asset") as HTMLInputElement).value).toBe(
      "POL"
    );
    change("v2-move-asset", "ETH");
    change("v2-move-amount", "1");
    change("v2-move-recipient", "0x2222222222222222222222222222222222222222");
    fireEvent.click(screen.getByTestId("v2-move-review"));
    fireEvent.click(screen.getByTestId("v2-move-confirm-cta"));
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-tx-error").textContent).toBe(
        "Token not recognized for send."
      );
    });
    expect(sent()).toHaveLength(0);
    mockWalletChainId = 1;
  });

  it("keeps Submitted + tx link when waitForTransactionReceipt throws a transient RPC error", async () => {
    client.waitForTransactionReceipt.mockRejectedValueOnce(
      new Error("RPC timeout")
    );
    renderMove("send");
    change("v2-move-amount", "0.25");
    change("v2-move-recipient", "0x2222222222222222222222222222222222222222");
    fireEvent.click(screen.getByTestId("v2-move-review"));
    fireEvent.click(screen.getByTestId("v2-move-confirm-cta"));
    await waitFor(() => {
      expect(screen.getByTestId("v2-move-tx-success").textContent).toMatch(
        /Submitted/
      );
    });
    expect(screen.getByTestId("v2-move-tx-success").textContent).not.toMatch(
      /Confirmed/
    );
    const link = screen.getByTestId("v2-move-tx-success").querySelector("a");
    expect(link?.getAttribute("href")).toBe("https://etherscan.io/tx/0xswap");
    expect(screen.queryByTestId("v2-move-tx-error")).toBeNull();
  });
});
