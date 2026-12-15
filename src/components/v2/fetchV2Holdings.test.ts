/**
 * @file fetchV2Holdings.test.ts
 * @description V2 holdings fetch reports chain read failures instead of silent gaps
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Report = {
  holdings: unknown[];
  failedChainIds: number[];
};

const reportMock = vi.fn<(...args: unknown[]) => Promise<Report>>();
const getPublicClientMock = vi.fn<() => object | null>(() => ({}));

vi.mock("@/components/terminal/portfolio", () => ({
  fetchPortfolioHoldingsReport: (a: unknown, b: unknown, c: unknown, deps: {
    getClient: (chain: { id: number; name: string }) => unknown;
  }, e?: unknown) => {
    // Exercise getClient so a missing public client is covered.
    deps.getClient({ id: 1, name: "Ethereum" });
    return reportMock(a, b, c, deps, e);
  }
}));

vi.mock("wagmi/actions", () => ({
  getPublicClient: () => getPublicClientMock()
}));

vi.mock("./holdings", () => ({
  mapPortfolioHoldingsToV2: (rows: unknown[]) =>
    (rows as { symbol: string }[]).map((r) => ({
      symbol: r.symbol,
      chainId: 1,
      chainLabel: "Ethereum",
      qty: "1",
      valueUsd: 1,
      change24h: null,
      pctOfPortfolio: 100
    }))
}));

import { fetchV2Holdings } from "./fetchV2Holdings";

const ADDR = "0x1111111111111111111111111111111111111111" as const;

describe("fetchV2Holdings", () => {
  beforeEach(() => {
    reportMock.mockReset();
    getPublicClientMock.mockReset();
    getPublicClientMock.mockReturnValue({});
  });

  it("returns mapped rows when no V2 chain failed", async () => {
    reportMock.mockResolvedValue({
      holdings: [{ symbol: "ETH" }],
      failedChainIds: []
    });
    const rows = await fetchV2Holdings(ADDR, {} as never);
    expect(rows[0]?.symbol).toBe("ETH");
    expect(reportMock).toHaveBeenCalledTimes(1);
  });

  it("retries once then throws when a V2 mainnet balance read failed", async () => {
    reportMock
      .mockResolvedValueOnce({ holdings: [], failedChainIds: [1] })
      .mockResolvedValueOnce({ holdings: [], failedChainIds: [1] });
    await expect(fetchV2Holdings(ADDR, {} as never)).rejects.toThrow(
      /Holdings balance read failed/
    );
    expect(reportMock).toHaveBeenCalledTimes(2);
  });

  it("succeeds on retry when the second pass is clean", async () => {
    reportMock
      .mockResolvedValueOnce({ holdings: [], failedChainIds: [1] })
      .mockResolvedValueOnce({
        holdings: [{ symbol: "ETH" }],
        failedChainIds: []
      });
    const rows = await fetchV2Holdings(ADDR, {} as never);
    expect(rows).toHaveLength(1);
    expect(reportMock).toHaveBeenCalledTimes(2);
  });

  it("throws when no public client is configured for the chain", async () => {
    getPublicClientMock.mockReturnValue(null);
    await expect(fetchV2Holdings(ADDR, {} as never)).rejects.toThrow(
      /No public client configured/
    );
  });
});
