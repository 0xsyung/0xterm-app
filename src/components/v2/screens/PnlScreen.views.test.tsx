/** @vitest-environment jsdom */
/**
 * @file PnlScreen.views.test.tsx
 * @description PnL Summary / Cost basis / History views, period filter, empty and unknown copy
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FINANCE_THEME } from "../theme";
import { V2Provider } from "../V2Context";
import PnlScreen, {
  type V2CostBasisRow,
  type V2PnlHistoryRow,
  type V2PnlSummary
} from "./PnlScreen";

const HOUR = 60 * 60 * 1000;

function renderPnl(opts: {
  isConnected?: boolean;
  summary?: V2PnlSummary;
  costBasis?: V2CostBasisRow[];
  history?: V2PnlHistoryRow[];
  historyStatus?: "idle" | "loading" | "ok" | "error";
  historySourceFillCount?: number;
  historyOldestFillTimeMs?: number | null;
  holdingsCount?: number;
  holdingsStatus?: "idle" | "loading" | "ok" | "error";
  hasSnapshot?: boolean;
} = {}) {
  const onConnect = vi.fn();
  render(
    <V2Provider>
      <PnlScreen
        theme={FINANCE_THEME}
        isConnected={opts.isConnected ?? true}
        summary={
          opts.summary ?? {
            unrealizedUsd: null,
            realizedUsd: null,
            totalUsd: null
          }
        }
        costBasis={opts.costBasis ?? []}
        history={opts.history ?? []}
        historyStatus={opts.historyStatus ?? "ok"}
        historySourceFillCount={opts.historySourceFillCount ?? (opts.history?.length ?? 0)}
        historyOldestFillTimeMs={
          opts.historyOldestFillTimeMs !== undefined
            ? opts.historyOldestFillTimeMs
            : null
        }
        holdingsCount={opts.holdingsCount ?? 0}
        holdingsStatus={opts.holdingsStatus ?? "ok"}
        hasSnapshot={opts.hasSnapshot ?? false}
        onConnect={onConnect}
      />
    </V2Provider>
  );
  return { onConnect };
}

const HISTORY: V2PnlHistoryRow[] = [
  {
    id: "recent",
    time: new Date(Date.now() - HOUR).toISOString(),
    type: "in",
    asset: "ETH",
    qty: "1",
    usd: 3000,
    txUrl: "https://etherscan.io/tx/0x1"
  },
  {
    id: "old",
    time: new Date(Date.now() - 10 * 24 * HOUR).toISOString(),
    type: "out",
    asset: "USDC",
    qty: "5",
    usd: -5
  }
];

describe("PnlScreen views", () => {
  afterEach(() => cleanup());

  it("disconnected shows Connect CTA", () => {
    const { onConnect } = renderPnl({ isConnected: false });
    fireEvent.click(screen.getByTestId("v2-pnl-connect"));
    expect(onConnect).toHaveBeenCalled();
  });

  it("globally empty wallet shows No PnL history yet", () => {
    renderPnl({});
    expect(screen.getByTestId("v2-pnl-empty").textContent).toBe(
      "No PnL history yet."
    );
  });

  it("holdings without snapshot keep unrealized as em dash; empty history realized is $0.00", () => {
    renderPnl({ holdingsCount: 1 });
    const summary = screen.getByTestId("v2-pnl-summary").textContent || "";
    expect(summary).toMatch(/—/);
    expect(summary).toMatch(/\$0\.00/);
    expect(summary).toMatch(/no recorded cost basis/);
  });

  it("summary shows signed values and marks losses", () => {
    const t0 = Date.parse("2026-12-18T00:00:00.000Z");
    renderPnl({
      holdingsCount: 2,
      hasSnapshot: true,
      summary: { unrealizedUsd: 12.5, realizedUsd: null, totalUsd: null },
      history: [
        {
          id: "r1",
          time: new Date(t0).toISOString(),
          type: "swap",
          asset: "ETH",
          qty: "1",
          usd: 10,
          closedPnlUsd: -3
        }
      ],
      historySourceFillCount: 1,
      historyOldestFillTimeMs: t0
    });
    const text = screen.getByTestId("v2-pnl-summary").textContent || "";
    expect(text).toMatch(/\+\$12\.50/);
    expect(text).toMatch(/-\$3\.00/);
  });

  it("cost basis lists rows with snapshot source line and unknown avg cost dash", () => {
    renderPnl({
      holdingsCount: 2,
      costBasis: [
        {
          symbol: "ETH",
          chainId: 1,
          chainLabel: "Ethereum",
          qty: "1",
          avgCostUsd: 2500,
          markUsd: 3000,
          unrealizedUsd: 500,
          basisFromSnapshot: true
        },
        {
          symbol: "USDC",
          chainId: 42161,
          chainLabel: "Arbitrum One",
          qty: "10",
          avgCostUsd: null,
          markUsd: null,
          unrealizedUsd: null
        }
      ]
    });
    fireEvent.click(screen.getByTestId("v2-pnl-view-basis"));
    const basis = screen.getByTestId("v2-pnl-basis");
    expect(basis.textContent).toMatch(/ETH/);
    expect(basis.textContent).toMatch(/Ethereum/);
    expect(basis.textContent).toMatch(/Arbitrum One/);
    expect(basis.textContent).toMatch(
      /Basis from on-platform fills and recorded snapshots\./
    );
    expect(basis.textContent).toMatch(/avg —/);
  });

  it("cost basis empty copy when there are no rows but history exists", () => {
    renderPnl({ history: HISTORY });
    fireEvent.click(screen.getByTestId("v2-pnl-view-basis"));
    expect(screen.getByTestId("v2-pnl-basis").textContent).toBe(
      "No cost basis rows yet."
    );
  });

  it("history renders recorded rows with tx link and period chips filter them", () => {
    renderPnl({ history: HISTORY });
    fireEvent.click(screen.getByTestId("v2-pnl-view-history"));
    let list = screen.getByTestId("v2-pnl-history");
    expect(list.textContent).toMatch(/in · ETH/);
    expect(list.textContent).toMatch(/out · USDC/);
    expect(list.querySelector("a")?.getAttribute("href")).toBe(
      "https://etherscan.io/tx/0x1"
    );
    fireEvent.click(screen.getByText("24h"));
    list = screen.getByTestId("v2-pnl-history");
    expect(list.textContent).toMatch(/in · ETH/);
    expect(list.textContent).not.toMatch(/out · USDC/);
    fireEvent.click(screen.getByText("All"));
    expect(screen.getByTestId("v2-pnl-history").textContent).toMatch(
      /out · USDC/
    );
  });

  it("history with no rows says No ledger rows yet", () => {
    renderPnl({ holdingsCount: 1 });
    fireEvent.click(screen.getByTestId("v2-pnl-view-history"));
    expect(screen.getByTestId("v2-pnl-history").textContent).toBe(
      "No ledger rows yet."
    );
  });

  it("failed history source says History unavailable", () => {
    renderPnl({ holdingsCount: 1, historyStatus: "error" });
    fireEvent.click(screen.getByTestId("v2-pnl-view-history"));
    expect(screen.getByTestId("v2-pnl-history-error").textContent).toBe(
      "History unavailable."
    );
  });

  it("Holdings link is present", () => {
    renderPnl({ holdingsCount: 1 });
    fireEvent.click(screen.getByTestId("v2-pnl-to-holdings"));
    expect(screen.getByTestId("v2-pnl")).not.toBeNull();
  });

  it("cost basis shows avg cost and mark as unsigned prices, unrealized stays signed", () => {
    renderPnl({
      holdingsCount: 1,
      hasSnapshot: true,
      costBasis: [
        {
          symbol: "ETH",
          qty: "1",
          avgCostUsd: 1800,
          markUsd: 2000,
          unrealizedUsd: 200,
          basisFromSnapshot: true
        }
      ]
    });
    fireEvent.click(screen.getByTestId("v2-pnl-view-basis"));
    const text = screen.getByTestId("v2-pnl-basis").textContent || "";
    expect(text).toMatch(/avg \$1,800\.00 · mark \$2,000\.00/);
    expect(text).not.toMatch(/avg \+/);
    expect(text).not.toMatch(/mark \+/);
    expect(text).toMatch(/\+\$200\.00/);
  });

  it("while holdings are loading and nothing real is shown, PnL says Loading", () => {
    renderPnl({ holdingsStatus: "loading" });
    expect(screen.getByTestId("v2-pnl-loading").textContent).toBe("Loading…");
    expect(screen.queryByText("No PnL history yet.")).toBeNull();
  });

  it("while holdings are idle and nothing real is shown, PnL says Loading", () => {
    renderPnl({ holdingsStatus: "idle" });
    expect(screen.getByTestId("v2-pnl-loading").textContent).toBe("Loading…");
    expect(screen.queryByText("No PnL history yet.")).toBeNull();
  });

  it("loading holdings still show history rows when history already returned them", () => {
    renderPnl({
      holdingsStatus: "loading",
      history: [
        {
          id: "1",
          time: "2026-12-15T06:48:59.945Z",
          type: "in",
          asset: "HYPE",
          qty: "1",
          usd: 10
        }
      ]
    });
    expect(screen.queryByTestId("v2-pnl-loading")).toBeNull();
    expect(screen.queryByText("No PnL history yet.")).toBeNull();
    fireEvent.click(screen.getByTestId("v2-pnl-view-history"));
    expect(screen.getByTestId("v2-pnl-history").textContent).toMatch(/in · HYPE/);
  });

  it("failed holdings load does not say No PnL history yet and keeps the views", () => {
    renderPnl({ holdingsStatus: "error" });
    expect(screen.queryByText("No PnL history yet.")).toBeNull();
    expect(screen.getByTestId("v2-pnl-summary")).not.toBeNull();
    fireEvent.click(screen.getByTestId("v2-pnl-view-basis"));
    expect(screen.getByTestId("v2-pnl-basis").textContent).toBe(
      "Holdings unavailable."
    );
    expect(screen.queryByText("No cost basis rows yet.")).toBeNull();
    fireEvent.click(screen.getByTestId("v2-pnl-view-history"));
    expect(screen.getByTestId("v2-pnl-history").textContent).toBe(
      "No ledger rows yet."
    );
  });

  it("failed holdings load leaves History on its own loading and error states", () => {
    renderPnl({ holdingsStatus: "error", historyStatus: "loading" });
    fireEvent.click(screen.getByTestId("v2-pnl-view-history"));
    expect(screen.getByTestId("v2-pnl-history-loading").textContent).toBe(
      "Loading…"
    );
    cleanup();
    renderPnl({ holdingsStatus: "error", historyStatus: "error" });
    fireEvent.click(screen.getByTestId("v2-pnl-view-history"));
    expect(screen.getByTestId("v2-pnl-history-error").textContent).toBe(
      "History unavailable."
    );
    expect(screen.queryByText("No PnL history yet.")).toBeNull();
  });

  it("successful empty holdings does not claim empty while history is still loading", () => {
    renderPnl({ holdingsStatus: "ok", historyStatus: "loading" });
    expect(screen.queryByText("No PnL history yet.")).toBeNull();
    fireEvent.click(screen.getByTestId("v2-pnl-view-history"));
    expect(screen.getByTestId("v2-pnl-history-loading").textContent).toBe(
      "Loading…"
    );
  });

  it("failed holdings load still lists cost basis rows that exist", () => {
    renderPnl({
      holdingsStatus: "error",
      hasSnapshot: true,
      costBasis: [
        {
          symbol: "ETH",
          chainLabel: "Ethereum",
          qty: "1",
          avgCostUsd: 1800,
          markUsd: 2000,
          unrealizedUsd: 200,
          basisFromSnapshot: true
        }
      ]
    });
    fireEvent.click(screen.getByTestId("v2-pnl-view-basis"));
    const text = screen.getByTestId("v2-pnl-basis").textContent || "";
    expect(text).toMatch(/ETH/);
    expect(text).not.toMatch(/Holdings unavailable\./);
    expect(text).not.toMatch(/No cost basis rows yet\./);
  });

  it("while holdings are loading and history exists, empty cost basis says Loading", () => {
    renderPnl({
      holdingsStatus: "loading",
      history: [
        {
          id: "1",
          time: "2026-12-15T06:48:59.945Z",
          type: "in",
          asset: "HYPE",
          qty: "1",
          usd: 10
        }
      ]
    });
    fireEvent.click(screen.getByTestId("v2-pnl-view-basis"));
    expect(screen.getByTestId("v2-pnl-basis-loading").textContent).toBe(
      "Loading…"
    );
    expect(screen.queryByText("No cost basis rows yet.")).toBeNull();
  });

  it("while holdings are idle and history exists, empty cost basis says Loading", () => {
    renderPnl({
      holdingsStatus: "idle",
      history: [
        {
          id: "1",
          time: "2026-12-15T06:48:59.945Z",
          type: "in",
          asset: "HYPE",
          qty: "1",
          usd: 10
        }
      ]
    });
    fireEvent.click(screen.getByTestId("v2-pnl-view-basis"));
    expect(screen.getByTestId("v2-pnl-basis-loading").textContent).toBe(
      "Loading…"
    );
    expect(screen.queryByText("No cost basis rows yet.")).toBeNull();
  });
});


describe("PnlScreen 18 Dec review fixes", () => {
  afterEach(() => cleanup());

  it("empty successful history shows Realized $0.00 and explanation", () => {
    renderPnl({
      holdingsCount: 1,
      history: [],
      historyStatus: "ok",
      historySourceFillCount: 0,
      historyOldestFillTimeMs: null
    });
    const summary = screen.getByTestId("v2-pnl-summary").textContent || "";
    expect(summary).toMatch(/\$0\.00/);
    expect(summary).toMatch(/Realized is closed PnL from Hyperliquid fills/);
    expect(summary).toMatch(/no recorded cost basis/);
    expect(summary).toMatch(/Total is the known side only/);
  });

  it("2000-fill cap leaves Realized as em dash with cut-off explanation", () => {
    const now = Date.now();
    renderPnl({
      holdingsCount: 1,
      history: [
        {
          id: "1",
          time: new Date(now - 60_000).toISOString(),
          type: "swap",
          asset: "ETH",
          qty: "1",
          usd: 10,
          closedPnlUsd: 5
        }
      ],
      historySourceFillCount: 2000,
      historyOldestFillTimeMs: now - 60_000
    });
    const summary = screen.getByTestId("v2-pnl-summary").textContent || "";
    expect(summary).toMatch(/—/);
    expect(summary).not.toMatch(/\+\$5/);
    expect(summary).toMatch(/older Hyperliquid fills for this period are not included/);
  });

  it("history cap notice shows above rows for All when source is capped", () => {
    const now = Date.now();
    renderPnl({
      holdingsCount: 1,
      history: [
        {
          id: "1",
          time: new Date(now - 60_000).toISOString(),
          type: "in",
          asset: "ETH",
          qty: "1",
          usd: 10,
          closedPnlUsd: 1
        }
      ],
      historySourceFillCount: 2000,
      historyOldestFillTimeMs: now - 60_000
    });
    fireEvent.click(screen.getByTestId("v2-pnl-view-history"));
    expect(screen.getByTestId("v2-pnl-history-cap").textContent).toBe(
      "Showing the latest 2000 fills. Older fills are not shown."
    );
  });

  it("history times render in HKT", () => {
    renderPnl({
      holdingsCount: 1,
      history: [
        {
          id: "1",
          time: "2026-12-18T01:17:51.053Z",
          type: "in",
          asset: "ETH",
          qty: "1",
          usd: 10,
          closedPnlUsd: 0
        }
      ],
      historySourceFillCount: 1,
      historyOldestFillTimeMs: Date.parse("2026-12-18T01:17:51.053Z")
    });
    fireEvent.click(screen.getByTestId("v2-pnl-view-history"));
    expect(screen.getByTestId("v2-pnl-history").textContent).toMatch(
      /18 Dec 2026, 09:17:51 HKT/
    );
    expect(screen.getByTestId("v2-pnl-history").textContent).not.toMatch(
      /2026-12-18T01:17:51/
    );
  });

  it("failed history source keeps History unavailable and realized explanation", () => {
    renderPnl({
      holdingsCount: 1,
      history: [],
      historyStatus: "error",
      historySourceFillCount: 0
    });
    fireEvent.click(screen.getByTestId("v2-pnl-view-history"));
    expect(screen.getByTestId("v2-pnl-history-error").textContent).toBe(
      "History unavailable."
    );
    fireEvent.click(screen.getByTestId("v2-pnl-view-summary"));
    expect(screen.getByTestId("v2-pnl-summary-explain").textContent).toMatch(
      /Realized is — because history is unavailable/
    );
  });
});
