/** @vitest-environment jsdom */
/**
 * @file HoldingsScreen.views.test.tsx
 * @description Holdings list, chain chips, detail actions, connect CTA, position rows
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FINANCE_THEME } from "../theme";
import { V2Provider } from "../V2Context";
import type { V2HoldingRow } from "./HoldingsScreen";

const loadMock = vi.fn();
const account = { address: "0x1111111111111111111111111111111111111111" as string | undefined };

vi.mock("wagmi", () => ({
  useAccount: () => ({ address: account.address })
}));

vi.mock("../positionsGateway", () => ({
  loadV2OpenPositions: (...args: unknown[]) => loadMock(...args)
}));

import HoldingsScreen from "./HoldingsScreen";

const ROWS: V2HoldingRow[] = [
  {
    symbol: "ETH",
    chainId: 1,
    chainLabel: "Ethereum",
    qty: "1",
    valueUsd: 3000,
    change24h: -2,
    pctOfPortfolio: 75
  },
  {
    symbol: "ARB",
    chainId: 42161,
    chainLabel: "Arbitrum",
    qty: "10",
    valueUsd: null,
    change24h: null,
    pctOfPortfolio: null
  }
];

function renderHoldings(
  isConnected = true,
  holdings: V2HoldingRow[] = ROWS,
  holdingsStatus: "idle" | "loading" | "ok" | "error" = "ok"
) {
  const onConnect = vi.fn();
  render(
    <V2Provider>
      <HoldingsScreen
        theme={FINANCE_THEME}
        isConnected={isConnected}
        holdings={holdings}
        holdingsStatus={holdingsStatus}
        onConnect={onConnect}
      />
    </V2Provider>
  );
  return { onConnect };
}

describe("HoldingsScreen views", () => {
  afterEach(() => {
    cleanup();
    loadMock.mockReset();
    account.address = "0x1111111111111111111111111111111111111111";
  });

  it("disconnected shows Connect CTA", () => {
    const { onConnect } = renderHoldings(false);
    fireEvent.click(screen.getByTestId("v2-holdings-connect"));
    expect(onConnect).toHaveBeenCalled();
  });

  it("lists rows, shows unknown value as dash, and filters by chain chip", () => {
    renderHoldings();
    expect(screen.getByTestId("v2-holdings-list").textContent).toMatch(/ARB/);
    expect(screen.getByTestId("v2-holdings-change").textContent).toMatch(/-2\.00%/);
    fireEvent.click(screen.getByTestId("v2-chain-chip-arb"));
    const list = screen.getByTestId("v2-holdings-list").textContent || "";
    expect(list).toMatch(/ARB/);
    expect(list).not.toMatch(/ETH/);
    expect(list).toMatch(/—/);
    fireEvent.click(screen.getByTestId("v2-chain-chip-all"));
    expect(screen.getByTestId("v2-holdings-list").textContent).toMatch(/ETH/);
  });

  it("empty filter shows No assets match this filter", () => {
    renderHoldings(true, [ROWS[0]]);
    fireEvent.click(screen.getByTestId("v2-chain-chip-arb"));
    expect(screen.getByTestId("v2-holdings-empty").textContent).toBe(
      "No assets match this filter."
    );
  });

  it("loading shows Loading… and PORTFOLIO as em dash, keeps chips", () => {
    renderHoldings(true, [], "loading");
    expect(screen.getByTestId("v2-holdings-loading").textContent).toBe("Loading…");
    expect(screen.getByTestId("v2-holdings-total").textContent).toBe("—");
    const chips = screen.getByTestId("v2-chain-chips");
    expect(chips).toBeTruthy();
    expect(chips.className).toMatch(/flex-wrap/);
    expect(chips.className).not.toMatch(/overflow-x-auto/);
    for (const id of ["all", "eth", "arb", "base", "polygon", "op", "hype"]) {
      expect(screen.getByTestId("v2-chain-chip-" + id)).toBeTruthy();
    }
    expect(screen.getByTestId("v2-holdings-positions-link")).toBeTruthy();
    expect(screen.queryByTestId("v2-holdings-empty")).toBeNull();
  });

  it("failed load shows Holdings unavailable and PORTFOLIO as em dash", () => {
    renderHoldings(true, [], "error");
    expect(screen.getByTestId("v2-holdings-error").textContent).toBe(
      "Holdings unavailable."
    );
    expect(screen.getByTestId("v2-holdings-total").textContent).toBe("—");
    expect(screen.queryByTestId("v2-holdings-empty")).toBeNull();
  });

  it("unpriced rows leave 24h as dash", () => {
    renderHoldings(true, [
      { ...ROWS[0], valueUsd: 0, change24h: 1 }
    ]);
    expect(screen.getByTestId("v2-holdings-change").textContent).toMatch(/—/);
  });

  it("row opens detail, actions route to Move, Back returns to list", () => {
    renderHoldings();
    fireEvent.click(screen.getByTestId("v2-holdings-list").querySelector("button") as HTMLElement);
    expect(screen.getByTestId("v2-holdings-detail")).not.toBeNull();
    fireEvent.click(screen.getByTestId("v2-holding-action-send"));
    fireEvent.click(screen.getByTestId("v2-holding-action-receive"));
    fireEvent.click(screen.getByTestId("v2-holding-action-swap"));
    fireEvent.click(screen.getByText("← Back"));
    expect(screen.getByTestId("v2-holdings-list")).not.toBeNull();
  });

  it("positions render long and short rows with dashes for unknown values", async () => {
    loadMock.mockResolvedValue({
      status: "ok",
      positions: [
        {
          coin: "BTC",
          side: "LONG",
          size: "0.5",
          entryPx: 90000,
          markPx: 91000,
          unrealizedPnl: 500
        },
        {
          coin: "ETH",
          side: "SHORT",
          size: "-1",
          entryPx: null,
          markPx: null,
          unrealizedPnl: -20
        },
        {
          coin: "SOL",
          side: "LONG",
          size: "2",
          entryPx: 100,
          markPx: 100,
          unrealizedPnl: null
        }
      ]
    });
    renderHoldings();
    fireEvent.click(screen.getByTestId("v2-holdings-positions-link"));
    await waitFor(() => {
      expect(screen.getAllByTestId("v2-position-row")).toHaveLength(3);
    });
    const text = screen.getByTestId("v2-positions-list").textContent || "";
    expect(text).toMatch(/SHORT/);
    expect(text).toMatch(/-\$20\.00/);
    expect(text).toMatch(/entry —/);
    fireEvent.click(screen.getByText("← Back"));
    expect(screen.getByTestId("v2-holdings-list")).not.toBeNull();
  });

  it("positions stay Loading when no wallet address is available", () => {
    account.address = undefined;
    renderHoldings();
    fireEvent.click(screen.getByTestId("v2-holdings-positions-link"));
    expect(screen.getByTestId("v2-positions-loading")).not.toBeNull();
    expect(loadMock).not.toHaveBeenCalled();
  });
});
