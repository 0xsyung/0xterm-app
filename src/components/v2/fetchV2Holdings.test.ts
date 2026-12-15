/**
 * @file fetchV2Holdings.test.ts
 * @description V2 holdings fetch reports chain read failures instead of silent gaps
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const reportMock = vi.fn();
const getPublicClientMock = vi.fn(() => ({}));

vi.mock("@/components/terminal/portfolio", () => ({
  fetchPortfolioHoldingsReport: (...args: unknown[]) => {
    // Invoke getClient from deps the same way production does, so null-client is covered.
    const deps = args[3] as { getClient: (c: { id: number; name: string }) => unknown };
    if (deps?.getClient) {
      deps.getClient({ id: 1, name: "Ethereum" });
    }
    return reportMock(...args);
  }
}));

vi.mock("wagmi/actions", () => ({
  getPublicClient: (...args: unknown[]) => getPublicClientMock(...args)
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

describe("fetchV2Holdings", () => {
  beforeEach(() => {
    reportMock.mockReset();
    getPublicClientMock.mockReset();
    getPublicClientMock.mockReturnValue({});
  });

  it("returns mapped rows when no V2 chain failed", async () => {
    reportMock.mockResolvedValue({
      holdings: [
        {
          symbol: "ETH",
          balance: "1",
          chainId: 1,
          chainName: "Ethereum",
          type: "native",
          priceUsd: 1,
          valueUsd: 1,
          change24h: null
        }
      ],
      failedChainIds: []
    });
    const rows = await fetchV2Holdings(
      "0x1111111111111111111111111111111111111111",
      {} as never
    );
    expect(rows[0]?.symbol).toBe("ETH");
    expect(reportMock).toHaveBeenCalledTimes(1);
  });

  it("retries once then throws when a V2 mainnet balance read failed", async () => {
    reportMock
      .mockResolvedValueOnce({ holdings: [], failedChainIds: [1] })
      .mockResolvedValueOnce({ holdings: [], failedChainIds: [1] });
    await expect(
      fetchV2Holdings("0x1111111111111111111111111111111111111111", {} as never)
    ).rejects.toThrow(/Holdings balance read failed/);
    expect(reportMock).toHaveBeenCalledTimes(2);
  });

  it("succeeds on retry when the second pass is clean", async () => {
    reportMock
      .mockResolvedValueOnce({ holdings: [], failedChainIds: [1] })
      .mockResolvedValueOnce({
        holdings: [
          {
            symbol: "ETH",
            balance: "1",
            chainId: 1,
            chainName: "Ethereum",
            type: "native",
            priceUsd: 1,
            valueUsd: 1,
            change24h: null
          }
        ],
        failedChainIds: []
      });
    const rows = await fetchV2Holdings(
      "0x1111111111111111111111111111111111111111",
      {} as never
    );
    expect(rows).toHaveLength(1);
    expect(reportMock).toHaveBeenCalledTimes(2);
  });

  it("throws when no public client is configured for the chain", async () => {
    getPublicClientMock.mockReturnValue(undefined);
    reportMock.mockImplementation(() => {
      throw new Error("should not be reached if getClient throws first");
    });
    // getClient is invoked inside our mock of fetchPortfolioHoldingsReport
    await expect(
      fetchV2Holdings("0x1111111111111111111111111111111111111111", {} as never)
    ).rejects.toThrow(/No public client configured/);
  });
});
