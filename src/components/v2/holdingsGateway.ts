/**
 * @file holdingsGateway.ts
 * @description Lazy live-holdings loader so V2Shell stays import-light for unit tests
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
import type { Address } from "viem";
import type { Config } from "wagmi";
import type { V2NetworkMode } from "./networks";
import type { V2HoldingRow } from "./screens/HoldingsScreen";

export type V2HoldingsFetcher = (
  userAddress: Address,
  config: Config,
  mode?: V2NetworkMode
) => Promise<V2HoldingRow[]>;

let fetcher: V2HoldingsFetcher | null = null;

export function setV2HoldingsFetcher(next: V2HoldingsFetcher | null): void {
  fetcher = next;
}

/**
 * Load live holdings lazily so V2Shell tests can inject a stub via
 * setV2HoldingsFetcher (or vi.mock) while Next.js statically code-splits the
 * portfolio chunk for production static export.
 */
export async function loadV2Holdings(
  userAddress: Address,
  config: Config,
  mode: V2NetworkMode = "mainnet"
): Promise<V2HoldingRow[]> {
  if (!fetcher) {
    const mod = await import("./fetchV2Holdings");
    fetcher = mod.fetchV2Holdings;
  }
  return fetcher(userAddress, config, mode);
}
