/** @vitest-environment jsdom */
/**
 * @file HoldingsScreen.change24h.test.tsx
 * @description 30 Dec Holdings 24h: partial coverage mark on the header 24h line
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FINANCE_THEME } from "../theme";
import { V2Provider } from "../V2Context";
import type { V2HoldingRow } from "./HoldingsScreen";

vi.mock("wagmi", () => ({
  useAccount: () => ({ address: "0x1111111111111111111111111111111111111111" })
}));

vi.mock("../positionsGateway", () => ({
  loadV2OpenPositions: async () => ({ status: "ok", positions: [] })
}));

import HoldingsScreen from "./HoldingsScreen";

// Morning 30 Dec shape: Arbitrum USDC has a USD value but no 24h change.
const MORNING: V2HoldingRow[] = [
  { symbol: "ETH", chainId: 1, chainLabel: "Ethereum", qty: "0.05", valueUsd: 84.74, change24h: -1.57, pctOfPortfolio: 1.3 },
  { symbol: "ETH", chainId: 42161, chainLabel: "Arbitrum One", qty: "0.14", valueUsd: 215.02, change24h: -1.57, pctOfPortfolio: 3.3 },
  { symbol: "USDC", chainId: 42161, chainLabel: "Arbitrum One", qty: "6095.89", valueUsd: 6095.89, change24h: null, pctOfPortfolio: 92.2 },
  { symbol: "HYPE", chainId: 999, chainLabel: "Hyperliquid", qty: "3.3", valueUsd: 215.03, change24h: 2.57, pctOfPortfolio: 3.3 }
];

function renderHoldings(
  holdings: V2HoldingRow[],
  holdingsStatus: "idle" | "loading" | "ok" | "error" = "ok"
) {
  render(
    <V2Provider>
      <HoldingsScreen
        theme={FINANCE_THEME}
        isConnected
        holdings={holdings}
        holdingsStatus={holdingsStatus}
        onConnect={vi.fn()}
      />
    </V2Provider>
  );
}

const line = () => screen.getByTestId("v2-holdings-change");
const partial = () => screen.queryByTestId("v2-holdings-change-partial");

describe("Holdings 24h partial coverage", () => {
  afterEach(() => cleanup());

  it("morning shape shows the partial mark on ALL and on Arbitrum", () => {
    renderHoldings(MORNING);
    expect(line().textContent).toBe("24h +0.16% · partial");
    fireEvent.click(screen.getByTestId("v2-chain-chip-arb"));
    expect(line().textContent).toBe("24h -1.57% · partial");
    expect(partial()?.className).toContain(FINANCE_THEME.muted);
  });

  it("chips whose rows all have their own change show no mark", () => {
    renderHoldings(MORNING);
    fireEvent.click(screen.getByTestId("v2-chain-chip-eth"));
    expect(line().textContent).toBe("24h -1.57%");
    expect(partial()).toBeNull();
    fireEvent.click(screen.getByTestId("v2-chain-chip-hype"));
    expect(line().textContent).toBe("24h +2.57%");
    expect(partial()).toBeNull();
  });

  it("every row covered, including a real 0% change, shows no mark", () => {
    renderHoldings(MORNING.map((h) => (h.change24h == null ? { ...h, change24h: 0 } : h)));
    expect(partial()).toBeNull();
    expect(line().textContent).toMatch(/^24h [+-]\d+\.\d\d%$/);
    fireEvent.click(screen.getByTestId("v2-chain-chip-arb"));
    expect(partial()).toBeNull();
  });

  it("a missing change is not counted as 0%", () => {
    renderHoldings([
      { ...MORNING[1] },
      { ...MORNING[2] }
    ]);
    // Counting USDC as 0% would give about -0.05%.
    expect(line().textContent).toBe("24h -1.57% · partial");
  });

  it("a row without a USD value makes the coverage partial", () => {
    renderHoldings([
      { ...MORNING[0] },
      { ...MORNING[3], valueUsd: null }
    ]);
    expect(line().textContent).toBe("24h -1.57% · partial");
  });

  it("no covered row shows 24h — with no partial mark", () => {
    renderHoldings([{ ...MORNING[2] }]);
    expect(line().textContent).toBe("24h —");
    expect(partial()).toBeNull();
  });

  it("no rows shows 24h — with no partial mark", () => {
    renderHoldings([]);
    expect(line().textContent).toBe("24h —");
    expect(partial()).toBeNull();
  });

  it("loading and idle show 24h — with no partial mark", () => {
    renderHoldings(MORNING, "loading");
    expect(line().textContent).toBe("24h —");
    expect(partial()).toBeNull();
    cleanup();
    renderHoldings(MORNING, "idle");
    expect(line().textContent).toBe("24h —");
    expect(partial()).toBeNull();
  });

  it("holdings error shows 24h — with no partial mark", () => {
    renderHoldings(MORNING, "error");
    expect(line().textContent).toBe("24h —");
    expect(partial()).toBeNull();
  });
});
