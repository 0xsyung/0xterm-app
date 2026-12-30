/** @vitest-environment jsdom */
/**
 * @file testnetMode.test.tsx
 * @description V2 Testnet mode — networks, URL/storage helpers, stale-session guard, holdings/PnL/Move wiring, and header toggle
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Chain } from "viem/chains";
import { DEX_REGISTRY } from "@/components/terminal/constants";
import type { PortfolioHolding } from "@/components/terminal/widgets/PortfolioWidget";
import type { V2HoldingsFetcher } from "./holdingsGateway";
import type { V2HistoryFetcher } from "./historyGateway";
import {
  V2_TESTNET_CHAINS,
  V2_TESTNET_IDS,
  buildV2NetworkModeUrl,
  isV2ChainForMode,
  isV2Testnet,
  parseV2NetworkModeFromSearch,
  readInitialV2NetworkMode,
  v2ChainById,
  v2ChainShortName,
  v2ChainsForMode,
  v2DefaultChainIdForMode
} from "./networks";
import {
  STALE_TESTNET_SESSION_BANNER,
  shouldClearStaleSession,
  staleSessionBannerForMode
} from "./staleSession";
import { mapPortfolioHoldingsToV2 } from "./holdings";
import { mapHlFillsToHistory } from "./historyGateway";
import { isNativeSymbolForChain, txExplorerUrl } from "./moveEstimate";

const openMock = vi.fn(async () => undefined);
const closeMock = vi.fn(async () => undefined);
const disconnectMock = vi.fn();
const disconnectAsyncMock = vi.fn<() => Promise<void>>(async () => {});
const loadV2HoldingsMock = vi.fn<V2HoldingsFetcher>(async () => []);
const loadV2PnlHistoryMock = vi.fn<V2HistoryFetcher>(async () => ({
  status: "ok" as const,
  rows: [],
  sourceFillCount: 0,
  oldestFillTimeMs: null
}));

let accountState: {
  address: `0x${string}` | undefined;
  isConnected: boolean;
  chainId: number | undefined;
} = {
  address: undefined,
  isConnected: false,
  chainId: undefined
};

const wagmiConfigStub = {};

vi.mock("wagmi", () => ({
  useAccount: () => accountState,
  useDisconnect: () => ({
    disconnect: disconnectMock,
    disconnectAsync: disconnectAsyncMock
  }),
  useConfig: () => wagmiConfigStub,
  usePublicClient: () => undefined,
  useSendTransaction: () => ({ sendTransactionAsync: vi.fn() }),
  useSwitchChain: () => ({ switchChainAsync: vi.fn() })
}));

vi.mock("@reown/appkit/react", () => ({
  useAppKit: () => ({ open: openMock, close: closeMock })
}));

vi.mock("./holdingsGateway", () => ({
  loadV2Holdings: (...args: Parameters<V2HoldingsFetcher>) =>
    loadV2HoldingsMock(...args)
}));

vi.mock("./historyGateway", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./historyGateway")>();
  return {
    ...actual,
    loadV2PnlHistory: (...args: Parameters<V2HistoryFetcher>) =>
      loadV2PnlHistoryMock(...args)
  };
});

import V2Shell from "./V2Shell";

describe("V2 Testnet network helpers", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/");
  });

  it("exposes all 6 matching testnets with short names and defaults", () => {
    expect(V2_TESTNET_CHAINS).toHaveLength(6);
    expect(V2_TESTNET_IDS).toEqual([11155111, 421614, 84532, 80002, 11155420, 998]);
    for (const c of V2_TESTNET_CHAINS) {
      expect(isV2Testnet(c.id)).toBe(true);
      expect(isV2ChainForMode(c.id, "testnet")).toBe(true);
      expect(isV2ChainForMode(c.id, "mainnet")).toBe(false);
    }
    expect(v2ChainsForMode("testnet")).toEqual(V2_TESTNET_CHAINS);
    expect(v2DefaultChainIdForMode("mainnet")).toBe(1);
    expect(v2DefaultChainIdForMode("testnet")).toBe(11155111);
    expect(v2ChainShortName(11155111)).toBe("SEP");
    expect(v2ChainShortName(421614)).toBe("ARB SEP");
    expect(v2ChainShortName(84532)).toBe("BASE SEP");
    expect(v2ChainShortName(80002)).toBe("AMOY");
    expect(v2ChainShortName(11155420)).toBe("OP SEP");
    expect(v2ChainShortName(998)).toBe("HYPE TEST");
    expect(v2ChainById(11155111, "testnet")?.id).toBe(11155111);
    expect(v2ChainById(11155111, "mainnet")).toBeUndefined();
  });

  it("uses URL query params as sole source of truth and builds toggle URLs", () => {
    expect(parseV2NetworkModeFromSearch("?testnet=1")).toBe("testnet");
    expect(parseV2NetworkModeFromSearch("?testnet=true")).toBe("testnet");
    expect(parseV2NetworkModeFromSearch("?network=testnet")).toBe("testnet");
    expect(parseV2NetworkModeFromSearch("?testnet=0")).toBe("mainnet");
    expect(parseV2NetworkModeFromSearch("?network=mainnet")).toBe("mainnet");
    expect(parseV2NetworkModeFromSearch("")).toBeNull();

    expect(readInitialV2NetworkMode()).toBe("mainnet");
    window.history.replaceState({}, "", "/?testnet=1");
    expect(readInitialV2NetworkMode()).toBe("testnet");
    // Navigating back to `/` immediately returns to Mainnet without stale storage stickiness.
    window.history.replaceState({}, "", "/");
    expect(readInitialV2NetworkMode()).toBe("mainnet");

    expect(buildV2NetworkModeUrl("https://app.0xterm.xyz/?foo=bar", "testnet")).toBe(
      "/?foo=bar&testnet=1"
    );
    expect(
      buildV2NetworkModeUrl("https://app.0xterm.xyz/?foo=bar&testnet=1", "mainnet")
    ).toBe("/?foo=bar");
  });

  it("enforces mode-specific stale-session checks and explorer URLs", () => {
    expect(
      shouldClearStaleSession({
        isConnected: true,
        chainId: 11155111,
        mode: "testnet"
      })
    ).toBe(false);
    expect(
      shouldClearStaleSession({
        isConnected: true,
        chainId: 1,
        mode: "testnet"
      })
    ).toBe(true);
    expect(staleSessionBannerForMode("testnet")).toBe(
      STALE_TESTNET_SESSION_BANNER
    );

    const amoy = v2ChainById(80002, "testnet") as Chain;
    const hypeTest = v2ChainById(998, "testnet") as Chain;
    expect(isNativeSymbolForChain("POL", amoy)).toBe(true);
    expect(isNativeSymbolForChain("ETH", amoy)).toBe(false);
    expect(isNativeSymbolForChain("HYPE", hypeTest)).toBe(true);
    expect(isNativeSymbolForChain("ETH", hypeTest)).toBe(false);

    expect(txExplorerUrl(11155111, "0xabc")).toBe(
      "https://sepolia.etherscan.io/tx/0xabc"
    );
    expect(txExplorerUrl(84532, "0xabc")).toBe(
      "https://sepolia.basescan.org/tx/0xabc"
    );
    expect(txExplorerUrl(998, "0xabc")).toBe(
      "https://testnet.purrsec.com/tx/0xabc"
    );

    const sepoliaV2 = DEX_REGISTRY[11155111]?.find((d) => d.type === "V2");
    expect(sepoliaV2?.router).toBe("0xeE567Fe1712Faf6149d80dA1E6934E354124CfE3");
    expect(sepoliaV2?.factory).toBe("0xF62c03E08ada871A0bEb309762E260a7a6a880E6");
  });

  it("filters holdings and Hyperliquid explorer links for testnet mode", () => {
    const rows: PortfolioHolding[] = [
      {
        chainName: "Ethereum",
        chainId: 1,
        symbol: "ETH",
        type: "native",
        balance: "2.0",
        priceUsd: 2000,
        valueUsd: 4000,
        change24h: 0,
        priceSource: "api",
        isTestnet: false
      },
      {
        chainName: "Sepolia",
        chainId: 11155111,
        symbol: "ETH",
        type: "native",
        balance: "0.5",
        priceUsd: 2000,
        valueUsd: 1000,
        change24h: 0,
        priceSource: "api",
        isTestnet: true
      }
    ];
    const testnetMapped = mapPortfolioHoldingsToV2(rows, "testnet");
    expect(testnetMapped).toHaveLength(1);
    expect(testnetMapped[0]?.chainId).toBe(11155111);

    const hash = "0x" + "ab".repeat(32);
    const hlRows = mapHlFillsToHistory(
      [
        {
          coin: "ETH",
          px: "2000",
          sz: "0.1",
          side: "B",
          time: 1_700_000_000_000,
          startPosition: "0",
          hash
        }
      ],
      "testnet"
    );
    expect(hlRows[0]?.txUrl).toBe(
      "https://app.hyperliquid-testnet.xyz/explorer/tx/" + hash
    );
  });
});

describe("V2Shell Testnet toggle and session behavior", () => {
  beforeEach(() => {
    window.history.replaceState({}, "", "/");
    openMock.mockClear();
    closeMock.mockClear();
    disconnectMock.mockClear();
    disconnectAsyncMock.mockReset();
    disconnectAsyncMock.mockResolvedValue(undefined);
    loadV2HoldingsMock.mockReset();
    loadV2HoldingsMock.mockResolvedValue([]);
    loadV2PnlHistoryMock.mockReset();
    loadV2PnlHistoryMock.mockResolvedValue({
      status: "ok",
      rows: [],
      sourceFillCount: 0,
      oldestFillTimeMs: null
    });
    accountState = {
      address: undefined,
      isConnected: false,
      chainId: undefined
    };
  });

  afterEach(() => {
    cleanup();
    window.history.replaceState({}, "", "/");
  });

  it("starts in mainnet by default and toggles to testnet via header control", async () => {
    render(<V2Shell />);
    const shell = screen.getByTestId("v2-shell");
    const toggle = screen.getByTestId("v2-testnet-toggle");
    expect(shell.getAttribute("data-network-mode")).toBe("mainnet");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(screen.queryByTestId("v2-testnet-banner")).toBeNull();

    await act(async () => {
      fireEvent.click(toggle);
    });

    expect(shell.getAttribute("data-network-mode")).toBe("testnet");
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("v2-testnet-banner")).toBeTruthy();
  });

  it("awaits disconnectAsync before switching mode when a wallet is connected", async () => {
    let resolveDisconnect!: () => void;
    disconnectAsyncMock.mockImplementation(
      () =>
        new Promise<void>((r) => {
          resolveDisconnect = r;
        })
    );
    accountState = {
      address: "0x1111111111111111111111111111111111111111",
      isConnected: true,
      chainId: 1
    };

    render(<V2Shell />);
    const shell = screen.getByTestId("v2-shell");
    const toggle = screen.getByTestId("v2-testnet-toggle");

    await act(async () => {
      fireEvent.click(toggle);
    });
    expect(disconnectAsyncMock).toHaveBeenCalledTimes(1);
    expect(closeMock).toHaveBeenCalledTimes(1);
    // Mode must not flip before disconnectAsync settles.
    expect(shell.getAttribute("data-network-mode")).toBe("mainnet");

    await act(async () => {
      resolveDisconnect();
    });
    await waitFor(() => {
      expect(shell.getAttribute("data-network-mode")).toBe("testnet");
    });
  });

  it("keeps a Sepolia wallet connected in ?testnet=1 mode and queries testnet holdings/PnL", async () => {
    window.history.replaceState({}, "", "/?testnet=1");
    accountState = {
      address: "0x1111111111111111111111111111111111111111",
      isConnected: true,
      chainId: 11155111
    };
    loadV2HoldingsMock.mockResolvedValue([
      {
        symbol: "ETH",
        chainId: 11155111,
        chainLabel: "Sepolia",
        qty: "0.25",
        valueUsd: 500,
        change24h: 0,
        pctOfPortfolio: 100
      }
    ]);

    render(<V2Shell />);

    await waitFor(() => {
      expect(loadV2HoldingsMock).toHaveBeenCalledWith(
        "0x1111111111111111111111111111111111111111",
        wagmiConfigStub,
        "testnet"
      );
    });
    expect(loadV2PnlHistoryMock).toHaveBeenCalledWith(
      "0x1111111111111111111111111111111111111111",
      "testnet"
    );
    expect(disconnectMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId("v2-stale-session-banner")).toBeNull();
    expect(screen.getByTestId("v2-testnet-banner")).toBeTruthy();
    expect(screen.getByTestId("v2-chain-chip-sep")).toBeTruthy();
    expect(screen.queryByTestId("v2-chain-chip-eth")).toBeNull();
  });
});
