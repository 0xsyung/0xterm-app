/** @vitest-environment jsdom */
/**
 * @file HoldingsScreen.positionsLoad.test.tsx
 * @description Positions empty vs error vs loading copy
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FINANCE_THEME } from "../theme";
import { V2Provider } from "../V2Context";

const loadMock = vi.fn();

vi.mock("wagmi", () => ({
  useAccount: () => ({
    address: "0x1111111111111111111111111111111111111111" as `0x${string}`
  })
}));

vi.mock("../positionsGateway", () => ({
  loadV2OpenPositions: (...args: unknown[]) => loadMock(...args)
}));

import HoldingsScreen from "./HoldingsScreen";

function renderHoldings() {
  return render(
    <V2Provider>
      <HoldingsScreen
        theme={FINANCE_THEME}
        isConnected
        holdings={[
          {
            symbol: "ETH",
            chainId: 1,
            chainLabel: "Ethereum",
            qty: "1",
            valueUsd: 3000,
            change24h: 0,
            pctOfPortfolio: 100
          }
        ]}
        onConnect={() => undefined}
      />
    </V2Provider>
  );
}

describe("HoldingsScreen positions load states", () => {
  afterEach(() => {
    cleanup();
    loadMock.mockReset();
  });

  it("shows Loading then empty only after successful empty load", async () => {
    let resolve!: (v: unknown) => void;
    loadMock.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    renderHoldings();
    fireEvent.click(screen.getByTestId("v2-holdings-positions-link"));
    expect(screen.getByTestId("v2-positions-loading").textContent).toMatch(
      /Loading/
    );
    resolve({ status: "ok", positions: [] });
    await waitFor(() => {
      expect(screen.getByTestId("v2-positions-empty").textContent).toBe(
        "No open positions."
      );
    });
    expect(screen.queryByTestId("v2-positions-error")).toBeNull();
  });

  it("shows Positions unavailable on failed load", async () => {
    loadMock.mockResolvedValue({
      status: "error",
      message: "boom"
    });
    renderHoldings();
    fireEvent.click(screen.getByTestId("v2-holdings-positions-link"));
    await waitFor(() => {
      expect(screen.getByTestId("v2-positions-error").textContent).toBe(
        "Positions unavailable."
      );
    });
    expect(screen.queryByTestId("v2-positions-empty")).toBeNull();
  });
});
