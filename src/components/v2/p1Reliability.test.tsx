/** @vitest-environment jsdom */
/**
 * @file p1Reliability.test.tsx
 * @description P1 Track 1 regression tests: multicall batching + fallback,
 * failed-chain-only retry, wallet-switch detail/positions isolation, and
 * NewsScreen URL/image re-validation from IndexedDB.
 */
import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Address, PublicClient } from "viem";
import { base, mainnet } from "viem/chains";
import { fetchPortfolioHoldingsReport } from "@/components/terminal/portfolio";
import { FINANCE_THEME } from "./theme";
import { V2Provider } from "./V2Context";
import {
  NEWS_IDB_NAME,
  upsertNewsArticles
} from "./news/store";

let mockWalletAddress: Address | undefined =
  "0x1111111111111111111111111111111111111111";

const loadPositionsMock = vi.fn();

vi.mock("wagmi", () => ({
  useAccount: () => ({ address: mockWalletAddress, isConnected: !!mockWalletAddress })
}));

vi.mock("./positionsGateway", () => ({
  loadV2OpenPositions: (...args: unknown[]) => loadPositionsMock(...args)
}));

vi.mock("@/components/terminal/news", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/terminal/news")>();
  return {
    ...actual,
    fetchNewsHeadlines: vi.fn(async () => ({ items: [] }))
  };
});

import HoldingsScreen, { type V2HoldingRow } from "./screens/HoldingsScreen";
import NewsScreen from "./screens/NewsScreen";

const USER = "0x1111111111111111111111111111111111111111" as Address;

describe("P1 portfolio multicall batching", () => {
  it("batches ERC-20 balanceOf calls via client.multicall when available", async () => {
    const multicall = vi.fn(async ({ contracts }: { contracts: unknown[] }) =>
      contracts.map((_, idx) => ({
        status: "success" as const,
        result: idx === 0 ? 1_000_000n : 0n
      }))
    );
    const readContract = vi.fn(async () => 0n);
    const client = {
      getBalance: vi.fn(async () => 500_000_000_000_000_000n),
      multicall,
      readContract
    } as unknown as PublicClient;

    const report = await fetchPortfolioHoldingsReport(
      USER,
      {},
      undefined,
      {
        getClient: () => client,
        fetchImpl: (async () => ({ ok: true, json: async () => ({ pairs: [] }) })) as unknown as typeof fetch
      },
      "self",
      [mainnet]
    );

    expect(multicall).toHaveBeenCalledTimes(1);
    expect(readContract).not.toHaveBeenCalledWith(
      expect.objectContaining({ functionName: "balanceOf" })
    );
    expect(report.failedChainIds).toEqual([]);
    expect(report.holdings.some((h) => h.type === "native" && h.chainId === 1)).toBe(true);
    expect(report.holdings.some((h) => h.type === "erc20" && h.chainId === 1)).toBe(true);
  });

  it("falls back to parallel readContract when multicall throws", async () => {
    const multicall = vi.fn(async () => {
      throw new Error("multicall disabled");
    });
    const readContract = vi.fn(async () => 1_000_000n);
    const client = {
      getBalance: vi.fn(async () => 0n),
      multicall,
      readContract
    } as unknown as PublicClient;

    const report = await fetchPortfolioHoldingsReport(
      USER,
      {},
      "erc20",
      {
        getClient: () => client,
        fetchImpl: (async () => ({ ok: true, json: async () => ({ pairs: [] }) })) as unknown as typeof fetch
      },
      "self",
      [base]
    );

    expect(multicall).toHaveBeenCalledTimes(1);
    expect(readContract).toHaveBeenCalledWith(
      expect.objectContaining({ functionName: "balanceOf" })
    );
    expect(report.holdings.length).toBeGreaterThan(0);
  });
});

describe("P1 HoldingsScreen wallet-switch isolation and rejection catch", () => {
  beforeEach(() => {
    mockWalletAddress = "0x1111111111111111111111111111111111111111";
    loadPositionsMock.mockReset();
  });

  afterEach(() => cleanup());

  it("clears selected holding detail when switching wallets", () => {
    const rows: V2HoldingRow[] = [
      {
        symbol: "ETH",
        chainId: 1,
        chainLabel: "Ethereum",
        qty: "1",
        valueUsd: 2500,
        change24h: 0,
        pctOfPortfolio: 100
      }
    ];
    const view = render(
      <V2Provider>
        <HoldingsScreen
          theme={FINANCE_THEME}
          isConnected
          holdings={rows}
          onConnect={vi.fn()}
        />
      </V2Provider>
    );

    fireEvent.click(within(screen.getByTestId("v2-holdings-list")).getByText("ETH"));
    expect(screen.getByTestId("v2-holdings-detail")).toBeTruthy();

    mockWalletAddress = "0x2222222222222222222222222222222222222222";
    view.rerender(
      <V2Provider>
        <HoldingsScreen
          theme={FINANCE_THEME}
          isConnected
          holdings={rows}
          onConnect={vi.fn()}
        />
      </V2Provider>
    );

    expect(screen.queryByTestId("v2-holdings-detail")).toBeNull();
    expect(screen.getByTestId("v2-holdings-list")).toBeTruthy();
  });

  it("shows Positions unavailable when loadV2OpenPositions rejects", async () => {
    loadPositionsMock.mockRejectedValueOnce(new Error("network crash"));
    render(
      <V2Provider>
        <HoldingsScreen
          theme={FINANCE_THEME}
          isConnected
          holdings={[]}
          onConnect={vi.fn()}
        />
      </V2Provider>
    );

    fireEvent.click(screen.getByTestId("v2-holdings-positions-link"));
    expect(await screen.findByTestId("v2-positions-error")).toBeTruthy();
  });
});

describe("P1 NewsScreen re-validates IndexedDB URLs", () => {
  beforeEach(async () => {
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(NEWS_IDB_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  });

  afterEach(() => cleanup());

  it("strips unsafe javascript: article and image URLs loaded from IDB", async () => {
    await upsertNewsArticles([
      {
        id: "unsafe-1",
        title: "Injected article from tampered storage",
        summary: "Summary text",
        body: "",
        sourceName: "coindesk",
        url: "javascript:alert(1)",
        publishedAt: Date.now(),
        imageUrl: "javascript:alert(2)"
      }
    ]);

    render(<NewsScreen theme={FINANCE_THEME} />);
    const card = await screen.findByTestId("v2-news-card");
    expect(card.tagName).toBe("DIV");
    expect(card.getAttribute("href")).toBeNull();
    await waitFor(() => {
      expect(screen.getByTestId("v2-news-thumb").getAttribute("data-thumb")).toBe(
        "monogram"
      );
    });
  });
});
