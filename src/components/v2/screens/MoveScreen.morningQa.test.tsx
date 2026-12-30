/** @vitest-environment jsdom */
/**
 * @file MoveScreen.morningQa.test.tsx
 * @description 21 Dec morning QA: amount reset, fee loading, insufficient balance, Receive QR
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEffect, useLayoutEffect, type ReactNode } from "react";
import { FINANCE_THEME } from "../theme";
import { V2Provider, useV2 } from "../V2Context";

const WALLET = "0x18ae8e344728339b70258d13b73d28b95061ceca";
const WALLET_B = "0x2222222222222222222222222222222222222222";

const account = vi.hoisted(() => ({
  address: "0x18ae8e344728339b70258d13b73d28b95061ceca" as string | undefined
}));

const qrMock = vi.hoisted(() => ({
  // When set, QR generation waits until the test resolves it.
  hold: false,
  pending: [] as Array<{ text: string; resolve: (v: string) => void }>
}));

const state = {
  balance: 0n as bigint,
  estimateGas: vi.fn(async () => 21000n),
  getGasPrice: vi.fn(async () => 1_000_000_000n),
  failGas: false
};

const client = {
  estimateGas: vi.fn(async () => {
    if (state.failGas) throw new Error("insufficient funds");
    return state.estimateGas();
  }),
  getGasPrice: vi.fn(async () => state.getGasPrice()),
  getBalance: vi.fn(async () => state.balance),
  readContract: vi.fn(async () => 0n),
  waitForTransactionReceipt: vi.fn(async () => ({ status: "success" }))
};

vi.mock("@/components/terminal/pricing", () => ({
  getNativePriceUsd: vi.fn(async () => 2000)
}));

const qrToDataURL = vi.fn(async (text: string) => {
  if (qrMock.hold) {
    return new Promise<string>((resolve) => {
      qrMock.pending.push({ text, resolve });
    });
  }
  return "data:image/png;base64,QR-" + text.slice(0, 8);
});

vi.mock("qrcode", () => ({
  default: { toDataURL: qrToDataURL },
  toDataURL: qrToDataURL
}));

vi.mock("wagmi", () => ({
  useAccount: () => ({
    address: account.address,
    chainId: 1
  }),
  usePublicClient: () => client,
  useSendTransaction: () => ({
    sendTransactionAsync: vi.fn(async () => "0xhash")
  }),
  useSwitchChain: () => ({
    switchChainAsync: vi.fn(async () => undefined)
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

function HubController({
  children
}: {
  children: (api: {
    setAction: (a: "send" | "swap" | "receive" | null) => void;
  }) => ReactNode;
}) {
  const { setMoveAction } = useV2();
  return <>{children({ setAction: setMoveAction })}</>;
}

function moveTree(action: "send" | "swap" | "receive" | null) {
  return (
    <V2Provider>
      <Seed action={action}>
        <MoveScreen
          theme={FINANCE_THEME}
          isConnected
          onConnect={vi.fn()}
        />
      </Seed>
    </V2Provider>
  );
}

function renderMove(action: "send" | "swap" | "receive" | null) {
  return render(moveTree(action));
}

// Records the committed Receive DOM in useLayoutEffect, which runs after the
// commit and before passive effects (useEffect). That is the first paint a
// user sees after the connected address changes.
type ReceiveCommit = { address: string; qrSrc: string | null; qrAlt: string | null };
const receiveCommits: ReceiveCommit[] = [];

function ReceiveCommitProbe() {
  useLayoutEffect(() => {
    const addr = document.querySelector('[data-testid="v2-receive-address"]');
    if (!addr) return;
    const img = document.querySelector(
      '[data-testid="v2-receive-qr"]'
    ) as HTMLImageElement | null;
    receiveCommits.push({
      address: addr.textContent || "",
      qrSrc: img ? img.getAttribute("src") : null,
      qrAlt: img ? img.getAttribute("alt") : null
    });
  });
  return null;
}

function moveTreeWithProbe(action: "send" | "swap" | "receive" | null) {
  return (
    <V2Provider>
      <Seed action={action}>
        <MoveScreen theme={FINANCE_THEME} isConnected onConnect={vi.fn()} />
        <ReceiveCommitProbe />
      </Seed>
    </V2Provider>
  );
}

function change(id: string, value: string) {
  fireEvent.change(screen.getByTestId(id), { target: { value } });
}

describe("MoveScreen 21 Dec morning QA", () => {
  afterEach(() => {
    cleanup();
    state.balance = 0n;
    state.failGas = false;
    account.address = WALLET;
    qrMock.hold = false;
    qrMock.pending = [];
    state.estimateGas = vi.fn(async () => 21000n);
    client.getBalance = vi.fn(async () => state.balance);
    client.readContract = vi.fn(async () => 0n);
    client.estimateGas = vi.fn(async () => {
      if (state.failGas) throw new Error("insufficient funds");
      return state.estimateGas();
    });
    vi.clearAllMocks();
  });

  it("clears Amount when opening Swap from the hub after Send", async () => {
    let setAction: (a: "send" | "swap" | "receive" | null) => void = () => {};
    render(
      <V2Provider>
        <HubController>
          {(api) => {
            setAction = api.setAction;
            return (
              <MoveScreen
                theme={FINANCE_THEME}
                isConnected
                onConnect={vi.fn()}
              />
            );
          }}
        </HubController>
      </V2Provider>
    );

    await act(async () => {
      setAction("send");
    });
    await waitFor(() => screen.getByTestId("v2-move-send"));
    change("v2-move-amount", "0.001");
    expect((screen.getByTestId("v2-move-amount") as HTMLInputElement).value).toBe(
      "0.001"
    );

    await act(async () => {
      setAction(null);
    });
    await waitFor(() => screen.getByTestId("v2-move-hub"));

    await act(async () => {
      setAction("swap");
    });
    await waitFor(() => screen.getByTestId("v2-move-swap"));
    await waitFor(() =>
      expect(
        (screen.getByTestId("v2-move-amount") as HTMLInputElement).value
      ).toBe("")
    );
  });

  it("clears Amount when opening Send from the hub after Swap", async () => {
    let setAction: (a: "send" | "swap" | "receive" | null) => void = () => {};
    render(
      <V2Provider>
        <HubController>
          {(api) => {
            setAction = api.setAction;
            return (
              <MoveScreen
                theme={FINANCE_THEME}
                isConnected
                onConnect={vi.fn()}
              />
            );
          }}
        </HubController>
      </V2Provider>
    );

    await act(async () => {
      setAction("swap");
    });
    await waitFor(() => screen.getByTestId("v2-move-swap"));
    change("v2-move-amount", "1.25");
    await act(async () => {
      setAction(null);
    });
    await waitFor(() => screen.getByTestId("v2-move-hub"));
    await act(async () => {
      setAction("send");
    });
    await waitFor(() => screen.getByTestId("v2-move-send"));
    await waitFor(() =>
      expect(
        (screen.getByTestId("v2-move-amount") as HTMLInputElement).value
      ).toBe("")
    );
  });

  it("keeps amount when reopening the same Send action from the hub", async () => {
    let setAction: (a: "send" | "swap" | "receive" | null) => void = () => {};
    render(
      <V2Provider>
        <HubController>
          {(api) => {
            setAction = api.setAction;
            return (
              <MoveScreen
                theme={FINANCE_THEME}
                isConnected
                onConnect={vi.fn()}
              />
            );
          }}
        </HubController>
      </V2Provider>
    );
    await act(async () => {
      setAction("send");
    });
    await waitFor(() => screen.getByTestId("v2-move-send"));
    change("v2-move-amount", "0.42");
    await act(async () => {
      setAction(null);
    });
    await waitFor(() => screen.getByTestId("v2-move-hub"));
    await act(async () => {
      setAction("send");
    });
    await waitFor(() => screen.getByTestId("v2-move-send"));
    expect((screen.getByTestId("v2-move-amount") as HTMLInputElement).value).toBe(
      "0.42"
    );
  });

  it("shows Estimating fee… while loading, then fee or unavailable", async () => {
    state.balance = 10n ** 18n;
    let resolveGas: (v: bigint) => void = () => {};
    state.estimateGas = vi.fn(
      () =>
        new Promise<bigint>((resolve) => {
          resolveGas = resolve;
        })
    );

    renderMove("send");
    change("v2-move-amount", "0.001");
    change(
      "v2-move-recipient",
      "0x1111111111111111111111111111111111111111"
    );

    await waitFor(() =>
      expect(screen.getByTestId("v2-move-fee").textContent).toBe(
        "Estimating fee…"
      )
    );

    resolveGas(21000n);
    await waitFor(() =>
      expect(screen.getByTestId("v2-move-fee").textContent).toMatch(/^Fee ≈/)
    );
  });

  it("shows Fee estimate unavailable. only after failure", async () => {
    state.balance = 0n;
    state.failGas = true;
    renderMove("send");
    change("v2-move-amount", "0.001");
    change(
      "v2-move-recipient",
      "0x1111111111111111111111111111111111111111"
    );
    await waitFor(() =>
      expect(screen.getByTestId("v2-move-fee").textContent).toBe(
        "Fee estimate unavailable."
      )
    );
  });

  it("does not show a fee line before recipient is ready", async () => {
    renderMove("send");
    change("v2-move-amount", "0.001");
    expect(screen.queryByTestId("v2-move-fee")).toBeNull();
  });

  it("warns Insufficient balance and disables Confirm when empty", async () => {
    state.balance = 0n;
    state.failGas = true;
    renderMove("send");
    change("v2-move-amount", "0.001");
    change(
      "v2-move-recipient",
      "0x1111111111111111111111111111111111111111"
    );

    await waitFor(() =>
      expect(screen.getByTestId("v2-move-insufficient").textContent).toMatch(
        /Insufficient balance/
      )
    );

    fireEvent.click(screen.getByTestId("v2-move-review"));
    await waitFor(() => screen.getByTestId("v2-move-confirm"));
    expect(
      (screen.getByTestId("v2-move-confirm-cta") as HTMLButtonElement).disabled
    ).toBe(true);
    expect(
      screen.getByTestId("v2-move-confirm-insufficient").textContent
    ).toMatch(/Insufficient balance/);
  });

  it("does not warn or disable when balance is unknown", async () => {
    client.getBalance = vi.fn(async () => {
      throw new Error("rpc down");
    });
    renderMove("send");
    change("v2-move-amount", "0.001");
    change(
      "v2-move-recipient",
      "0x1111111111111111111111111111111111111111"
    );
    await waitFor(() => screen.getByTestId("v2-move-amount"));
    expect(screen.queryByTestId("v2-move-insufficient")).toBeNull();
    fireEvent.click(screen.getByTestId("v2-move-review"));
    await waitFor(() => screen.getByTestId("v2-move-confirm"));
    expect(screen.queryByTestId("v2-move-confirm-insufficient")).toBeNull();
  });

  it("does not warn when trader balance covers the send", async () => {
    state.balance = 10n ** 18n;
    state.failGas = false;
    client.getBalance = vi.fn(async () => state.balance);
    renderMove("send");
    change("v2-move-amount", "0.001");
    change(
      "v2-move-recipient",
      "0x1111111111111111111111111111111111111111"
    );
    await waitFor(() =>
      expect(screen.getByTestId("v2-move-fee").textContent).toMatch(/^Fee ≈/)
    );
    expect(screen.queryByTestId("v2-move-insufficient")).toBeNull();
    fireEvent.click(screen.getByTestId("v2-move-review"));
    await waitFor(() => screen.getByTestId("v2-move-confirm"));
    expect(
      (screen.getByTestId("v2-move-confirm-cta") as HTMLButtonElement).disabled
    ).toBe(false);
  });

  it("reads ERC-20 balance and warns when token amount exceeds it", async () => {
    state.balance = 10n ** 18n;
    state.failGas = false;
    client.getBalance = vi.fn(async () => state.balance);
    client.readContract = vi.fn(async () => 0n);
    renderMove("send");
    change("v2-move-asset", "USDC");
    change("v2-move-amount", "1");
    change(
      "v2-move-recipient",
      "0x1111111111111111111111111111111111111111"
    );
    await waitFor(() =>
      expect(screen.getByTestId("v2-move-insufficient").textContent).toMatch(
        /Insufficient balance/
      )
    );
  });

  it("shows checksum warning for bad mixed-case recipient", async () => {
    renderMove("send");
    change(
      "v2-move-recipient",
      "0xAbCdEf1111111111111111111111111111111111"
    );
    await waitFor(() => screen.getByTestId("v2-checksum-warn"));
  });

  it("renders Receive QR for the connected address and keeps address on one line", async () => {
    renderMove("receive");
    await waitFor(() => screen.getByTestId("v2-receive-qr"));
    const qr = screen.getByTestId("v2-receive-qr") as HTMLImageElement;
    expect(qr.alt).toMatch(/QR code for deposit address/i);
    expect(qr.alt).toMatch(/0x18ae/i);
    const addr = screen.getByTestId("v2-receive-address");
    expect(addr.className).toMatch(/whitespace-nowrap/);
    expect(addr.className).toMatch(/text-\[11px\]/);
    expect(addr.textContent?.toLowerCase()).toBe(WALLET);
  });

  it("unknown token marks fee unavailable after estimate attempt", async () => {
    state.balance = 10n ** 18n;
    state.failGas = false;
    client.getBalance = vi.fn(async () => state.balance);
    renderMove("send");
    change("v2-move-asset", "NOTATOKEN");
    change("v2-move-amount", "1");
    change(
      "v2-move-recipient",
      "0x1111111111111111111111111111111111111111"
    );
    await waitFor(() =>
      expect(screen.getByTestId("v2-move-fee").textContent).toBe(
        "Fee estimate unavailable."
      )
    );
  });

  it("ERC-20 with zero native gas balance still warns on token shortfall first", async () => {
    state.balance = 0n;
    state.failGas = false;
    client.getBalance = vi.fn(async () => 0n);
    client.readContract = vi.fn(async () => 5n * 10n ** 6n); // 5 USDC
    renderMove("send");
    change("v2-move-asset", "USDC");
    change("v2-move-amount", "10");
    change(
      "v2-move-recipient",
      "0x1111111111111111111111111111111111111111"
    );
    await waitFor(() =>
      expect(screen.getByTestId("v2-move-insufficient").textContent).toMatch(
        /Insufficient balance/
      )
    );
  });


  it("ERC-20 gas shortfall disables when fee known and native balance is low", async () => {
    // Token balance covers amount; native cannot cover gas.
    client.getBalance = vi.fn(async () => 1n); // almost zero native
    client.readContract = vi.fn(async () => 100n * 10n ** 6n); // 100 USDC
    state.failGas = false;
    state.estimateGas = vi.fn(async () => 21000n);
    renderMove("send");
    change("v2-move-asset", "USDC");
    change("v2-move-amount", "1");
    change(
      "v2-move-recipient",
      "0x1111111111111111111111111111111111111111"
    );
    await waitFor(() =>
      expect(screen.getByTestId("v2-move-insufficient").textContent).toMatch(
        /Insufficient balance for gas.*ETH/
      )
    );
    fireEvent.click(screen.getByTestId("v2-move-review"));
    await waitFor(() => screen.getByTestId("v2-move-confirm"));
    expect(
      (screen.getByTestId("v2-move-confirm-cta") as HTMLButtonElement).disabled
    ).toBe(true);
  });


  it("Swap confirm with empty Amount does not claim a fee is being estimated", async () => {
    renderMove("swap");
    await waitFor(() => screen.getByTestId("v2-move-swap"));
    expect((screen.getByTestId("v2-move-amount") as HTMLInputElement).value).toBe(
      ""
    );
    expect(screen.queryByTestId("v2-move-fee")).toBeNull();
    fireEvent.click(screen.getByTestId("v2-move-review"));
    const confirm = await waitFor(() => screen.getByTestId("v2-move-confirm"));
    expect(confirm.textContent).not.toContain("Estimating fee");
    expect(confirm.textContent).toContain("Slippage 0.5%");
  });

  it("Swap confirm still shows the fee label once the estimate finishes", async () => {
    renderMove("swap");
    await waitFor(() => screen.getByTestId("v2-move-swap"));
    change("v2-move-amount", "0.001");
    await waitFor(() =>
      expect(screen.getByTestId("v2-move-fee").textContent).not.toBe(
        "Estimating fee…"
      )
    );
    const formFee = screen.getByTestId("v2-move-fee").textContent || "";
    fireEvent.click(screen.getByTestId("v2-move-review"));
    const confirm = await waitFor(() => screen.getByTestId("v2-move-confirm"));
    expect(confirm.textContent).toContain(formFee + " · Slippage 0.5%");
  });

  for (const bad of ["1e-3", "+1", " 1"]) {
    it(
      "Send amount " +
        JSON.stringify(bad) +
        " ends on Fee estimate unavailable. instead of Estimating fee…",
      async () => {
        state.balance = 10n ** 18n;
        const rejections: unknown[] = [];
        const onRejection = (reason: unknown) => rejections.push(reason);
        process.on("unhandledRejection", onRejection);
        try {
          renderMove("send");
          change("v2-move-amount", bad);
          change(
            "v2-move-recipient",
            "0x1111111111111111111111111111111111111111"
          );
          await waitFor(() =>
            expect(screen.getByTestId("v2-move-fee").textContent).toBe(
              "Fee estimate unavailable."
            )
          );
          fireEvent.click(screen.getByTestId("v2-move-review"));
          const confirm = await waitFor(() =>
            screen.getByTestId("v2-move-confirm")
          );
          expect(confirm.textContent).toContain("Fee estimate unavailable.");
          expect(confirm.textContent).not.toContain("Estimating fee");
          await new Promise((r) => setTimeout(r, 20));
          expect(rejections).toEqual([]);
        } finally {
          process.off("unhandledRejection", onRejection);
        }
      }
    );
  }

  it("ERC-20 Send amount 1e-3 ends on Fee estimate unavailable.", async () => {
    state.balance = 10n ** 18n;
    renderMove("send");
    change("v2-move-asset", "USDC");
    change("v2-move-amount", "1e-3");
    change(
      "v2-move-recipient",
      "0x1111111111111111111111111111111111111111"
    );
    await waitFor(() =>
      expect(screen.getByTestId("v2-move-fee").textContent).toBe(
        "Fee estimate unavailable."
      )
    );
  });

  it("Swap amount 1e-3 does not stay on Estimating fee…", async () => {
    renderMove("swap");
    await waitFor(() => screen.getByTestId("v2-move-swap"));
    change("v2-move-amount", "1e-3");
    await waitFor(() => screen.getByTestId("v2-move-fee"));
    await waitFor(() =>
      expect(screen.getByTestId("v2-move-fee").textContent).not.toBe(
        "Estimating fee…"
      )
    );
    fireEvent.click(screen.getByTestId("v2-move-review"));
    const confirm = await waitFor(() => screen.getByTestId("v2-move-confirm"));
    expect(confirm.textContent).not.toContain("Estimating fee");
  });

  it("clears the previous Receive QR when the connected address changes", async () => {
    const view = renderMove("receive");
    const first = (await waitFor(() =>
      screen.getByTestId("v2-receive-qr")
    )) as HTMLImageElement;
    expect(first.getAttribute("src")).toContain("QR-" + WALLET.slice(0, 8));

    qrMock.hold = true;
    account.address = WALLET_B;
    view.rerender(moveTree("receive"));

    await waitFor(() => expect(qrMock.pending.length).toBe(1));
    expect(
      screen.getByTestId("v2-receive-address").textContent?.toLowerCase()
    ).toBe(WALLET_B);
    // While the new QR is generated, the previous address's QR is not shown.
    expect(screen.queryByTestId("v2-receive-qr")).toBeNull();
    expect(qrMock.pending[0].text.toLowerCase()).toBe(WALLET_B);

    await act(async () => {
      qrMock.pending[0].resolve("data:image/png;base64,QR-B");
    });
    const second = (await waitFor(() =>
      screen.getByTestId("v2-receive-qr")
    )) as HTMLImageElement;
    expect(second.getAttribute("src")).toBe("data:image/png;base64,QR-B");
    expect(second.getAttribute("alt")?.toLowerCase()).toContain(WALLET_B);
  });

  it("clears the Receive QR when the address goes away", async () => {
    const view = renderMove("receive");
    await waitFor(() => screen.getByTestId("v2-receive-qr"));
    account.address = undefined;
    view.rerender(moveTree("receive"));
    await waitFor(() =>
      expect(screen.queryByTestId("v2-receive-qr")).toBeNull()
    );
    expect(screen.getByTestId("v2-receive-address").textContent).toBe("—");
  });


  it("does not show the previous Receive QR on the first commit after the connected address changes", async () => {
    receiveCommits.length = 0;
    const view = render(moveTreeWithProbe("receive"));
    const first = (await waitFor(() =>
      screen.getByTestId("v2-receive-qr")
    )) as HTMLImageElement;
    const firstSrc = first.getAttribute("src");
    expect(firstSrc).toContain("QR-" + WALLET.slice(0, 8));

    qrMock.hold = true;
    const before = receiveCommits.length;
    account.address = WALLET_B;
    view.rerender(moveTreeWithProbe("receive"));
    await waitFor(() => expect(qrMock.pending.length).toBe(1));

    const afterSwitch = receiveCommits
      .slice(before)
      .filter((c) => c.address.toLowerCase() === WALLET_B);
    expect(afterSwitch.length).toBeGreaterThan(0);
    // Every commit that shows the new address, including the first one
    // before passive effects run, must not show the previous address's QR.
    for (const c of afterSwitch) {
      expect(c.qrSrc).not.toBe(firstSrc);
      if (c.qrSrc !== null) {
        expect(c.qrAlt?.toLowerCase()).toContain(WALLET_B);
      }
    }
    expect(afterSwitch[0].qrSrc).toBeNull();

    await act(async () => {
      qrMock.pending[0].resolve("data:image/png;base64,QR-B");
    });
    const second = (await waitFor(() =>
      screen.getByTestId("v2-receive-qr")
    )) as HTMLImageElement;
    expect(second.getAttribute("src")).toBe("data:image/png;base64,QR-B");
    const shown = receiveCommits.filter((c) => c.qrSrc !== null);
    for (const c of shown) {
      // A rendered QR is always tied to the address shown beside it.
      const owner = c.qrSrc === "data:image/png;base64,QR-B" ? WALLET_B : WALLET;
      expect(c.address.toLowerCase()).toBe(owner);
      expect(c.qrAlt?.toLowerCase()).toBe(
        ("QR code for deposit address " + c.address).toLowerCase()
      );
    }
  });

  it("shows no Receive QR on the first commit after the address goes away", async () => {
    receiveCommits.length = 0;
    const view = render(moveTreeWithProbe("receive"));
    await waitFor(() => screen.getByTestId("v2-receive-qr"));
    const before = receiveCommits.length;
    account.address = undefined;
    view.rerender(moveTreeWithProbe("receive"));
    const gone = receiveCommits.slice(before).filter((c) => c.address === "—");
    expect(gone.length).toBeGreaterThan(0);
    for (const c of gone) {
      expect(c.qrSrc).toBeNull();
    }
  });

});
