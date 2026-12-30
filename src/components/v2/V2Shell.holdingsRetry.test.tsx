/** @vitest-environment jsdom */
/**
 * @file V2Shell.holdingsRetry.test.tsx
 * @description 29 Dec morning QA item 1: holdings in error recovers on return to
 * Holdings and by a background retry, without Loading… flash or empty/$0.00.
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { V2HoldingRow } from "./screens/HoldingsScreen";
import type { V2HoldingsFetcher } from "./holdingsGateway";

const loadV2HoldingsMock = vi.fn<V2HoldingsFetcher>(async () => []);

let accountState: {
  address: `0x${string}` | undefined;
  isConnected: boolean;
  chainId: number | undefined;
} = {
  address: "0x1111111111111111111111111111111111111111",
  isConnected: true,
  chainId: 1
};

const wagmiConfigStub = {};

vi.mock("wagmi", () => ({
  useAccount: () => accountState,
  useDisconnect: () => ({ disconnect: vi.fn() }),
  useConfig: () => wagmiConfigStub,
  useSendTransaction: () => ({ sendTransactionAsync: vi.fn() }),
  useSwitchChain: () => ({ switchChainAsync: vi.fn() }),
  usePublicClient: () => undefined
}));

vi.mock("@reown/appkit/react", () => ({
  useAppKit: () => ({ open: vi.fn(async () => undefined), close: vi.fn(async () => undefined) })
}));

vi.mock("./holdingsGateway", () => ({
  loadV2Holdings: (...args: Parameters<V2HoldingsFetcher>) =>
    loadV2HoldingsMock(...args)
}));

vi.mock("./historyGateway", () => ({
  loadV2PnlHistory: vi.fn(async () => ({ status: "ok" as const, rows: [], sourceFillCount: 0, oldestFillTimeMs: null }))
}));

import V2Shell from "./V2Shell";

const WETH: V2HoldingRow = {
  symbol: "WETH",
  chainId: 1,
  chainLabel: "Ethereum",
  qty: "1.5",
  valueUsd: 3000,
  change24h: 1.1,
  pctOfPortfolio: 100
};

type Deferred = {
  promise: Promise<V2HoldingRow[]>;
  resolve: (rows: V2HoldingRow[]) => void;
  reject: (err: Error) => void;
};

function deferred(): Deferred {
  let resolve!: (rows: V2HoldingRow[]) => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<V2HoldingRow[]>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function goTo(id: "holdings" | "pnl" | "move" | "news" | "reports") {
  fireEvent.click(screen.getByTestId(`v2-nav-${id}`));
}

function expectErrorScreen() {
  expect(screen.getByTestId("v2-holdings-error").textContent).toBe(
    "Holdings unavailable."
  );
  expect(screen.getByTestId("v2-holdings-total").textContent).toBe("—");
  expect(screen.getByTestId("v2-holdings-change").textContent).toContain("—");
  expect(screen.queryByTestId("v2-holdings-loading")).toBeNull();
  expect(screen.queryByTestId("v2-holdings-empty")).toBeNull();
  expect(screen.queryByTestId("v2-holdings-list")).toBeNull();
  expect(screen.getByTestId("v2-holdings").textContent).not.toContain("$0.00");
  expect(screen.getByTestId("v2-holdings").textContent).not.toContain(
    "No assets match this filter."
  );
}

function expectRows() {
  const list = screen.getByTestId("v2-holdings-list");
  expect(list.textContent).toContain("WETH");
  expect(screen.getByTestId("v2-holdings-total").textContent).toMatch(/3,000/);
  expect(screen.queryByTestId("v2-holdings-error")).toBeNull();
}

async function renderInError() {
  loadV2HoldingsMock.mockRejectedValueOnce(new Error("rpc down"));
  const view = render(<V2Shell />);
  await flush();
  expect(loadV2HoldingsMock).toHaveBeenCalledTimes(1);
  expectErrorScreen();
  return view;
}

describe("V2Shell holdings error recovery (29 Dec item 1)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    loadV2HoldingsMock.mockReset();
    loadV2HoldingsMock.mockResolvedValue([]);
    accountState = {
      address: "0x1111111111111111111111111111111111111111",
      isConnected: true,
      chainId: 1
    };
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("keeps first-load Loading… with PORTFOLIO — until the first result", async () => {
    const d = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(d.promise);
    render(<V2Shell />);
    expect(screen.getByTestId("v2-holdings-loading")).toBeTruthy();
    expect(screen.getByTestId("v2-holdings-total").textContent).toBe("—");
    d.resolve([WETH]);
    await flush();
    expectRows();
  });

  it("returning to Holdings from another primary tab retries and shows the rows", async () => {
    await renderInError();
    goTo("pnl");
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(1);
    loadV2HoldingsMock.mockResolvedValueOnce([WETH]);
    goTo("holdings");
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    expectRows();
  });

  it("returning from each primary tab (Move, News, Reports) retries", async () => {
    for (const tab of ["move", "news", "reports"] as const) {
      cleanup();
      loadV2HoldingsMock.mockReset();
      await renderInError();
      goTo(tab);
      loadV2HoldingsMock.mockResolvedValueOnce([WETH]);
      goTo("holdings");
      await flush();
      expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
      expectRows();
    }
  });

  it("staying on Holdings shows the rows after the background interval", async () => {
    await renderInError();
    loadV2HoldingsMock.mockResolvedValue([WETH]);
    await advance(4_999);
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(1);
    expectErrorScreen();
    await advance(1);
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    expectRows();
  });

  it("background retry runs while another screen is open", async () => {
    await renderInError();
    goTo("news");
    loadV2HoldingsMock.mockResolvedValue([WETH]);
    await advance(5_000);
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    goTo("holdings");
    await flush();
    // Already recovered: returning does not load again.
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    expectRows();
  });

  it("a failed background retry keeps Holdings unavailable. with — and never $0.00 or the empty line", async () => {
    await renderInError();
    loadV2HoldingsMock.mockRejectedValue(new Error("still down"));
    for (let i = 0; i < 3; i++) {
      await advance(5_000);
      await flush();
      expectErrorScreen();
    }
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(4);
  });

  it("a failed retry on return to Holdings keeps the error, and a retry in flight shows no Loading… flash", async () => {
    await renderInError();
    goTo("pnl");
    const d = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(d.promise);
    goTo("holdings");
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    expectErrorScreen();
    d.reject(new Error("still down"));
    await flush();
    expectErrorScreen();
  });

  it("does not start overlapping loads while a retry is running", async () => {
    await renderInError();
    const d = deferred();
    loadV2HoldingsMock.mockReturnValue(d.promise);
    await advance(5_000);
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    // Interval ticks and tab returns while the retry is still running.
    await advance(15_000);
    goTo("pnl");
    goTo("holdings");
    goTo("move");
    goTo("holdings");
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    expectErrorScreen();
    d.reject(new Error("still down"));
    await flush();
    expectErrorScreen();
    // The returns to Holdings were skipped while this retry ran, so the
    // queued return retry starts as soon as it fails.
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(3);
    // After it settles, the next interval retries again.
    loadV2HoldingsMock.mockResolvedValue([WETH]);
    await advance(5_000);
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(4);
    expectRows();
  });

  it("stops the background retry once holdings has loaded, and does not refresh loaded holdings", async () => {
    await renderInError();
    loadV2HoldingsMock.mockResolvedValue([WETH]);
    await advance(5_000);
    await flush();
    expectRows();
    await advance(60_000);
    goTo("pnl");
    goTo("holdings");
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    expectRows();
  });

  it("does not retry holdings that loaded successfully on the first load", async () => {
    loadV2HoldingsMock.mockResolvedValue([WETH]);
    render(<V2Shell />);
    await flush();
    expectRows();
    await advance(60_000);
    goTo("reports");
    goTo("holdings");
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(1);
  });

  it("PnL Cost basis recovers with Holdings", async () => {
    await renderInError();
    goTo("pnl");
    fireEvent.click(screen.getByTestId("v2-pnl-view-basis"));
    expect(screen.getByTestId("v2-pnl-basis-unavailable").textContent).toContain(
      "Holdings unavailable."
    );
    loadV2HoldingsMock.mockResolvedValue([WETH]);
    await advance(5_000);
    await flush();
    expect(screen.queryByTestId("v2-pnl-basis-unavailable")).toBeNull();
    expect(screen.getByTestId("v2-pnl-basis").textContent).toContain("WETH");
  });

  it("ignores a late retry result after disconnect", async () => {
    const view = await renderInError();
    const d = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(d.promise);
    await advance(5_000);
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    accountState = { address: undefined, isConnected: false, chainId: undefined };
    view.rerender(<V2Shell />);
    await flush();
    d.resolve([WETH]);
    await flush();
    expect(screen.getByTestId("v2-holdings-connect")).toBeTruthy();
    expect(screen.queryByTestId("v2-holdings-list")).toBeNull();
  });

  it("ignores a late retry result after an address change", async () => {
    const view = await renderInError();
    const stale = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(stale.promise);
    await advance(5_000);
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    const fresh = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(fresh.promise);
    accountState = {
      ...accountState,
      address: "0x2222222222222222222222222222222222222222"
    };
    view.rerender(<V2Shell />);
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(3);
    expect(loadV2HoldingsMock.mock.calls[2]?.[0]).toBe(
      "0x2222222222222222222222222222222222222222"
    );
    fresh.resolve([]);
    await flush();
    stale.resolve([WETH]);
    await flush();
    expect(screen.queryByTestId("v2-holdings-list")).toBeNull();
    expect(screen.getByTestId("v2-holdings-empty")).toBeTruthy();
  });

  it("ignores a late retry result after a chain change", async () => {
    const view = await renderInError();
    const stale = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(stale.promise);
    await advance(5_000);
    const fresh = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(fresh.promise);
    accountState = { ...accountState, chainId: 42161 };
    view.rerender(<V2Shell />);
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(3);
    fresh.reject(new Error("rpc down"));
    await flush();
    stale.resolve([WETH]);
    await flush();
    expectErrorScreen();
  });

  it("adds no retry control", async () => {
    await renderInError();
    const buttons = Array.from(
      screen.getByTestId("v2-holdings").querySelectorAll("button")
    ).map((b) => b.textContent ?? "");
    expect(buttons.some((t) => /retry/i.test(t))).toBe(false);
  });

  it("a return to Holdings skipped while a retry is in flight retries as soon as that retry fails", async () => {
    await renderInError();
    goTo("pnl");
    const d = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(d.promise);
    await advance(5_000);
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    // Return while the background retry is still running: no overlapping load.
    goTo("holdings");
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    expectErrorScreen();

    const queued = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(queued.promise);
    d.reject(new Error("still down"));
    await flush();
    // The queued return retry starts when the in-flight retry ends, well
    // before the next 5 second tick.
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(3);
    expectErrorScreen();
    queued.resolve([WETH]);
    await flush();
    expectRows();
    // Recovered: background retry stops.
    await advance(60_000);
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(3);
  });

  it("a queued return retry that fails keeps Holdings unavailable. with — and waits for the next tick", async () => {
    await renderInError();
    goTo("news");
    const d = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(d.promise);
    await advance(5_000);
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    goTo("holdings");
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);

    loadV2HoldingsMock.mockRejectedValueOnce(new Error("still down"));
    d.reject(new Error("still down"));
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(3);
    expectErrorScreen();
    // No further immediate retry: the queue is consumed once.
    await advance(4_999);
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(3);
    expectErrorScreen();
    loadV2HoldingsMock.mockResolvedValueOnce([WETH]);
    await advance(1);
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(4);
    expectRows();
  });

  it("a successful in-flight retry does not start the skipped return retry", async () => {
    await renderInError();
    goTo("move");
    const d = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(d.promise);
    await advance(5_000);
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    goTo("holdings");
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    expectErrorScreen();
    d.resolve([WETH]);
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    expectRows();
    await advance(60_000);
    goTo("reports");
    goTo("holdings");
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    expectRows();
  });

  it("a failed background retry does not retry at once when the user did not return to Holdings", async () => {
    await renderInError();
    const d = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(d.promise);
    await advance(5_000);
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    // Staying on Holdings, and interval ticks while the retry runs, are not a return.
    await advance(10_000);
    d.reject(new Error("still down"));
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    expectErrorScreen();

    // Same while another screen is open.
    goTo("pnl");
    const d2 = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(d2.promise);
    await advance(5_000);
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(3);
    d2.reject(new Error("still down"));
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(3);
  });

  it("a queued return retry does not run after disconnect", async () => {
    const view = await renderInError();
    goTo("pnl");
    const d = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(d.promise);
    await advance(5_000);
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    goTo("holdings");
    await flush();
    accountState = { address: undefined, isConnected: false, chainId: undefined };
    view.rerender(<V2Shell />);
    await flush();
    d.reject(new Error("still down"));
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("v2-holdings-connect")).toBeTruthy();
    expect(screen.queryByTestId("v2-holdings-list")).toBeNull();
  });

  it("a queued return retry does not run after an address change", async () => {
    const view = await renderInError();
    goTo("pnl");
    const stale = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(stale.promise);
    await advance(5_000);
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    goTo("holdings");
    await flush();
    const fresh = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(fresh.promise);
    accountState = {
      ...accountState,
      address: "0x2222222222222222222222222222222222222222"
    };
    view.rerender(<V2Shell />);
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(3);
    fresh.reject(new Error("rpc down"));
    await flush();
    stale.reject(new Error("still down"));
    await flush();
    // The stale failure must not start the queued return retry.
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(3);
    expectErrorScreen();
  });

  it("a queued return retry does not run after a chain change", async () => {
    const view = await renderInError();
    goTo("reports");
    const stale = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(stale.promise);
    await advance(5_000);
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    goTo("holdings");
    await flush();
    const fresh = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(fresh.promise);
    accountState = { ...accountState, chainId: 42161 };
    view.rerender(<V2Shell />);
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(3);
    fresh.resolve([WETH]);
    await flush();
    stale.reject(new Error("still down"));
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(3);
    expectRows();
  });

  it("measures 5 seconds from start to start and skips ticks while a retry is running", async () => {
    await renderInError();
    const d = deferred();
    loadV2HoldingsMock.mockReturnValueOnce(d.promise);
    await advance(5_000);
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);

    // Skipped ticks at 5 and 10 seconds after this retry started.
    await advance(12_000);
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    expectErrorScreen();
    d.reject(new Error("still down"));
    await flush();
    // Ending a failed retry does not start another one or restart the interval.
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    expectErrorScreen();

    await advance(2_999);
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(2);
    loadV2HoldingsMock.mockRejectedValueOnce(new Error("still down"));
    await advance(1);
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(3);
    expectErrorScreen();

    await advance(4_999);
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(3);
    loadV2HoldingsMock.mockResolvedValueOnce([WETH]);
    await advance(1);
    await flush();
    expect(loadV2HoldingsMock).toHaveBeenCalledTimes(4);
    expectRows();
  });

});
