/**
 * @file fetchV2Holdings.ts
 * @description Live V2 Holdings fetch via the terminal portfolio stack
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
import type { Address, Chain, PublicClient } from "viem";
import type { Config } from "wagmi";
import { getPublicClient } from "wagmi/actions";
import { fetchPortfolioHoldingsReport } from "@/components/terminal/portfolio";
import { mapPortfolioHoldingsToV2 } from "./holdings";
import {
  v2ChainIdsForMode,
  v2ChainsForMode,
  type V2NetworkMode
} from "./networks";
import type { V2HoldingRow } from "./screens/HoldingsScreen";

function portfolioDeps(config: Config) {
  return {
    getClient: (chain: Chain) => {
      const client = getPublicClient(config, { chainId: chain.id });
      if (!client) {
        throw new Error(`No public client configured for ${chain.name}`);
      }
      return client as PublicClient;
    }
  };
}

/**
 * Reuse the terminal portfolio fetcher; custom tokens stay out of scope day-one.
 * Scopes reads strictly to the active mode's chains (6 mainnets or 6 testnets).
 * A failed balance read on an active chain must not look like a successful empty
 * or partial wallet — retry once, then throw so the shell can show unavailable.
 */
export async function fetchV2Holdings(
  userAddress: Address,
  config: Config,
  mode: V2NetworkMode = "mainnet"
): Promise<V2HoldingRow[]> {
  const deps = portfolioDeps(config);
  const targetChains = v2ChainsForMode(mode);
  const targetIds = v2ChainIdsForMode(mode);
  const run = () =>
    fetchPortfolioHoldingsReport(
      userAddress,
      {},
      undefined,
      deps,
      "self",
      targetChains
    );

  let report = await run();
  const v2Failed = () =>
    report.failedChainIds.some((id) =>
      (targetIds as readonly number[]).includes(id)
    );

  if (v2Failed()) {
    report = await run();
  }
  if (v2Failed()) {
    const ids = report.failedChainIds
      .filter((id) => (targetIds as readonly number[]).includes(id))
      .join(",");
    throw new Error(`Holdings balance read failed for chain(s): ${ids}`);
  }
  return mapPortfolioHoldingsToV2(report.holdings, mode);
}
