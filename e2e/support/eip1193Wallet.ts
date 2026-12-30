/**
 * @file eip1193Wallet.ts
 * @description Playwright-only EIP-1193 / EIP-6963 MetaMask-compatible testnet wallet bridge.
 * Private keys stay strictly inside the Playwright Node process (never exposed to page JS)
 * and broadcasting is hard-restricted to V2 testnets so mainnet transactions are impossible.
 */
import type { Page } from "@playwright/test";
import {
  createPublicClient,
  createWalletClient,
  fallback,
  http,
  numberToHex,
  type Address,
  type Chain,
  type Hex
} from "viem";
import {
  arbitrumSepolia,
  baseSepolia,
  hyperliquidEvmTestnet,
  optimismSepolia,
  polygonAmoy,
  sepolia
} from "viem/chains";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const TESTNET_CHAINS: Record<number, { chain: Chain; rpcs: string[] }> = {
  [sepolia.id]: {
    chain: sepolia,
    rpcs: [
      process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com",
      "https://11155111.rpc.thirdweb.com"
    ]
  },
  [arbitrumSepolia.id]: {
    chain: arbitrumSepolia,
    rpcs: ["https://sepolia-rollup.arbitrum.io/rpc"]
  },
  [baseSepolia.id]: {
    chain: baseSepolia,
    rpcs: ["https://sepolia.base.org"]
  },
  [polygonAmoy.id]: {
    chain: polygonAmoy,
    rpcs: [
      "https://polygon-amoy-bor-rpc.publicnode.com",
      "https://polygon-amoy.drpc.org"
    ]
  },
  [optimismSepolia.id]: {
    chain: optimismSepolia,
    rpcs: ["https://sepolia.optimism.io"]
  },
  [hyperliquidEvmTestnet.id]: {
    chain: hyperliquidEvmTestnet,
    rpcs: ["https://rpc.hyperliquid-testnet.xyz/evm"]
  }
};

export type InjectedTestnetWallet = {
  address: Address;
  isEphemeral: boolean;
  getChainId: () => number;
  getPublicClient: (chainId?: number) => ReturnType<typeof createPublicClient>;
  getBroadcastedHashes: () => Hex[];
};

function makeTransport(chainId: number) {
  const entry = TESTNET_CHAINS[chainId];
  if (!entry) throw new Error(`Unsupported testnet chainId: ${chainId}`);
  return fallback(entry.rpcs.map((u) => http(u)));
}

function parseHexOrNumber(val: unknown): bigint | undefined {
  if (val == null || val === "") return undefined;
  if (typeof val === "bigint") return val;
  if (typeof val === "number") return BigInt(val);
  if (typeof val === "string") return BigInt(val);
  return undefined;
}

/**
 * Attach an EIP-1193 + EIP-6963 (io.metamask) provider to `page` backed by a
 * Node-side viem account restricted strictly to V2 testnets.
 */
export async function attachTestnetWallet(
  page: Page,
  opts?: {
    privateKey?: Hex;
    initialChainId?: number;
  }
): Promise<InjectedTestnetWallet> {
  const rawKey = (opts?.privateKey || process.env.TESTNET_PRIVATE_KEY || "").trim();
  const isEphemeral = !rawKey;
  const key = (rawKey
    ? rawKey.startsWith("0x")
      ? rawKey
      : `0x${rawKey}`
    : generatePrivateKey()) as Hex;

  const account = privateKeyToAccount(key);
  let currentChainId = opts?.initialChainId ?? sepolia.id;
  if (!TESTNET_CHAINS[currentChainId]) {
    throw new Error(`Initial chainId ${currentChainId} is not an allowed V2 testnet.`);
  }

  const broadcastedHashes: Hex[] = [];
  const publicClients = new Map<number, ReturnType<typeof createPublicClient>>();

  const getPublicClient = (chainId: number = currentChainId) => {
    const entry = TESTNET_CHAINS[chainId];
    if (!entry) throw new Error(`Refusing RPC on non-testnet chain ${chainId}`);
    let client = publicClients.get(chainId);
    if (!client) {
      client = createPublicClient({
        chain: entry.chain,
        transport: makeTransport(chainId)
      });
      publicClients.set(chainId, client);
    }
    return client;
  };

  await page.exposeFunction(
    "__e2eTestnetWalletRpc",
    async (method: string, params: unknown[] = []) => {
      switch (method) {
        case "eth_requestAccounts":
        case "eth_accounts":
          return [account.address];

        case "eth_chainId":
          return numberToHex(currentChainId);

        case "net_version":
          return String(currentChainId);

        case "wallet_requestPermissions":
          return [
            {
              parentCapability: "eth_accounts",
              caveats: [{ type: "restrictReturnedAccounts", value: [account.address] }]
            }
          ];

        case "wallet_getPermissions":
          return [{ parentCapability: "eth_accounts" }];

        case "wallet_revokePermissions":
          return null;

        case "wallet_addEthereumChain": {
          const cfg = params[0] as { chainId?: string } | undefined;
          const target = cfg?.chainId ? Number(BigInt(cfg.chainId)) : NaN;
          if (!TESTNET_CHAINS[target]) {
            throw new Error(`Refusing to add non-testnet chain ${target}`);
          }
          return null;
        }

        case "wallet_switchEthereumChain": {
          const cfg = params[0] as { chainId?: string } | undefined;
          const target = cfg?.chainId ? Number(BigInt(cfg.chainId)) : NaN;
          if (!TESTNET_CHAINS[target]) {
            const err = new Error(
              `Testnet harness refused switch to non-testnet chain ${target}`
            ) as Error & { code?: number };
            err.code = 4902;
            throw err;
          }
          currentChainId = target;
          return null;
        }

        case "personal_sign": {
          const [msgHexOrStr] = params as [string, string?];
          const isHex = typeof msgHexOrStr === "string" && /^0x[0-9a-fA-F]*$/.test(msgHexOrStr);
          return account.signMessage({
            message: isHex ? { raw: msgHexOrStr as Hex } : String(msgHexOrStr ?? "")
          });
        }

        case "eth_signTypedData_v4": {
          const [, rawJson] = params as [string, string];
          const typed = typeof rawJson === "string" ? JSON.parse(rawJson) : rawJson;
          return account.signTypedData(typed);
        }

        case "eth_sendTransaction": {
          const entry = TESTNET_CHAINS[currentChainId];
          if (!entry) {
            throw new Error(
              `Safety block: refusing eth_sendTransaction on non-testnet chain ${currentChainId}`
            );
          }
          const tx = (params[0] || {}) as {
            chainId?: string | number;
            to?: Address;
            value?: string;
            data?: Hex;
            gas?: string;
            gasPrice?: string;
            maxFeePerGas?: string;
            maxPriorityFeePerGas?: string;
            nonce?: string;
          };
          if (tx.chainId != null) {
            const requestedChainId = Number(BigInt(tx.chainId));
            if (requestedChainId !== currentChainId) {
              throw new Error(
                `Chain mismatch in eth_sendTransaction: tx.chainId=${requestedChainId}, provider chainId=${currentChainId}`
              );
            }
          }
          const walletClient = createWalletClient({
            account,
            chain: entry.chain,
            transport: makeTransport(currentChainId)
          });
          const hash = await walletClient.sendTransaction({
            account,
            chain: entry.chain,
            to: tx.to,
            value: parseHexOrNumber(tx.value),
            data: tx.data,
            gas: parseHexOrNumber(tx.gas),
            ...(tx.maxFeePerGas
              ? {
                  maxFeePerGas: parseHexOrNumber(tx.maxFeePerGas),
                  maxPriorityFeePerGas: parseHexOrNumber(tx.maxPriorityFeePerGas)
                }
              : tx.gasPrice
                ? { gasPrice: parseHexOrNumber(tx.gasPrice) }
                : {}),
            ...(tx.nonce != null ? { nonce: Number(BigInt(tx.nonce)) } : {})
          });
          broadcastedHashes.push(hash);
          return hash;
        }

        default: {
          const client = getPublicClient(currentChainId);
          return client.request({
            method: method as never,
            params: params as never
          });
        }
      }
    }
  );

  await page.addInitScript(
    ({ initialHexChainId }: { initialHexChainId: string }) => {
      type Listener = (...args: unknown[]) => void;
      const listeners = new Map<string, Set<Listener>>();
      let chainIdHex = initialHexChainId;

      const emit = (event: string, ...args: unknown[]) => {
        const set = listeners.get(event);
        if (!set) return;
        for (const fn of Array.from(set)) {
          try {
            fn(...args);
          } catch {
            // ignore listener error
          }
        }
      };

      const provider = {
        isMetaMask: true,
        isConnected: () => true,
        get chainId() {
          return chainIdHex;
        },
        on(event: string, fn: Listener) {
          if (!listeners.has(event)) listeners.set(event, new Set());
          listeners.get(event)!.add(fn);
          return provider;
        },
        addListener(event: string, fn: Listener) {
          return provider.on(event, fn);
        },
        once(event: string, fn: Listener) {
          const wrapped: Listener = (...args) => {
            provider.removeListener(event, wrapped);
            fn(...args);
          };
          return provider.on(event, wrapped);
        },
        removeListener(event: string, fn: Listener) {
          listeners.get(event)?.delete(fn);
          return provider;
        },
        off(event: string, fn: Listener) {
          return provider.removeListener(event, fn);
        },
        async request({
          method,
          params
        }: {
          method: string;
          params?: unknown[];
        }) {
          const rpc = (
            window as unknown as {
              __e2eTestnetWalletRpc: (m: string, p?: unknown[]) => Promise<unknown>;
            }
          ).__e2eTestnetWalletRpc;
          const result = await rpc(method, params ?? []);
          if (method === "eth_requestAccounts" && Array.isArray(result)) {
            emit("connect", { chainId: chainIdHex });
            emit("accountsChanged", result);
          }
          if (
            method === "wallet_switchEthereumChain" &&
            params?.[0] &&
            typeof (params[0] as { chainId?: string }).chainId === "string"
          ) {
            chainIdHex = (params[0] as { chainId: string }).chainId;
            emit("chainChanged", chainIdHex);
          }
          return result;
        }
      };

      const iconSvg =
        "data:image/svg+xml;utf8," +
        encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#f6851b"/><text x="16" y="21" font-size="14" text-anchor="middle" fill="#fff" font-family="sans-serif">M</text></svg>'
        );

      const detail = Object.freeze({
        info: Object.freeze({
          uuid: "0xterm-e2e-metamask-testnet-provider",
          name: "MetaMask",
          icon: iconSvg,
          rdns: "io.metamask"
        }),
        provider
      });

      const announce = () => {
        window.dispatchEvent(
          new CustomEvent("eip6963:announceProvider", { detail })
        );
      };

      window.addEventListener("eip6963:requestProvider", announce);

      Object.defineProperty(window, "ethereum", {
        value: provider,
        configurable: true,
        writable: true
      });

      announce();
    },
    { initialHexChainId: numberToHex(currentChainId) }
  );

  return {
    address: account.address,
    isEphemeral,
    getChainId: () => currentChainId,
    getPublicClient,
    getBroadcastedHashes: () => [...broadcastedHashes]
  };
}
