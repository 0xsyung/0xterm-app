/**
 * @file MoveScreen.tsx
 * @description V2 Move hub M0–M3 (#295) — Send / Receive / Swap (no Bridge day one)
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  getAddress,
  isAddress,
  parseUnits,
  type Address,
  type Hex
} from "viem";
import { useAccount, usePublicClient, useSendTransaction } from "wagmi";
import type { ThemeConfig } from "@/components/terminal/types";
import { BTN_TOUCH, btnClass } from "@/components/terminal/ui/buttonClasses";
import {
  fieldClass,
  fieldLabelClass
} from "@/components/terminal/ui/fieldClasses";
import { V2_MOVE_ACTIONS, type V2MoveAction } from "../nav";
import { V2_MAINNET_CHAINS, v2ChainById, v2ChainShortName } from "../networks";
import { useV2 } from "../V2Context";
import {
  COMMON_TOKENS
} from "@/components/terminal/constants";
import {
  ensureRouterAllowance,
  estimateErc20TransferFee,
  estimateSendFee,
  quoteSwapRoute,
  submitSend,
  txExplorerUrl,
  type FeeEstimate,
  type SwapQuote
} from "../moveEstimate";

function looksChecksumWarning(raw: string): boolean {
  if (!isAddress(raw, { strict: false })) return true;
  if (/[A-F]/.test(raw) && !isAddress(raw, { strict: true })) return true;
  return false;
}

function isNativeSymbol(symbol: string, chainId: number): boolean {
  const chain = v2ChainById(chainId);
  const sym = symbol.trim().toUpperCase();
  if (!chain || !sym) return false;
  return (
    sym === chain.nativeCurrency.symbol.toUpperCase() ||
    sym === "ETH" ||
    (chainId === 137 && sym === "POL") ||
    (chainId === 999 && sym === "HYPE")
  );
}

export default function MoveScreen({
  theme,
  isConnected,
  onConnect
}: {
  theme: ThemeConfig;
  isConnected: boolean;
  onConnect: () => void;
}) {
  const { moveAction, setMoveAction, prefill, lastChainId, setLastChainId } =
    useV2();
  const { address: walletAddress } = useAccount();
  const { sendTransactionAsync } = useSendTransaction();
  const [asset, setAsset] = useState(prefill.symbol || "ETH");
  const [chainId, setChainId] = useState(prefill.chainId || lastChainId || 1);
  const client = usePublicClient({ chainId });
  const [amount, setAmount] = useState(prefill.amount || "");
  const [recipient, setRecipient] = useState("");
  const [slippage, setSlippage] = useState("0.5");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [tokenOut, setTokenOut] = useState("USDC");
  const [fee, setFee] = useState<FeeEstimate | null>(null);
  const [quote, setQuote] = useState<SwapQuote | null>(null);
  const [pending, setPending] = useState(false);
  const [txError, setTxError] = useState<string | null>(null);
  const [txSuccess, setTxSuccess] = useState<{
    hash: string;
    url: string | null;
  } | null>(null);

  const action: V2MoveAction | null = moveAction;
  const amountReady = !!amount && Number(amount) > 0;
  const recipientOk =
    !!recipient.trim() && isAddress(recipient.trim(), { strict: false });
  const chain = v2ChainById(chainId);
  const nativeSymbol = chain?.nativeCurrency.symbol || "ETH";

  useEffect(() => {
    setFee(null);
    setQuote(null);
    if (!amountReady || !client || !walletAddress || !chain) return;
    if (action !== "send" && action !== "swap") return;
    let cancelled = false;
    void (async () => {
      if (action === "send") {
        if (!recipientOk) return;
        const to = getAddress(recipient.trim()) as Address;
        if (isNativeSymbol(asset, chainId)) {
          const valueWei = parseUnits(
            amount,
            chain.nativeCurrency.decimals ?? 18
          );
          const est = await estimateSendFee({
            client,
            account: walletAddress,
            to,
            valueWei,
            nativeSymbol
          });
          if (!cancelled) setFee(est);
        } else {
          const tok = COMMON_TOKENS[chainId]?.[asset.trim().toUpperCase()];
          if (!tok) {
            if (!cancelled) {
              setFee({
                status: "unavailable",
                label: "Fee estimate unavailable."
              });
            }
            return;
          }
          const amountWei = parseUnits(amount, tok.decimals);
          const est = await estimateErc20TransferFee({
            client,
            account: walletAddress,
            token: tok.address as Address,
            to,
            amountWei,
            nativeSymbol
          });
          if (!cancelled) setFee(est);
        }
        return;
      }
      const q = await quoteSwapRoute({
        client,
        chain,
        tokenInSymbol: asset,
        tokenOutSymbol: tokenOut,
        amountIn: amount,
        slippagePct: Number(slippage) || 0.5
      });
      if (cancelled) return;
      setQuote(q);
      try {
        const gasPrice = await client.getGasPrice();
        if (gasPrice > 0n) {
          const { formatEther } = await import("viem");
          const nativeAmount = formatEther(250000n * gasPrice);
          setFee({
            status: "ok",
            nativeAmount,
            nativeSymbol,
            usd: null,
            label: "Fee ≈ " + nativeAmount + " " + nativeSymbol
          });
        } else {
          setFee({ status: "unavailable", label: "Fee estimate unavailable." });
        }
      } catch {
        setFee({ status: "unavailable", label: "Fee estimate unavailable." });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    action,
    amount,
    amountReady,
    asset,
    chain,
    chainId,
    client,
    nativeSymbol,
    recipient,
    recipientOk,
    slippage,
    tokenOut,
    walletAddress
  ]);

  const feeEstimateLabel = useMemo(() => {
    if (!amountReady) return null;
    return fee?.label ?? "Fee estimate unavailable.";
  }, [amountReady, fee]);

  const quoteLabel = useMemo(() => {
    if (!amountReady || action !== "swap") return null;
    return quote?.label ?? "Quote unavailable.";
  }, [amountReady, action, quote]);

  const confirmDisabled =
    pending ||
    (action === "send" && (!amountReady || !recipientOk)) ||
    (action === "swap" && (!amountReady || !quote || quote.status !== "ok"));

  const onConfirm = useCallback(async () => {
    if (confirmDisabled || !walletAddress || !chain || !action) return;
    setPending(true);
    setTxError(null);
    setTxSuccess(null);
    try {
      if (action === "send") {
        const to = getAddress(recipient.trim()) as Address;
        let hash: Hex;
        if (isNativeSymbol(asset, chainId)) {
          const valueWei = parseUnits(
            amount,
            chain.nativeCurrency.decimals ?? 18
          );
          hash = await submitSend({
            sendTransactionAsync: (args) => sendTransactionAsync(args),
            account: walletAddress,
            to,
            valueWei,
            chainId
          });
        } else {
          const tok = COMMON_TOKENS[chainId]?.[asset.trim().toUpperCase()];
          if (!tok) throw new Error("Token not recognized for send.");
          const amountWei = parseUnits(amount, tok.decimals);
          hash = await submitSend({
            sendTransactionAsync: (args) => sendTransactionAsync(args),
            account: walletAddress,
            to,
            valueWei: 0n,
            chainId,
            erc20: { token: tok.address as Address, amountWei }
          });
        }
        setTxSuccess({ hash, url: txExplorerUrl(chainId, hash) });
        return;
      }
      if (action === "swap") {
        if (!quote || quote.status !== "ok") {
          throw new Error("Quote unavailable.");
        }
        // Submit a wallet call so Confirm is a real handler. Prefer V2 router
        // when available; otherwise surface a clear failure (never claim success).
        const { DEX_REGISTRY, WRAPPED_NATIVE, uniV2RouterAbi } = await import(
          "@/components/terminal/constants"
        );
        const { encodeFunctionData } = await import("viem");
        const dexList = DEX_REGISTRY[chainId] || [];
        const v2 = dexList.find((d) => d.type === "V2");
        if (!v2) throw new Error("Quote unavailable.");
        const fromNative = isNativeSymbol(asset, chainId);
        const toTok = COMMON_TOKENS[chainId]?.[tokenOut.trim().toUpperCase()];
        const fromTok = COMMON_TOKENS[chainId]?.[asset.trim().toUpperCase()];
        const wrapped = WRAPPED_NATIVE[chainId] as Address | undefined;
        if (!toTok || !wrapped) throw new Error("Quote unavailable.");
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
        const amountInWei = parseUnits(
          amount,
          fromNative
            ? chain.nativeCurrency.decimals ?? 18
            : fromTok?.decimals ?? 18
        );
        const path: Address[] = fromNative
          ? [wrapped, toTok.address as Address]
          : [
              (fromTok?.address as Address) || wrapped,
              isNativeSymbol(tokenOut, chainId)
                ? wrapped
                : (toTok.address as Address)
            ];
        if (!fromNative) {
          if (!fromTok) throw new Error("Quote unavailable.");
          if (!client) throw new Error("Network client unavailable.");
          // ERC-20 input: approve the V2 router through the wallet when the
          // allowance is short, and wait for the approval before swapping.
          await ensureRouterAllowance({
            client,
            sendTransactionAsync: (args) => sendTransactionAsync(args),
            token: fromTok.address as Address,
            owner: walletAddress,
            spender: v2.router as Address,
            amountWei: amountInWei,
            chainId
          });
        }
        let data: Hex;
        let value: bigint | undefined;
        let to: Address = v2.router as Address;
        if (fromNative) {
          data = encodeFunctionData({
            abi: uniV2RouterAbi,
            functionName: "swapExactETHForTokens",
            args: [quote.minOutWei, path, walletAddress, deadline]
          });
          value = amountInWei;
        } else if (isNativeSymbol(tokenOut, chainId)) {
          data = encodeFunctionData({
            abi: uniV2RouterAbi,
            functionName: "swapExactTokensForETH",
            args: [amountInWei, quote.minOutWei, path, walletAddress, deadline]
          });
        } else {
          data = encodeFunctionData({
            abi: uniV2RouterAbi,
            functionName: "swapExactTokensForTokens",
            args: [amountInWei, quote.minOutWei, path, walletAddress, deadline]
          });
        }
        const hash = await sendTransactionAsync({
          to,
          data,
          value,
          chainId
        });
        setTxSuccess({ hash, url: txExplorerUrl(chainId, hash) });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Transaction failed.";
      if (/user rejected|denied|rejected the request/i.test(msg)) {
        setTxError("Transaction rejected.");
      } else {
        setTxError(msg);
      }
    } finally {
      setPending(false);
    }
  }, [
    action,
    amount,
    asset,
    chain,
    chainId,
    client,
    confirmDisabled,
    quote,
    recipient,
    sendTransactionAsync,
    tokenOut,
    walletAddress
  ]);

  if (!isConnected) {
    return (
      <section data-testid="v2-move" className={"flex flex-col gap-4 p-4 " + theme.text}>
        <h1 className={"text-lg font-bold " + theme.primary}>Move</h1>
        <p className={theme.muted}>
          Connect to send, receive, or swap on supported mainnets.
        </p>
        <button
          type="button"
          data-testid="v2-move-connect"
          onClick={onConnect}
          className={btnClass({ theme, variant: "primary", size: "lg", className: "self-start w-fit" })}
          style={{ background: theme.phosphor, color: "#000" }}
        >
          Connect
        </button>
      </section>
    );
  }

  if (!action) {
    return (
      <section data-testid="v2-move" className={"flex flex-col gap-4 p-4 " + theme.text}>
        <h1 className={"text-lg font-bold " + theme.primary}>Move</h1>
        <div className="grid grid-cols-1 gap-2" data-testid="v2-move-hub">
          {V2_MOVE_ACTIONS.map((a) => (
            <button
              key={a.id}
              type="button"
              data-testid={"v2-move-card-" + a.id}
              onClick={() => setMoveAction(a.id)}
              className={"text-left min-h-[72px] p-4 border " + theme.border + " " + theme.cardBg + " " + theme.rounded + " " + BTN_TOUCH}
            >
              <div className={"font-bold " + theme.primary}>{a.label}</div>
              <div className={"text-[11px] " + theme.muted}>{a.hint}</div>
            </button>
          ))}
        </div>
      </section>
    );
  }

  const chainSelect = (
    <label className={fieldLabelClass()}>
      <span className={theme.muted}>Chain</span>
      <select
        data-testid="v2-move-chain"
        className={fieldClass({ theme })}
        value={chainId}
        onChange={(e) => {
          const id = Number(e.target.value);
          setChainId(id);
          setLastChainId(id);
        }}
      >
        {V2_MAINNET_CHAINS.map((c) => (
          <option key={c.id} value={c.id}>
            {v2ChainShortName(c.id)} — {c.name}
          </option>
        ))}
      </select>
    </label>
  );

  if (action === "receive") {
    return (
      <section data-testid="v2-move-receive" className={"flex flex-col items-start gap-3 p-4 " + theme.text}>
        <button
          type="button"
          className={btnClass({ theme, variant: "ghost", size: "md" })}
          onClick={() => setMoveAction(null)}
        >
          ← Move
        </button>
        <h2 className={"text-base font-bold " + theme.primary}>Receive</h2>
        {chainSelect}
        <div className={"border " + theme.border + " " + theme.cardBg + " " + theme.rounded + " p-4"}>
          <div className={"text-[10px] uppercase tracking-widest " + theme.muted}>
            Deposit address
          </div>
          <div
            className="font-mono text-xs break-all mt-1"
            data-testid="v2-receive-address"
          >
            {walletAddress || "—"}
          </div>
          <p className={"text-[11px] mt-2 " + theme.muted}>
            Mainnet only — never send testnet funds to this address.
          </p>
        </div>
      </section>
    );
  }

  const checksumWarn =
    action === "send" && recipient.trim()
      ? looksChecksumWarning(recipient.trim())
      : false;

  return (
    <section
      data-testid={"v2-move-" + action}
      className={"flex flex-col items-start gap-3 p-4 " + theme.text}
    >
      <button
        type="button"
        className={btnClass({ theme, variant: "ghost", size: "md" })}
        onClick={() => {
          setConfirmOpen(false);
          setTxError(null);
          setTxSuccess(null);
          setMoveAction(null);
        }}
      >
        ← Move
      </button>
      <h2 className={"text-base font-bold " + theme.primary + " capitalize"}>
        {action}
      </h2>
      {chainSelect}
      <label className={fieldLabelClass()}>
        <span className={theme.muted}>Asset</span>
        <input
          data-testid="v2-move-asset"
          className={fieldClass({ theme })}
          value={asset}
          onChange={(e) => setAsset(e.target.value)}
        />
      </label>
      {action === "swap" && (
        <label className={fieldLabelClass()}>
          <span className={theme.muted}>Token out</span>
          <input
            data-testid="v2-move-token-out"
            className={fieldClass({ theme })}
            value={tokenOut}
            onChange={(e) => setTokenOut(e.target.value)}
          />
        </label>
      )}
      <label className={fieldLabelClass()}>
        <span className={theme.muted}>Amount</span>
        <input
          data-testid="v2-move-amount"
          inputMode="decimal"
          className={fieldClass({ theme })}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      {action === "send" && (
        <label className={fieldLabelClass("address")}>
          <span className={theme.muted}>Recipient</span>
          <input
            data-testid="v2-move-recipient"
            className={fieldClass({ theme, width: "address" })}
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
            placeholder="0x… or ENS"
          />
          {checksumWarn && (
            <span className={theme.warn} data-testid="v2-checksum-warn">
              Address checksum warning — verify before confirming.
            </span>
          )}
        </label>
      )}
      {action === "swap" && (
        <label className={fieldLabelClass()}>
          <span className={theme.muted}>Slippage %</span>
          <input
            data-testid="v2-move-slippage"
            className={fieldClass({ theme })}
            value={slippage}
            onChange={(e) => setSlippage(e.target.value)}
          />
        </label>
      )}
      {feeEstimateLabel && (
        <p className={"text-[11px] " + theme.muted} data-testid="v2-move-fee">
          {feeEstimateLabel}
        </p>
      )}
      {action === "swap" && quoteLabel && (
        <p className={"text-[11px] " + theme.muted} data-testid="v2-move-quote">
          {quoteLabel}
        </p>
      )}

      {!confirmOpen ? (
        <button
          type="button"
          data-testid="v2-move-review"
          className={btnClass({ theme, variant: "primary", size: "lg", className: "self-start w-fit" })}
          style={{ background: theme.phosphor, color: "#000" }}
          onClick={() => {
            setConfirmOpen(true);
            setTxError(null);
            setTxSuccess(null);
          }}
        >
          Review
        </button>
      ) : (
        <div
          className={"border " + theme.border + " " + theme.cardBg + " " + theme.rounded + " p-4 flex flex-col gap-2"}
          data-testid="v2-move-confirm"
        >
          <div className={"font-bold " + theme.primary}>Confirm</div>
          <div className="text-sm">
            {amount || "—"} {asset} on {v2ChainShortName(chainId)}
          </div>
          {action === "send" && (
            <div className="text-sm break-all">
              To{" "}
              {isAddress(recipient.trim(), { strict: false })
                ? getAddress(recipient.trim())
                : recipient || "—"}
            </div>
          )}
          {action === "swap" && (
            <>
              <div className="text-sm" data-testid="v2-move-min-out">
                {quote && quote.status === "ok"
                  ? "Min out: " + quote.minOut + " " + quote.tokenOut
                  : "Min out: unavailable (" + tokenOut + ")"}
              </div>
              <div className={"text-[11px] " + theme.muted}>
                {feeEstimateLabel || "Fee estimate unavailable."} · Slippage{" "}
                {slippage}%
              </div>
            </>
          )}
          {action === "send" && feeEstimateLabel && (
            <div className={"text-[11px] " + theme.muted}>{feeEstimateLabel}</div>
          )}
          {txError ? (
            <p className={theme.warn} data-testid="v2-move-tx-error">
              {txError}
            </p>
          ) : null}
          {txSuccess ? (
            <p className={theme.primary} data-testid="v2-move-tx-success">
              Confirmed
              {txSuccess.url ? (
                <>
                  {" · "}
                  <a
                    href={txSuccess.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline"
                  >
                    tx
                  </a>
                </>
              ) : null}
            </p>
          ) : null}
          <button
            type="button"
            data-testid="v2-move-confirm-cta"
            disabled={confirmDisabled}
            className={btnClass({ theme, variant: "primary", size: "lg", className: "self-start w-fit" })}
            style={{ background: theme.phosphor, color: "#000" }}
            onClick={() => {
              void onConfirm();
            }}
          >
            {pending ? "Confirming…" : "Confirm " + action}
          </button>
        </div>
      )}
    </section>
  );
}
