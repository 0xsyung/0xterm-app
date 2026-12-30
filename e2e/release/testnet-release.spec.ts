/**
 * @file testnet-release.spec.ts
 * @description Live Testnet release verification suite.
 *
 * Targets either a local static build (`out/`) or a live deployment via
 * `RELEASE_URL=https://app.0xterm.xyz`.
 *
 * - Always verifies Mainnet default, header Testnet toggle, `?testnet=1` mode,
 *   injected MetaMask (EIP-6963) Connect on Sepolia, Holdings/PnL/Move/News/Reports,
 *   and zero console/page errors.
 * - When `TESTNET_PRIVATE_KEY` is provided and funded on Sepolia, also executes
 *   real on-chain Move → Send (self-transfer) and Move → Swap (Sepolia V2 pool)
 *   transactions and verifies their mined receipts on-chain.
 */
import { expect, test, type Page } from "@playwright/test";
import { formatEther, parseEther } from "viem";
import { sepolia } from "viem/chains";
import { attachTestnetWallet } from "../support/eip1193Wallet";

function resolveAppPath(): string {
  const raw = process.env.RELEASE_URL?.trim();
  if (!raw) return "/app/";
  try {
    return new URL(raw).pathname || "/";
  } catch {
    return "/";
  }
}

const APP_PATH = resolveAppPath();

async function waitForShell(page: Page) {
  await expect(page.getByTestId("v2-shell")).toBeVisible({ timeout: 30_000 });
}

async function connectInjectedMetaMask(page: Page, expectedAddress: string) {
  const truncated = `${expectedAddress.slice(0, 6)}…${expectedAddress.slice(-4)}`;
  const accountBtn = page.getByTestId("v2-account");
  if (await accountBtn.isVisible().catch(() => false)) {
    await expect(accountBtn).toHaveText(truncated);
    return;
  }

  await page.getByTestId("v2-connect").click();
  const modal = page.locator("w3m-modal");
  await expect(modal).toHaveClass(/open/, { timeout: 20_000 });

  // AppKit renders discovered EIP-6963 MetaMask button inside shadow DOM.
  const mmButton = modal.getByText(/MetaMask/i).first();
  await expect(mmButton).toBeVisible({ timeout: 15_000 });
  await mmButton.click();

  await expect(accountBtn).toBeVisible({ timeout: 30_000 });
  await expect(accountBtn).toHaveText(truncated);
}

test.describe("Live Testnet Release Verification", () => {
  test("switches cleanly between Mainnet and Testnet, connects on Sepolia, and verifies all V2 tabs", async ({
    page
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const wallet = await attachTestnetWallet(page, {
      initialChainId: sepolia.id
    });

    // 1. Default landing is strictly Mainnet.
    await page.goto(APP_PATH);
    await waitForShell(page);
    await expect(page.getByTestId("v2-shell")).toHaveAttribute(
      "data-network-mode",
      "mainnet"
    );
    await expect(page.getByTestId("v2-testnet-toggle")).toHaveAttribute(
      "aria-pressed",
      "false"
    );
    await expect(page.getByTestId("v2-testnet-banner")).toHaveCount(0);

    // 2. Toggle to Testnet mode via header control.
    await Promise.all([
      page.waitForURL(/[?&]testnet=1/),
      page.getByTestId("v2-testnet-toggle").click()
    ]);
    await waitForShell(page);
    await expect(page.getByTestId("v2-shell")).toHaveAttribute(
      "data-network-mode",
      "testnet"
    );
    await expect(page.getByTestId("v2-testnet-toggle")).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await expect(page.getByTestId("v2-testnet-banner")).toBeVisible();

    // 3. Connect injected EIP-6963 MetaMask wallet on Sepolia (11155111).
    await connectInjectedMetaMask(page, wallet.address);
    await expect(page.getByTestId("v2-stale-session-banner")).toHaveCount(0);

    // 3b. Verify connected header does not overflow horizontally on 390px mobile.
    await page.setViewportSize({ width: 390, height: 844 });
    const headerOverflow = await page
      .getByTestId("v2-header")
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(headerOverflow).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 1280, height: 844 });

    // 4. Holdings loads on testnets with testnet chain chips (no error state).
    await expect(page.getByTestId("v2-chain-chip-sep")).toBeVisible();
    await expect(page.getByTestId("v2-chain-chip-base-sep")).toBeVisible();
    await expect(page.getByTestId("v2-chain-chip-eth")).toHaveCount(0);
    await expect(page.getByTestId("v2-holdings-loading")).toBeHidden({
      timeout: 60_000
    });
    await expect(page.getByTestId("v2-holdings-error")).toHaveCount(0);

    // 5. PnL tab renders cleanly.
    await page.getByTestId("v2-nav-pnl").click();
    await expect(page.getByTestId("v2-pnl")).toBeVisible();

    // 6. Move tab lists all 6 testnets, defaults to Sepolia, and renders Receive QR.
    await page.getByTestId("v2-nav-move").click();
    await expect(page.getByTestId("v2-move-hub")).toBeVisible();
    await page.getByTestId("v2-move-card-receive").click();
    await expect(page.getByTestId("v2-move-receive")).toBeVisible();
    await expect(page.getByTestId("v2-move-chain")).toHaveValue(
      String(sepolia.id)
    );
    const chainOptions = await page
      .getByTestId("v2-move-chain")
      .locator("option")
      .allTextContents();
    expect(chainOptions).toHaveLength(6);
    expect(chainOptions.join(" | ")).toContain("SEP");
    expect(chainOptions.join(" | ")).toContain("BASE SEP");
    await expect(page.getByTestId("v2-receive-qr")).toBeVisible({
      timeout: 15_000
    });

    // 7. News and Reports tabs render cleanly.
    await page.getByTestId("v2-nav-news").click();
    await expect(page.getByTestId("v2-news")).toBeVisible();
    await page.getByTestId("v2-nav-reports").click();
    await expect(page.getByTestId("v2-reports")).toBeVisible();

    // 8. Exit Testnet mode returns cleanly to Mainnet.
    await Promise.all([
      page.waitForURL((url) => !url.searchParams.has("testnet")),
      page.getByTestId("v2-testnet-exit").click()
    ]);
    await waitForShell(page);
    await expect(page.getByTestId("v2-shell")).toHaveAttribute(
      "data-network-mode",
      "mainnet"
    );
    await expect(page.getByTestId("v2-testnet-banner")).toHaveCount(0);

    expect(pageErrors, `Page errors: ${pageErrors.join("; ")}`).toEqual([]);
    expect(
      consoleErrors,
      `Console errors: ${consoleErrors.join("; ")}`
    ).toEqual([]);
  });

  test("executes live Sepolia Move Send (and Swap when pooled/funded) and verifies on-chain receipts", async ({
    page
  }) => {
    test.skip(
      !process.env.TESTNET_PRIVATE_KEY,
      "Set TESTNET_PRIVATE_KEY (funded on Sepolia) to execute live on-chain testnet transactions."
    );

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    const wallet = await attachTestnetWallet(page, {
      initialChainId: sepolia.id
    });
    const publicClient = wallet.getPublicClient(sepolia.id);
    const balance = await publicClient.getBalance({ address: wallet.address });
    test.skip(
      balance < parseEther("0.0005"),
      `Funded Sepolia balance required (>= 0.0005 ETH); ${wallet.address} has ${formatEther(balance)} ETH`
    );

    await page.goto(`${APP_PATH}?testnet=1`);
    await waitForShell(page);
    await connectInjectedMetaMask(page, wallet.address);

    // Wait for Holdings to show live Sepolia ETH.
    await expect(page.getByTestId("v2-holdings-loading")).toBeHidden({
      timeout: 60_000
    });
    await expect(page.getByTestId("v2-holdings-error")).toHaveCount(0);
    await page.getByTestId("v2-chain-chip-sep").click();
    await expect(page.getByTestId("v2-holdings-list")).toContainText("ETH");

    // --- Live Send: 0.00001 ETH self-transfer on Sepolia ---
    await page.getByTestId("v2-nav-move").click();
    await page.getByTestId("v2-move-card-send").click();
    await expect(page.getByTestId("v2-move-chain")).toHaveValue(
      String(sepolia.id)
    );
    await page.getByTestId("v2-move-amount").fill("0.00001");
    await page.getByTestId("v2-move-recipient").fill(wallet.address);

    // Wait for live gas fee estimate to resolve.
    await expect(page.getByTestId("v2-move-fee")).not.toContainText(
      /Estimating|unavailable/i,
      { timeout: 30_000 }
    );

    await page.getByTestId("v2-move-review").click();
    await expect(page.getByTestId("v2-move-confirm")).toBeVisible();
    await page.getByTestId("v2-move-confirm-cta").click();

    const sendSuccess = page.getByTestId("v2-move-tx-success");
    await expect(sendSuccess).toContainText(/Confirmed/i, { timeout: 120_000 });
    const sendLink = await sendSuccess.locator("a").getAttribute("href");
    expect(sendLink).toMatch(/^https:\/\/sepolia\.etherscan\.io\/tx\/0x[0-9a-f]{64}$/i);

    const sendHash = wallet.getBroadcastedHashes().at(-1);
    expect(sendHash).toBeDefined();
    const sendReceipt = await publicClient.getTransactionReceipt({
      hash: sendHash!
    });
    expect(sendReceipt.status).toBe("success");

    // --- Live Swap: 0.0001 ETH -> USDC on Sepolia V2 pool (when funded >= 0.002 ETH) ---
    if (process.env.TESTNET_RUN_SWAP !== "0" && balance >= parseEther("0.002")) {
      await page.getByRole("button", { name: /← Move/i }).click();
      await page.getByTestId("v2-move-card-swap").click();
      await expect(page.getByTestId("v2-move-chain")).toHaveValue(
        String(sepolia.id)
      );
      await page.getByTestId("v2-move-amount").fill("0.0001");
      await page.getByTestId("v2-move-slippage").fill("2");

      // Wait for real Sepolia V2 quote.
      await expect(page.getByTestId("v2-move-quote")).toContainText(/USDC/i, {
        timeout: 30_000
      });
      await expect(page.getByTestId("v2-move-quote")).not.toContainText(
        /unavailable/i
      );

      await page.getByTestId("v2-move-review").click();
      await expect(page.getByTestId("v2-move-confirm")).toBeVisible();
      await page.getByTestId("v2-move-confirm-cta").click();

      const swapSuccess = page.getByTestId("v2-move-tx-success");
      await expect(swapSuccess).toContainText(/Confirmed/i, {
        timeout: 120_000
      });
      const swapLink = await swapSuccess.locator("a").getAttribute("href");
      expect(swapLink).toMatch(
        /^https:\/\/sepolia\.etherscan\.io\/tx\/0x[0-9a-f]{64}$/i
      );

      const swapHash = wallet.getBroadcastedHashes().at(-1);
      expect(swapHash).toBeDefined();
      expect(swapHash).not.toBe(sendHash);
      const swapReceipt = await publicClient.getTransactionReceipt({
        hash: swapHash!
      });
      expect(swapReceipt.status).toBe("success");
    }

    expect(pageErrors, `Page errors: ${pageErrors.join("; ")}`).toEqual([]);
    expect(
      consoleErrors,
      `Console errors: ${consoleErrors.join("; ")}`
    ).toEqual([]);
  });
});
