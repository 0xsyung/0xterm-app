/**
 * @file MoveScreen.tsx
 * @description V2 Move hub M0–M3 (#295) — Send / Receive / Swap (no Bridge day one)
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  formatUnits,
  getAddress,
  isAddress,
  parseAbi,
  parseUnits,
  type Address,
  type Hex
} from "viem";
import {
  useAccount,
  usePublicClient,
  useSendTransaction,
  useSwitchChain
} from "wagmi";
import type { ThemeConfig } from "@/components/terminal/types";
import { BTN_TOUCH, btnClass } from "@/components/terminal/ui/buttonClasses";
import {
  fieldClass,
  fieldLabelClass
} from "@/components/terminal/ui/fieldClasses";
import { V2_MOVE_ACTIONS, type V2MoveAction } from "../nav";
import {
  isV2ChainForMode,
  v2ChainById,
  v2ChainsForMode,
  v2ChainShortName,
  v2DefaultChainIdForMode
} from "../networks";
import { useV2 } from "../V2Context";
import { findCommonToken } from "@/components/terminal/constants";
import {
  MAX_SLIPPAGE_PCT,
  ensureRouterAllowance,
  estimateErc20TransferFee,
  formatMoveTxError,
  isNativeSymbolForChain,
  loadNativePriceUsd,
  parseSlippagePct,
  resolveKnownToken,
  swapFeeFromGasPrice,
  estimateSendFee,
  quoteSwapRoute,
  submitSend,
  txExplorerUrl,
  type FeeEstimate,
  type SwapQuote
} from "../moveEstimate";

const ERC20_BALANCE_ABI = parseAbi([
  "function balanceOf(address owner) view returns (uint256)"
]);

function looksChecksumWarning(raw: string): boolean {
  if (!isAddress(raw, { strict: false })) return true;
  if (/[A-F]/.test(raw) && !isAddress(raw, { strict: true })) return true;
  return false;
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
  const {
    moveAction,
    setMoveAction,
    prefill,
    lastChainId,
    setLastChainId,
    networkMode
  } = useV2();
  const availableChains = useMemo(
    () => v2ChainsForMode(networkMode),
    [networkMode]
  );
  const { address: walletAddress, chainId: walletChainId } = useAccount();
  const { sendTransactionAsync } = useSendTransaction();
  const { switchChainAsync } = useSwitchChain();
  const candidateChainId = prefill.chainId || lastChainId;
  const initialChainId =
    candidateChainId && isV2ChainForMode(candidateChainId, networkMode)
      ? candidateChainId
      : v2DefaultChainIdForMode(networkMode);
  const [selectedChainId, setChainId] = useState(initialChainId);
  const chainId = isV2ChainForMode(selectedChainId, networkMode)
    ? selectedChainId
    : v2DefaultChainIdForMode(networkMode);
  const [asset, setAsset] = useState(
    prefill.symbol ||
      v2ChainById(initialChainId, networkMode)?.nativeCurrency.symbol ||
      "ETH"
  );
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
    confirmed: boolean;
  } | null>(null);
  const [feeLoading, setFeeLoading] = useState(false);
  // QR stored with the address it was generated for, so a QR is only shown
  // next to the address it belongs to.
  const [qr, setQr] = useState<{ address: string; url: string } | null>(null);
  const [balanceWei, setBalanceWei] = useState<bigint | null>(null);
  const [balanceKnown, setBalanceKnown] = useState(false);
  const [nativeBalanceWei, setNativeBalanceWei] = useState<bigint | null>(null);
  const amountOwnerRef = useRef<"send" | "swap" | null>(null);

  const action: V2MoveAction | null = moveAction;

  const invalidateConfirm = useCallback(() => {
    setConfirmOpen(false);
    setTxError(null);
    setTxSuccess(null);
  }, []);

  // Opening Send/Swap from the hub after the other action starts with an empty Amount.
  useEffect(() => {
    if (action === "send" || action === "swap") {
      if (amountOwnerRef.current && amountOwnerRef.current !== action) {
        setAmount("");
      }
      amountOwnerRef.current = action;
    }
  }, [action]);

  // Receive QR of the connected address only.
  useEffect(() => {
    let cancelled = false;
    if (!walletAddress) {
      setQr(null);
      return;
    }
    const address = walletAddress;
    void import("qrcode")
      .then((QR) =>
        QR.toDataURL(address, {
          width: 180,
          margin: 2,
          color: { dark: "#000000", light: "#ffffff" },
          errorCorrectionLevel: "M"
        })
      )
      .then((url) => {
        if (!cancelled) setQr({ address, url });
      })
      .catch(() => {
        if (!cancelled) setQr(null);
      });
    return () => {
      cancelled = true;
    };
  }, [walletAddress]);

  const amountReady = !!amount && Number(amount) > 0;
  const recipientOk =
    !!recipient.trim() && isAddress(recipient.trim(), { strict: false });
  const chain = v2ChainById(chainId, networkMode);
  const nativeSymbol = chain?.nativeCurrency.symbol || "ETH";
  const slippageVal = useMemo(() => parseSlippagePct(slippage), [slippage]);
  const slippageInvalid = action === "swap" && slippageVal === null;

  useEffect(() => {
    setFee(null);
    setQuote(null);
    if (!amountReady || !client || !walletAddress || !chain) {
      setFeeLoading(false);
      return;
    }
    if (action !== "send" && action !== "swap") {
      setFeeLoading(false);
      return;
    }
    if (action === "send" && !recipientOk) {
      setFeeLoading(false);
      return;
    }
    let cancelled = false;
    setFeeLoading(false);
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      setFeeLoading(true);
      void (async () => {
        try {
          if (action === "send") {
            if (!recipientOk) return;
            const to = getAddress(recipient.trim()) as Address;
            const nativePriceUsd = await loadNativePriceUsd(chain);
            if (cancelled) return;
            if (isNativeSymbolForChain(asset, chain)) {
              const valueWei = parseUnits(
                amount,
                chain.nativeCurrency.decimals ?? 18
              );
              const est = await estimateSendFee({
                client,
                account: walletAddress,
                to,
                valueWei,
                nativeSymbol,
                nativePriceUsd
              });
              if (!cancelled) {
                setFee(est);
                setFeeLoading(false);
              }
            } else {
              const tok = findCommonToken(chainId, asset);
              if (!tok) {
                if (!cancelled) {
                  setFee({
                    status: "unavailable",
                    label: "Fee estimate unavailable."
                  });
                  setFeeLoading(false);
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
                nativeSymbol,
                nativePriceUsd
              });
              if (!cancelled) {
                setFee(est);
                setFeeLoading(false);
              }
            }
            return;
          }
          if (slippageVal === null) {
            if (!cancelled) {
              setQuote({ status: "unavailable", label: "Quote unavailable." });
              setFeeLoading(false);
            }
            return;
          }
          const q = await quoteSwapRoute({
            client,
            chain,
            tokenInSymbol: asset,
            tokenOutSymbol: tokenOut,
            amountIn: amount,
            slippagePct: slippageVal
          });
          if (cancelled) return;
          setQuote(q);
          try {
            const [gasPrice, nativePriceUsd] = await Promise.all([
              client.getGasPrice(),
              loadNativePriceUsd(chain)
            ]);
            if (cancelled) return;
            setFee(swapFeeFromGasPrice(gasPrice, nativeSymbol, nativePriceUsd));
            setFeeLoading(false);
          } catch {
            if (!cancelled) {
              setFee({
                status: "unavailable",
                label: "Fee estimate unavailable."
              });
              setFeeLoading(false);
            }
          }
        } catch {
          // parseUnits throws on amounts like "1e-3", "+1", or " 1".
          if (!cancelled) {
            setFee({
              status: "unavailable",
              label: "Fee estimate unavailable."
            });
            setFeeLoading(false);
          }
        }
      })();
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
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
    slippageVal,
    tokenOut,
    walletAddress
  ]);

  // Read real Send/Swap balance for the selected asset & chain (independent of typed amount).
  useEffect(() => {
    setBalanceWei(null);
    setNativeBalanceWei(null);
    setBalanceKnown(false);
    if ((action !== "send" && action !== "swap") || !client || !walletAddress || !chain) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const nativeBal = await client.getBalance({ address: walletAddress });
        if (cancelled) return;
        setNativeBalanceWei(nativeBal);
        if (isNativeSymbolForChain(asset, chain)) {
          setBalanceWei(nativeBal);
          setBalanceKnown(true);
          return;
        }
        const tok = findCommonToken(chainId, asset);
        if (!tok) {
          setBalanceKnown(false);
          return;
        }
        const raw = (await client.readContract({
          address: tok.address as Address,
          abi: ERC20_BALANCE_ABI,
          functionName: "balanceOf",
          args: [walletAddress]
        })) as bigint;
        if (cancelled) return;
        setBalanceWei(raw);
        setBalanceKnown(true);
      } catch {
        if (!cancelled) {
          setBalanceWei(null);
          setNativeBalanceWei(null);
          setBalanceKnown(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [action, asset, chain, chainId, client, walletAddress]);

  const insufficient = useMemo(() => {
    if (
      (action !== "send" && action !== "swap") ||
      !amountReady ||
      !balanceKnown ||
      balanceWei == null ||
      !chain
    ) {
      return null as null | { availableLabel: string; isGas: boolean };
    }
    try {
      if (isNativeSymbolForChain(asset, chain)) {
        const valueWei = parseUnits(amount, chain.nativeCurrency.decimals ?? 18);
        let need = valueWei;
        if (fee && fee.status === "ok") {
          // fee.nativeAmount is a decimal string
          const feeWei = parseUnits(
            fee.nativeAmount,
            chain.nativeCurrency.decimals ?? 18
          );
          need = valueWei + feeWei;
        }
        if (balanceWei < need) {
          return {
            availableLabel:
              formatUnits(balanceWei, chain.nativeCurrency.decimals ?? 18) +
              " " +
              nativeSymbol,
            isGas: false
          };
        }
        return null;
      }
      const tok = findCommonToken(chainId, asset);
      if (!tok) return null;
      const amountWei = parseUnits(amount, tok.decimals);
      if (balanceWei < amountWei) {
        return {
          availableLabel:
            formatUnits(balanceWei, tok.decimals) + " " + tok.symbol,
          isGas: false
        };
      }
      // ERC-20: also block when native gas known insufficient
      if (
        fee &&
        fee.status === "ok" &&
        nativeBalanceWei != null
      ) {
        const feeWei = parseUnits(
          fee.nativeAmount,
          chain.nativeCurrency.decimals ?? 18
        );
        if (nativeBalanceWei < feeWei) {
          return {
            availableLabel:
              formatUnits(nativeBalanceWei, chain.nativeCurrency.decimals ?? 18) +
              " " +
              nativeSymbol,
            isGas: true
          };
        }
      }
      return null;
    } catch {
      return null;
    }
  }, [
    action,
    amount,
    amountReady,
    asset,
    balanceKnown,
    balanceWei,
    chain,
    chainId,
    fee,
    nativeBalanceWei,
    nativeSymbol
  ]);

  const insufficientLabel = insufficient
    ? (insufficient.isGas
        ? "Insufficient balance for gas. Available: "
        : "Insufficient balance. Available: ") +
      insufficient.availableLabel +
      "."
    : null;

  const feeEstimateLabel = useMemo(() => {
    if (!amountReady) return null;
    if (action !== "send" && action !== "swap") return null;
    if (action === "send" && !recipientOk) return null;
    if (!client || !walletAddress || !chain) return null;
    if (feeLoading) return "Estimating fee…";
    if (fee) return fee.label;
    return null;
  }, [
    action,
    amountReady,
    chain,
    client,
    fee,
    feeLoading,
    recipientOk,
    walletAddress
  ]);

  const quoteLabel = useMemo(() => {
    if (!amountReady || action !== "swap") return null;
    return quote?.label ?? "Quote unavailable.";
  }, [amountReady, action, quote]);

  const confirmDisabled =
    pending ||
    (action === "send" &&
      (!amountReady || !recipientOk || !!insufficient)) ||
    (action === "swap" &&
      (!amountReady ||
        slippageInvalid ||
        !!insufficient ||
        !quote ||
        quote.status !== "ok"));

  const onConfirm = useCallback(async () => {
    if (confirmDisabled || !walletAddress || !chain || !action) return;
    setPending(true);
    setTxError(null);
    setTxSuccess(null);
    try {
      if (walletChainId != null && walletChainId !== chainId && switchChainAsync) {
        await switchChainAsync({ chainId });
      }
      if (action === "send") {
        const to = getAddress(recipient.trim()) as Address;
        let hash: Hex;
        if (isNativeSymbolForChain(asset, chain)) {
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
          const tok = findCommonToken(chainId, asset);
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
        const explorerUrl = txExplorerUrl(chainId, hash);
        setTxSuccess({ hash, url: explorerUrl, confirmed: false });
        if (client?.waitForTransactionReceipt) {
          try {
            const receipt = await client.waitForTransactionReceipt({ hash });
            if (receipt.status === "reverted") {
              setTxSuccess(null);
              throw new Error("Transaction reverted.");
            }
            setTxSuccess({ hash, url: explorerUrl, confirmed: true });
          } catch (receiptErr) {
            if (
              receiptErr instanceof Error &&
              receiptErr.message === "Transaction reverted."
            ) {
              throw receiptErr;
            }
            // Tx was already broadcast; keep "Submitted · tx" visible so user doesn't double-send.
          }
        }
        return;
      }
      if (action === "swap") {
        if (!quote || quote.status !== "ok" || slippageVal === null) {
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
        const fromTok = resolveKnownToken(asset, chain);
        const toTok = resolveKnownToken(tokenOut, chain);
        const wrapped = WRAPPED_NATIVE[chainId] as Address | undefined;
        if (!fromTok || !toTok || !wrapped) {
          throw new Error("Quote unavailable.");
        }
        const addrIn = fromTok.isNative ? wrapped : fromTok.address;
        const addrOut = toTok.isNative ? wrapped : toTok.address;
        if (addrIn.toLowerCase() === addrOut.toLowerCase()) {
          throw new Error("Quote unavailable.");
        }
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
        const amountInWei = parseUnits(amount, fromTok.decimals);
        const path: Address[] = [addrIn, addrOut];
        if (!fromTok.isNative) {
          if (!client) throw new Error("Network client unavailable.");
          // ERC-20 input: approve the V2 router through the wallet when the
          // allowance is short, and wait for the approval before swapping.
          await ensureRouterAllowance({
            client,
            sendTransactionAsync: (args) => sendTransactionAsync(args),
            token: fromTok.address,
            owner: walletAddress,
            spender: v2.router as Address,
            amountWei: amountInWei,
            chainId
          });
        }
        let data: Hex;
        let value: bigint | undefined;
        const to: Address = v2.router as Address;
        if (fromTok.isNative) {
          data = encodeFunctionData({
            abi: uniV2RouterAbi,
            functionName: "swapExactETHForTokens",
            args: [quote.minOutWei, path, walletAddress, deadline]
          });
          value = amountInWei;
        } else if (toTok.isNative) {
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
        const explorerUrl = txExplorerUrl(chainId, hash);
        setTxSuccess({ hash, url: explorerUrl, confirmed: false });
        if (client?.waitForTransactionReceipt) {
          try {
            const receipt = await client.waitForTransactionReceipt({ hash });
            if (receipt.status === "reverted") {
              setTxSuccess(null);
              throw new Error("Transaction reverted.");
            }
            setTxSuccess({ hash, url: explorerUrl, confirmed: true });
          } catch (receiptErr) {
            if (
              receiptErr instanceof Error &&
              receiptErr.message === "Transaction reverted."
            ) {
              throw receiptErr;
            }
            // Tx was already broadcast; keep "Submitted · tx" visible so user doesn't double-send.
          }
        }
      }
    } catch (e) {
      // Short readable text only; never the raw provider dump.
      setTxError(formatMoveTxError(e));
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
    slippageVal,
    switchChainAsync,
    tokenOut,
    walletAddress,
    walletChainId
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
          const prevChain = v2ChainById(chainId, networkMode);
          const nextChain = v2ChainById(id, networkMode);
          if (prevChain && nextChain && isNativeSymbolForChain(asset, prevChain)) {
            setAsset(nextChain.nativeCurrency.symbol);
          }
          setChainId(id);
          setLastChainId(id);
          invalidateConfirm();
        }}
      >
        {availableChains.map((c) => (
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
        <div className={"border " + theme.border + " " + theme.cardBg + " " + theme.rounded + " p-4 w-full max-w-full min-w-0"}>
          <div className={"text-[10px] uppercase tracking-widest " + theme.muted}>
            Deposit address
          </div>
          {walletAddress && qr && qr.address === walletAddress ? (
            <div className="mt-3 flex justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qr.url}
                width={180}
                height={180}
                alt={"QR code for deposit address " + walletAddress}
                data-testid="v2-receive-qr"
                className="bg-white rounded-sm"
              />
            </div>
          ) : null}
          <div
            className="font-mono text-[11px] mt-2 whitespace-nowrap overflow-x-auto max-w-full"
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
          invalidateConfirm();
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
          onChange={(e) => {
            setAsset(e.target.value);
            invalidateConfirm();
          }}
        />
      </label>
      {action === "swap" && (
        <label className={fieldLabelClass()}>
          <span className={theme.muted}>Token out</span>
          <input
            data-testid="v2-move-token-out"
            className={fieldClass({ theme })}
            value={tokenOut}
            onChange={(e) => {
              setTokenOut(e.target.value);
              invalidateConfirm();
            }}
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
          onChange={(e) => {
            setAmount(e.target.value);
            invalidateConfirm();
          }}
        />
      </label>
      {action === "send" && (
        <label className={fieldLabelClass("address")}>
          <span className={theme.muted}>Recipient</span>
          <input
            data-testid="v2-move-recipient"
            className={fieldClass({ theme, width: "address" })}
            value={recipient}
            onChange={(e) => {
              setRecipient(e.target.value);
              invalidateConfirm();
            }}
            placeholder="0x…"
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
            onChange={(e) => {
              setSlippage(e.target.value);
              invalidateConfirm();
            }}
          />
          {slippageInvalid && (
            <span className={theme.warn} data-testid="v2-move-slippage-error">
              Slippage must be between 0% and {MAX_SLIPPAGE_PCT}%.
            </span>
          )}
        </label>
      )}
      {feeEstimateLabel && (
        <p className={"text-[11px] " + theme.muted} data-testid="v2-move-fee">
          {feeEstimateLabel}
        </p>
      )}
      {insufficientLabel && (
        <p className={"text-[11px] " + theme.warn} data-testid="v2-move-insufficient">
          {insufficientLabel}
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
          className={"border " + theme.border + " " + theme.cardBg + " " + theme.rounded + " p-4 flex flex-col gap-2 w-full max-w-full min-w-0"}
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
                {feeEstimateLabel ? feeEstimateLabel + " · " : ""}Slippage{" "}
                {slippageVal ?? slippage}%
              </div>
            </>
          )}
          {action === "send" && feeEstimateLabel && (
            <div className={"text-[11px] " + theme.muted}>{feeEstimateLabel}</div>
          )}
          {(action === "send" || action === "swap") && insufficientLabel && (
            <div
              className={"text-[11px] " + theme.warn}
              data-testid="v2-move-confirm-insufficient"
            >
              {insufficientLabel}
            </div>
          )}
          {txError ? (
            <p
              className={theme.warn + " max-w-full break-words [overflow-wrap:anywhere]"}
              data-testid="v2-move-tx-error"
            >
              {txError}
            </p>
          ) : null}
          {txSuccess ? (
            <p className={theme.primary} data-testid="v2-move-tx-success">
              {txSuccess.confirmed ? "Confirmed" : "Submitted"}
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
