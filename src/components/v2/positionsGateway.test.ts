/**
 * @file positionsGateway.test.ts
 * @description Positions empty vs error mapping + fetch wiring
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchClearinghouseState = vi.fn();
const fetchAllMids = vi.fn();

vi.mock("@/components/terminal/hyperliquid/info", async () => {
  const actual = await vi.importActual<
    typeof import("@/components/terminal/hyperliquid/info")
  >("@/components/terminal/hyperliquid/info");
  return {
    ...actual,
    fetchClearinghouseState: (...args: unknown[]) =>
      fetchClearinghouseState(...args),
    fetchAllMids: (...args: unknown[]) => fetchAllMids(...args)
  };
});

import {
  fetchV2OpenPositions,
  loadV2OpenPositions,
  mapHlPositions,
  setV2PositionsFetcher
} from "./positionsGateway";

describe("mapHlPositions", () => {
  it("maps open longs/shorts and skips zero size", () => {
    const rows = mapHlPositions(
      [
        {
          type: "oneWay",
          position: {
            coin: "BTC",
            szi: "0.5",
            entryPx: "90000",
            unrealizedPnl: "100"
          }
        },
        {
          type: "oneWay",
          position: {
            coin: "ETH",
            szi: "-2",
            entryPx: "3000",
            unrealizedPnl: "-50"
          }
        },
        {
          type: "oneWay",
          position: { coin: "SOL", szi: "0", entryPx: "100" }
        }
      ],
      { BTC: "91000", ETH: "2950" }
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      coin: "BTC",
      side: "LONG",
      markPx: 91000,
      unrealizedPnl: 100
    });
    expect(rows[1]).toMatchObject({
      coin: "ETH",
      side: "SHORT",
      markPx: 2950,
      unrealizedPnl: -50
    });
  });

  it("returns empty array for successful empty load input", () => {
    expect(mapHlPositions([])).toEqual([]);
    expect(mapHlPositions(undefined)).toEqual([]);
  });
});

describe("fetchV2OpenPositions / loadV2OpenPositions", () => {
  beforeEach(() => {
    fetchClearinghouseState.mockReset();
    fetchAllMids.mockReset();
    setV2PositionsFetcher(null);
  });

  it("returns ok empty on successful empty clearinghouse", async () => {
    fetchClearinghouseState.mockResolvedValue({ assetPositions: [] });
    fetchAllMids.mockResolvedValue({});
    const res = await fetchV2OpenPositions("0xabc");
    expect(res.status).toBe("ok");
    if (res.status === "ok") expect(res.positions).toEqual([]);
  });

  it("returns error status when clearinghouse throws", async () => {
    fetchClearinghouseState.mockRejectedValue(new Error("network"));
    const res = await fetchV2OpenPositions("0xabc");
    expect(res.status).toBe("error");
  });

  it("loadV2OpenPositions uses injected fetcher", async () => {
    setV2PositionsFetcher(async () => ({
      status: "error",
      message: "Positions unavailable."
    }));
    const res = await loadV2OpenPositions("0xabc");
    expect(res).toEqual({
      status: "error",
      message: "Positions unavailable."
    });
    setV2PositionsFetcher(null);
  });
});
