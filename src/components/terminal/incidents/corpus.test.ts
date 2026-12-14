/**
 * @file corpus.test.ts
 * @description Soft ACK #268 — incident corpus integrity + pagination helpers
 */
import { describe, expect, it } from "vitest";
import {
  collectOpsJargonPaths,
  collectUnsourcedClaimPaths,
  getIncidentById,
  incidentSourceMap,
  incidents,
  pageIncidents
} from "./corpus";
import { INCIDENT_PAGE_SIZE, INCIDENT_SECTION_ORDER } from "./types";

describe("incidents corpus (#268/#270/#272/#275/#277/#279/#281/#282/#284/#285/#291/#296/#301/#303)", () => {
  it("ships b14g first by occurredAt desc; Soft ACK #303 Mercado Bitcoin + Soft ACK #301 ZachXBT EU CEX + Soft ACK #296 + Soft ACK #291 Update + Soft ACK #281/#282/#284 + Soft ACK #279/#277/#275/#272/#270 hold (14 total)", () => {
    expect(incidents.length).toBe(17);
    expect(incidents[0]?.id).toBe("chainflip-btc-eth-vault-exploit-2026-11-21");
    expect(incidents[3]?.id).toBe("b14g-core-hardfork-recovery-2026-11-02");
    expect(incidents[1]?.id).toBe("signalplus-teams-api-keys-2026-11-04");
    expect(incidents[4]?.id).toBe("mercado-bitcoin-drain-2026-11-02");
    expect(getIncidentById("b14g-core-hardfork-recovery-2026-11-02")?.title).toMatch(/b14g|Core/i);
    expect(getIncidentById("mercado-bitcoin-drain-2026-11-02")?.title).toMatch(/Mercado Bitcoin/i);
    expect(getIncidentById("btcpay-server-hot-wallet-sweeps-2026-11-01")?.title).toMatch(/BTCPay/i);
    expect(getIncidentById("solana-mobile-skr-claim-dapp-store-phishing-2026-11-01")?.title).toMatch(
      /Solana Mobile|SKR Claim/i
    );
    expect(getIncidentById("zachxbt-eu-cex-theft-2026-11-01")?.title).toMatch(
      /\$106M\+|EU entity|exchange accounts/i
    );
    expect(getIncidentById("talis-protocol-injective-nft-exploit-2026-10-31")?.title).toMatch(
      /Talis|Injective/i
    );
    expect(getIncidentById("threshold-tbtc-mint-redeem-pause-cve-2026-98432-2026-10-30")?.title).toMatch(
      /Threshold|tBTC/i
    );
    expect(getIncidentById("vergex-account-drain-2026-10-31")?.title).toMatch(/VergeX/i);
    expect(getIncidentById("flap-kintsu-stonkbrokers-dns-frontend-2026-10-31")?.title).toMatch(
      /Flap|Kintsu|StepDrainer/i
    );
    expect(getIncidentById("binance-hot-wallet-2026-10-30")?.title).toMatch(/Binance/i);
    expect(incidents.map((i) => i.id)).toEqual([
      "chainflip-btc-eth-vault-exploit-2026-11-21",
      "signalplus-teams-api-keys-2026-11-04",
      "gnosis-pay-legacy-card-breach-2026-11-03",
      "b14g-core-hardfork-recovery-2026-11-02",
      "mercado-bitcoin-drain-2026-11-02",
      "btcpay-server-hot-wallet-sweeps-2026-11-01",
      "solana-mobile-skr-claim-dapp-store-phishing-2026-11-01",
      "zachxbt-eu-cex-theft-2026-11-01",
      "talis-protocol-injective-nft-exploit-2026-10-31",
      "vergex-account-drain-2026-10-31",
      "flap-kintsu-stonkbrokers-dns-frontend-2026-10-31",
      "threshold-tbtc-mint-redeem-pause-cve-2026-98432-2026-10-30",
      "binance-hot-wallet-2026-10-30",
      "polymarket-debugbear-rum-2026-10-29",
      "hifi-finance-governance-2026-10-28",
      "zklink-nova-bridge-2026-10-28",
      "tranchepool-avalanche-2026-10-28"
    ]);
    for (let i = 1; i < incidents.length; i++) {
      expect(incidents[i - 1]!.occurredAt >= incidents[i]!.occurredAt).toBe(true);
    }
  });

  it("Soft ACK #270 four backfill statuses Soft-match Manager locks", () => {
    expect(getIncidentById("polymarket-debugbear-rum-2026-10-29")?.status).toBe("RESOLVED");
    expect(getIncidentById("zklink-nova-bridge-2026-10-28")?.status).toBe("CONTAINED");
    expect(getIncidentById("hifi-finance-governance-2026-10-28")?.status).toBe("UNRESOLVED");
    expect(getIncidentById("tranchepool-avalanche-2026-10-28")?.status).toBe("UNRESOLVED");
  });

  it("every factual claim Soft-cites a known source URL", () => {
    for (const inc of incidents) {
      expect(inc.sources.length).toBeGreaterThan(0);
      for (const s of inc.sources) {
        expect(s.url.startsWith("https://")).toBe(true);
        expect(s.title.trim().length).toBeGreaterThan(0);
      }
      const bad = collectUnsourcedClaimPaths(inc);
      expect(bad, bad.join(", ")).toEqual([]);
    }
  });

  it("Soft ACK #289: rendered FORENSIC corpus fields carry no Soft-/ops jargon", () => {
    for (const inc of incidents) {
      const bad = collectOpsJargonPaths(inc);
      expect(bad, `${inc.id}: ${bad.join("; ")}`).toEqual([]);
    }
  });

  it("money figures are labeled confirmed vs estimate", () => {
    const binance = getIncidentById("binance-hot-wallet-2026-10-30");
    expect(binance).toBeTruthy();
    const money = binance!.sections.find((s) => s.id === "money");
    expect(money?.figures?.length).toBeGreaterThan(0);
    for (const f of money!.figures!) {
      expect(["confirmed", "estimate"]).toContain(f.confidence);
      expect(f.sourceIds.length).toBeGreaterThan(0);
    }
    const estimates = money!.figures!.filter((f) => f.confidence === "estimate");
    const confirmed = money!.figures!.filter((f) => f.confidence === "confirmed");
    expect(estimates.length).toBeGreaterThan(0);
    expect(confirmed.length).toBeGreaterThan(0);
  });

  it("sections follow Soft Design order and omit empty filler for every incident", () => {
    for (const inc of incidents) {
      const ids = inc.sections.map((s) => s.id);
      const orderIdx = ids.map((id) => INCIDENT_SECTION_ORDER.indexOf(id));
      expect(orderIdx.every((i) => i >= 0), inc.id).toBe(true);
      for (let i = 1; i < orderIdx.length; i++) {
        expect(orderIdx[i]).toBeGreaterThan(orderIdx[i - 1]);
      }
      for (const sec of inc.sections) {
        const has =
          sec.claims.length > 0 ||
          (sec.bullets?.length ?? 0) > 0 ||
          (sec.figures?.length ?? 0) > 0;
        expect(has, `${inc.id}:${sec.id}`).toBe(true);
      }
      const money = inc.sections.find((s) => s.id === "money");
      expect(money?.figures?.length, inc.id).toBeGreaterThan(0);
      for (const f of money!.figures!) {
        expect(["confirmed", "estimate"]).toContain(f.confidence);
        expect(f.sourceIds.length).toBeGreaterThan(0);
      }
    }
  });

  it("pageIncidents uses Soft page size 8 and pages correctly (A′: 14 > 8 → pagination)", () => {
    expect(INCIDENT_PAGE_SIZE).toBe(8);
    expect(incidents.length).toBeGreaterThan(INCIDENT_PAGE_SIZE);
    expect(pageIncidents(incidents, 0, INCIDENT_PAGE_SIZE)).toHaveLength(INCIDENT_PAGE_SIZE);
    expect(pageIncidents(incidents, 1, INCIDENT_PAGE_SIZE)).toHaveLength(
      Math.min(INCIDENT_PAGE_SIZE, Math.max(0, incidents.length - INCIDENT_PAGE_SIZE))
    );
    const padded = [
      ...incidents,
      ...Array.from({ length: 10 }, (_, i) => ({
        ...incidents[0]!,
        id: `extra-${i}`
      }))
    ];
    expect(padded.length).toBe(incidents.length + 10);
    expect(pageIncidents(padded, 0, 8)).toHaveLength(8);
    expect(pageIncidents(padded, 1, 8)).toHaveLength(8);
    expect(incidentSourceMap(incidents[0]!).size).toBe(incidents[0]!.sources.length);
  });

  it("Binance status is ACTIVE containment at Soft ACK seed time", () => {
    expect(getIncidentById("binance-hot-wallet-2026-10-30")?.status).toBe("ACTIVE");
  });

  it("Soft ACK #272 Binance Soft-refresh: DevOps / no-key-leak / ~$6.3B est ≠ ~$3B freeze", () => {
    const binance = getIncidentById("binance-hot-wallet-2026-10-30")!;
    expect(binance.amountSummary).toMatch(/6\.3B/i);
    expect(binance.amountSummary).toMatch(/\$3B/i);
    const srcIds = new Set(binance.sources.map((s) => s.id));
    for (const id of [
      "binance-x-devops",
      "binance-x-freeze",
      "binance-x-cover",
      "binance-x-predict",
      "panews"
    ]) {
      expect(srcIds.has(id), id).toBe(true);
      expect(binance.sources.find((s) => s.id === id)?.url.startsWith("https://")).toBe(
        true
      );
    }
    // Soft-omit: blog slug Soft-seed returned error page at tip — not cited
    expect(binance.sources.some((s) => s.url.includes("Binance-Security-Incident-Update-2"))).toBe(
      false
    );
    const what = binance.sections.find((s) => s.id === "what")!;
    const whatText = what.claims.map((c) => c.text).join("\n");
    expect(whatText).toMatch(/DevOps/i);
    expect(whatText).toMatch(/service container/i);
    expect(whatText).toMatch(/no evidence of any wallet private-key leak/i);
    expect(whatText).toMatch(/Earlier analyst take/i);
    expect(whatText).toMatch(/demoted relative to Binance/i);
    const money = binance.sections.find((s) => s.id === "money")!;
    const moneyText = [
      ...(money.claims?.map((c) => c.text) ?? []),
      ...(money.figures?.map((f) => `${f.label} ${f.amount}`) ?? [])
    ].join("\n");
    expect(moneyText).toMatch(/6\.3B/);
    expect(moneyText).toMatch(/SAFU/);
    expect(moneyText).toMatch(/Proof of Reserves|PoR/i);
    const officialEst = money.figures!.find((f) => /6\.3B/.test(f.amount));
    expect(officialEst?.confidence).toBe("estimate");
    const freeze = money.figures!.find(
      (f) => /verified funds frozen/i.test(f.label) || /~\$3B/.test(f.amount)
    );
    expect(freeze?.confidence).toBe("confirmed");
    const orgs = binance.sections.find((s) => s.id === "orgs")!;
    expect(orgs.claims.some((c) => /PREDICT/i.test(c.text))).toBe(true);
    // Soft Design A / Eng C: Soft ACK #272 Binance + Soft ACK #270 four backfill Soft-hold
    expect(incidents.map((i) => i.id).slice(12)).toEqual([
      "binance-hot-wallet-2026-10-30",
      "polymarket-debugbear-rum-2026-10-29",
      "hifi-finance-governance-2026-10-28",
      "zklink-nova-bridge-2026-10-28",
      "tranchepool-avalanche-2026-10-28"
    ]);
  });

  it("Soft ACK #275 Flap/Kintsu/StepDrainer ACTIVE: official URLs + residual Soft-label + prior five hold", () => {
    const flap = getIncidentById("flap-kintsu-stonkbrokers-dns-frontend-2026-10-31")!;
    expect(flap.status).toBe("ACTIVE");
    expect(flap.amountSummary).toMatch(/unconfirmed/i);
    const srcIds = new Set(flap.sources.map((s) => s.id));
    for (const id of [
      "flap-hijack",
      "flap-migrate",
      "flap-restore",
      "kintsu-hijack",
      "kintsu-vercel",
      "kintsu-restore-1",
      "kintsu-restore-2",
      "longbow-restore",
      "blockaid-trio",
      "blockaid-narrow",
      "blockaid-expand"
    ]) {
      expect(srcIds.has(id), id).toBe(true);
      expect(flap.sources.find((s) => s.id === id)?.url.startsWith("https://")).toBe(true);
    }
    expect(flap.sources.find((s) => s.id === "flap-hijack")?.url).toContain(
      "2116352828734050339"
    );
    expect(flap.sources.find((s) => s.id === "flap-migrate")?.url).toContain(
      "2116400269445509360"
    );
    expect(flap.sources.find((s) => s.id === "flap-restore")?.url).toContain(
      "2116433470276972590"
    );
    expect(flap.sources.find((s) => s.id === "kintsu-hijack")?.url).toContain(
      "2116373486234902587"
    );
    expect(flap.sources.find((s) => s.id === "kintsu-vercel")?.url).toContain(
      "2116382643017101513"
    );
    expect(flap.sources.find((s) => s.id === "blockaid-expand")?.url).toContain(
      "2116368762488107157"
    );
    expect(flap.sources.find((s) => s.id === "blockaid-trio")?.url).toContain(
      "2116354922128015441"
    );
    const what = flap.sections.find((s) => s.id === "what")!;
    const whatText = what.claims.map((c) => c.text).join("\n");
    expect(whatText).toMatch(/DNS/i);
    expect(whatText).toMatch(/Vercel Domains/i);
    expect(whatText).toMatch(/Step Drainer|StepDrainer/i);
    const status = flap.sections.find((s) => s.id === "status")!;
    const statusText = status.claims.map((c) => c.text).join("\n");
    expect(statusText).toMatch(/ACTIVE/i);
    expect(statusText).toMatch(/no all-clear/i);
    expect(statusText).toMatch(/OK to use|OK-to-use/i);
    expect(statusText).toMatch(/residual/i);
    const money = flap.sections.find((s) => s.id === "money")!;
    expect(money.figures!.some((f) => /Not disclosed/i.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => f.confidence === "confirmed")).toBe(true);
    expect(money.figures!.some((f) => f.confidence === "estimate")).toBe(true);
    // Soft Design A / Eng C: prior five Soft PASS deep-dives Soft-hold (after newer appends + Flap)
    expect(incidents.map((i) => i.id).slice(12)).toEqual([
      "binance-hot-wallet-2026-10-30",
      "polymarket-debugbear-rum-2026-10-29",
      "hifi-finance-governance-2026-10-28",
      "zklink-nova-bridge-2026-10-28",
      "tranchepool-avalanche-2026-10-28"
    ]);
    expect(collectUnsourcedClaimPaths(flap)).toEqual([]);
  });

  it("Soft ACK #277 VergeX CONTAINED: official URLs + early Tintin Soft-label + prior six hold", () => {
    const vx = getIncidentById("vergex-account-drain-2026-10-31")!;
    expect(vx.status).toBe("CONTAINED");
    expect(vx.amountSummary).toMatch(/3,?688\.58/);
    expect(vx.amountSummary).toMatch(/850/);
    const srcIds = new Set(vx.sources.map((s) => s.id));
    for (const id of [
      "vergex-x-ack",
      "slowmist-vergex",
      "odaily-early",
      "techflow-early",
      "tintin-sync",
      "tintin-refund"
    ]) {
      expect(srcIds.has(id), id).toBe(true);
      expect(vx.sources.find((s) => s.id === id)?.url.startsWith("https://")).toBe(true);
    }
    expect(vx.sources.find((s) => s.id === "vergex-x-ack")?.url).toContain(
      "2116549211110129781"
    );
    expect(vx.sources.find((s) => s.id === "slowmist-vergex")?.url).toContain(
      "hacked.slowmist.io"
    );
    expect(vx.sources.find((s) => s.id === "odaily-early")?.url).toContain(
      "2116541915634229416"
    );
    expect(vx.sources.find((s) => s.id === "techflow-early")?.url).toContain(
      "techflowpost.com"
    );
    const what = vx.sections.find((s) => s.id === "what")!;
    const whatText = what.claims.map((c) => c.text).join("\n");
    expect(whatText).toMatch(/withdrawal/i);
    expect(whatText).toMatch(/3,?688\.58/);
    expect(whatText).toMatch(/Unknown/i);
    const status = vx.sections.find((s) => s.id === "status")!;
    const statusText = status.claims.map((c) => c.text).join("\n");
    expect(statusText).toMatch(/CONTAINED/i);
    expect(statusText).not.toMatch(/Status RESOLVED/);
    expect(statusText).toMatch(/not RESOLVED|do not flip to RESOLVED/i);
    expect(statusText).toMatch(/staged|withdrawal reopen|method/i);
    const money = vx.sections.find((s) => s.id === "money")!;
    expect(money.figures!.some((f) => /3,?688\.58/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /850/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => f.confidence === "confirmed")).toBe(true);
    expect(money.figures!.some((f) => f.confidence === "estimate")).toBe(true);
    const news = vx.sections.find((s) => s.id === "news")!;
    expect(news.claims.some((c) => /Tintin|850|TechFlow|Odaily/i.test(c.text))).toBe(true);
    // Soft Design A / Eng C: prior six Soft PASS deep-dives Soft-hold (after newer appends + VergeX)
    expect(incidents.map((i) => i.id).slice(10)).toEqual([
      "flap-kintsu-stonkbrokers-dns-frontend-2026-10-31",
      "threshold-tbtc-mint-redeem-pause-cve-2026-98432-2026-10-30",
      "binance-hot-wallet-2026-10-30",
      "polymarket-debugbear-rum-2026-10-29",
      "hifi-finance-governance-2026-10-28",
      "zklink-nova-bridge-2026-10-28",
      "tranchepool-avalanche-2026-10-28"
    ]);
    expect(collectUnsourcedClaimPaths(vx)).toEqual([]);
  });


  it("Soft ACK #279 Talis Protocol CONTAINED: official thread URLs + SlowMist Soft-absence + prior seven hold", () => {
    const talis = getIncidentById("talis-protocol-injective-nft-exploit-2026-10-31")!;
    expect(talis.status).toBe("CONTAINED");
    expect(talis.amountSummary).toMatch(/5,?700/);
    expect(talis.amountSummary).toMatch(/26,?000|undisclosed/i);
    const srcIds = new Set(talis.sources.map((s) => s.id));
    for (const id of [
      "talis-x-1",
      "talis-x-2",
      "talis-x-3",
      "talis-x-4",
      "talis-x-5",
      "talis-x-6",
      "chaincatcher-talis",
      "kucoin-talis",
      "slowmist-home"
    ]) {
      expect(srcIds.has(id), id).toBe(true);
      expect(talis.sources.find((s) => s.id === id)?.url.startsWith("https://")).toBe(true);
    }
    expect(talis.sources.find((s) => s.id === "talis-x-1")?.url).toContain(
      "2116664033457680705"
    );
    expect(talis.sources.find((s) => s.id === "talis-x-2")?.url).toContain(
      "2116664036138025405"
    );
    expect(talis.sources.find((s) => s.id === "talis-x-3")?.url).toContain(
      "2116664039107637467"
    );
    expect(talis.sources.find((s) => s.id === "talis-x-4")?.url).toContain(
      "2116664041032626506"
    );
    expect(talis.sources.find((s) => s.id === "talis-x-5")?.url).toContain(
      "2116664043566191069"
    );
    expect(talis.sources.find((s) => s.id === "talis-x-6")?.url).toContain(
      "2116664045604426067"
    );
    expect(talis.sources.find((s) => s.id === "slowmist-home")?.url).toContain(
      "hacked.slowmist.io"
    );
    const what = talis.sections.find((s) => s.id === "what")!;
    const whatText = what.claims.map((c) => c.text).join("\n");
    expect(whatText).toMatch(/Injective/i);
    expect(whatText).toMatch(/5,?700/);
    expect(whatText).toMatch(/marketplace|auction/i);
    const status = talis.sections.find((s) => s.id === "status")!;
    const statusText = status.claims.map((c) => c.text).join("\n");
    expect(statusText).toMatch(/CONTAINED/i);
    expect(statusText).not.toMatch(/Status RESOLVED/);
    expect(statusText).toMatch(/not RESOLVED|do not flip to RESOLVED/i);
    expect(statusText).toMatch(/pre-deploy|restitution|post-mortem/i);
    const money = talis.sections.find((s) => s.id === "money")!;
    expect(money.figures!.some((f) => /5,?700/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /26,?000/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /Not disclosed|undisclosed|n\/a/i.test(f.amount))).toBe(
      true
    );
    expect(money.figures!.some((f) => f.confidence === "confirmed")).toBe(true);
    expect(money.figures!.some((f) => f.confidence === "estimate")).toBe(true);
    // Soft Design A / Eng C: prior seven Soft PASS deep-dives Soft-hold (after Soft ACK #281/#282 prepend)
    expect(incidents.map((i) => i.id).slice(9)).toEqual([
      "vergex-account-drain-2026-10-31",
      "flap-kintsu-stonkbrokers-dns-frontend-2026-10-31",
      "threshold-tbtc-mint-redeem-pause-cve-2026-98432-2026-10-30",
      "binance-hot-wallet-2026-10-30",
      "polymarket-debugbear-rum-2026-10-29",
      "hifi-finance-governance-2026-10-28",
      "zklink-nova-bridge-2026-10-28",
      "tranchepool-avalanche-2026-10-28"
    ]);
    expect(collectUnsourcedClaimPaths(talis)).toEqual([]);
  });

  it("Soft ACK #285 Background Soft-backfill: every incident Soft-has protocolType; size Soft-metrics Soft-cite; no Soft-filler N/A", () => {
    expect(incidents.length).toBe(17);
    for (const inc of incidents) {
      expect(inc.background, inc.id).toBeTruthy();
      expect(inc.background!.protocolType.trim().length, inc.id).toBeGreaterThan(0);
      for (const m of inc.background!.sizeMetrics ?? []) {
        expect(m.sourceIds.length, `${inc.id}:${m.label}`).toBeGreaterThan(0);
        expect(/\bn\/?a\b/i.test(m.value)).toBe(false);
      }
      for (const n of inc.background!.notes ?? []) {
        expect(n.sourceIds.length, `${inc.id}:note`).toBeGreaterThan(0);
      }
      expect(collectUnsourcedClaimPaths(inc), inc.id).toEqual([]);
    }
    expect(getIncidentById("talis-protocol-injective-nft-exploit-2026-10-31")?.background?.protocolType).toBe(
      "NFT marketplace"
    );
    expect(getIncidentById("binance-hot-wallet-2026-10-30")?.background?.protocolType).toBe("CEX");
    expect(getIncidentById("zklink-nova-bridge-2026-10-28")?.background?.protocolType).toBe("bridge");
    expect(getIncidentById("vergex-account-drain-2026-10-31")?.background?.protocolType).toBe(
      "AI trading"
    );
    expect(getIncidentById("btcpay-server-hot-wallet-sweeps-2026-11-01")?.background?.protocolType).toBe(
      "merchant infra"
    );
    expect(
      getIncidentById("solana-mobile-skr-claim-dapp-store-phishing-2026-11-01")?.background?.protocolType
    ).toBe("mobile store");
    expect(
      getIncidentById("threshold-tbtc-mint-redeem-pause-cve-2026-98432-2026-10-30")?.background?.protocolType
    ).toBe("bridge");
    expect(getIncidentById("b14g-core-hardfork-recovery-2026-11-02")?.background?.protocolType).toBe(
      "restaking"
    );
    expect(getIncidentById("zachxbt-eu-cex-theft-2026-11-01")?.background?.protocolType).toBe("CEX");
    expect(getIncidentById("mercado-bitcoin-drain-2026-11-02")?.background?.protocolType).toBe("CEX");
  });

  it("Soft ACK #281 Solana Mobile SKR Claim CONTAINED: official URLs + press Seed Vault Soft-label + prior hold", () => {
    const skr = getIncidentById("solana-mobile-skr-claim-dapp-store-phishing-2026-11-01")!;
    expect(skr.status).toBe("CONTAINED");
    expect(skr.amountSummary).toMatch(/undisclosed/i);
    const srcIds = new Set(skr.sources.map((s) => s.id));
    for (const id of [
      "solanamobile-x",
      "cryptobriefing-skr",
      "defiant-skr",
      "panews-skr",
      "chaincatcher-skr",
      "slowmist-home"
    ]) {
      expect(srcIds.has(id), id).toBe(true);
      expect(skr.sources.find((s) => s.id === id)?.url.startsWith("https://")).toBe(true);
    }
    expect(skr.sources.find((s) => s.id === "solanamobile-x")?.url).toContain(
      "2116962140301266959"
    );
    const what = skr.sections.find((s) => s.id === "what")!;
    const whatText = what.claims.map((c) => c.text).join("\n");
    expect(whatText).toMatch(/SKR Claim/i);
    expect(whatText).toMatch(/Publishing Portal|Spotlight|seed/i);
    expect(whatText).toMatch(/press-only|CryptoBriefing/i);
    const status = skr.sections.find((s) => s.id === "status")!;
    const statusText = status.claims.map((c) => c.text).join("\n");
    expect(statusText).toMatch(/CONTAINED/i);
    expect(statusText).toMatch(/not RESOLVED/i);
    expect(statusText).toMatch(/wipe|portal|undisclosed/i);
    const money = skr.sections.find((s) => s.id === "money")!;
    expect(money.figures!.some((f) => /1 hour/i.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /Not disclosed/i.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => f.confidence === "confirmed")).toBe(true);
    expect(money.figures!.some((f) => f.confidence === "estimate")).toBe(true);
    expect(collectUnsourcedClaimPaths(skr)).toEqual([]);
  });

  it("Soft ACK #291 BTCPay hot-wallet sweeps ACTIVE Update: IR ≤2.4.1 / no credible 2.4.7 drains + Soft ACK #282 hold", () => {
    const bp = getIncidentById("btcpay-server-hot-wallet-sweeps-2026-11-01")!;
    expect(bp.status).toBe("ACTIVE");
    expect(bp.status).not.toBe("CONTAINED");
    expect(bp.status).not.toBe("RESOLVED");
    expect(bp.amountSummary).toMatch(/undisclosed/i);
    expect(bp.amountSummary).toMatch(/SlowMist/i);
    expect(bp.background?.protocolType).toBe("merchant infra");
    const srcIds = new Set(bp.sources.map((s) => s.id));
    for (const id of [
      "btcpay-x-alert",
      "btcpay-x-ir",
      "btcpay-x-hosts",
      "dorier-prelim",
      "btcpay-wallet-docs",
      "btcpay-create-wallet",
      "btcpay-advisory-242",
      "btcpay-release-247",
      "btcpay-x-247",
      "defiant-btcpay",
      "tokenpost-btcpay",
      "slowmist-home"
    ]) {
      expect(srcIds.has(id), id).toBe(true);
      expect(bp.sources.find((s) => s.id === id)?.url.startsWith("https://")).toBe(true);
    }
    expect(bp.sources.find((s) => s.id === "btcpay-x-alert")?.url).toContain(
      "2117020340815819262"
    );
    expect(bp.sources.find((s) => s.id === "btcpay-x-ir")?.url).toContain(
      "2117106238123123008"
    );
    expect(bp.sources.find((s) => s.id === "btcpay-x-hosts")?.url).toContain(
      "2117106240098611681"
    );
    expect(bp.sources.find((s) => s.id === "dorier-prelim")?.url).toContain(
      "2117051298633900041"
    );
    expect(bp.sources.find((s) => s.id === "slowmist-home")?.title).toMatch(
      /listed|Unknown/i
    );
    const what = bp.sections.find((s) => s.id === "what")!;
    const whatText = what.claims.map((c) => c.text).join("\n");
    expect(whatText).toMatch(/hot wallet/i);
    expect(whatText).toMatch(/btcpay-down\.sh/);
    expect(whatText).toMatch(/2\.4\.1/);
    expect(whatText).toMatch(/2\.4\.7/);
    expect(whatText).toMatch(/no credible/i);
    expect(whatText).toMatch(/admin/i);
    expect(whatText).toMatch(/LND|2\.4\.2/i);
    const status = bp.sections.find((s) => s.id === "status")!;
    const statusText = status.claims.map((c) => c.text).join("\n");
    expect(statusText).toMatch(/ACTIVE/i);
    expect(statusText).toMatch(/version-scoped/i);
    expect(statusText).toMatch(/not CONTAINED|not RESOLVED/i);
    expect(statusText).toMatch(/all-clear|btcpay-down\.sh/i);
    const money = bp.sections.find((s) => s.id === "money")!;
    expect(money.figures!.some((f) => /Not disclosed/i.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /2\.4\.1/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /2\.4\.7/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /Unknown|blank|listed/i.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /LunaNode|auto-shut/i.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => f.confidence === "confirmed")).toBe(true);
    expect(money.figures!.some((f) => f.confidence === "estimate")).toBe(true);
    const timeline = bp.sections.find((s) => s.id === "timeline")!;
    const timelineText = (timeline.bullets ?? []).map((b) => b.text).join("\n");
    expect(timelineText).toMatch(/2117106238123123008|2\.4\.1|IR/i);
    expect(timelineText).toMatch(/LunaNode|auto-shut/i);
    expect(timelineText).toMatch(/NicolasDorier|admin/i);
    expect(incidents.filter((i) => i.id === "btcpay-server-hot-wallet-sweeps-2026-11-01")).toHaveLength(
      1
    );
    expect(collectUnsourcedClaimPaths(bp)).toEqual([]);
    expect(collectOpsJargonPaths(bp)).toEqual([]);
  });

  it("Soft ACK #284 Threshold/tBTC CONTAINED: CVE URLs + backing Soft-cites + prior hold", () => {
    const th = getIncidentById(
      "threshold-tbtc-mint-redeem-pause-cve-2026-98432-2026-10-30"
    )!;
    expect(th.status).toBe("CONTAINED");
    expect(th.amountSummary).toMatch(/4,?320/);
    expect(th.amountSummary).toMatch(/4,?185/);
    const srcIds = new Set(th.sources.map((s) => s.id));
    for (const id of [
      "threshold-x-pause",
      "threshold-x-contained",
      "threshold-x-cve",
      "tbtc-project-echo",
      "redhat-rhsb",
      "aave-x-freeze",
      "llamarisk-forum",
      "defiant-threshold",
      "slowmist-home"
    ]) {
      expect(srcIds.has(id), id).toBe(true);
      expect(th.sources.find((s) => s.id === id)?.url.startsWith("https://")).toBe(true);
    }
    expect(th.sources.find((s) => s.id === "threshold-x-pause")?.url).toContain(
      "2116298061626368495"
    );
    expect(th.sources.find((s) => s.id === "threshold-x-contained")?.url).toContain(
      "2116588948881375583"
    );
    expect(th.sources.find((s) => s.id === "threshold-x-cve")?.url).toContain(
      "2116965471157203243"
    );
    const what = th.sections.find((s) => s.id === "what")!;
    const whatText = what.claims.map((c) => c.text).join("\n");
    expect(whatText).toMatch(/CVE-2026-98432/);
    expect(whatText).toMatch(/mint|redeem/i);
    expect(whatText).toMatch(/precaution/i);
    const status = th.sections.find((s) => s.id === "status")!;
    const statusText = status.claims.map((c) => c.text).join("\n");
    expect(statusText).toMatch(/CONTAINED/i);
    expect(statusText).toMatch(/not RESOLVED/i);
    expect(statusText).toMatch(/not resumed|paused|Aave/i);
    const money = th.sections.find((s) => s.id === "money")!;
    expect(money.figures!.some((f) => /4,?320/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /4,?185/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /0\.5 ETH/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => f.confidence === "confirmed")).toBe(true);
    expect(money.figures!.some((f) => f.confidence === "estimate")).toBe(true);
    expect(collectUnsourcedClaimPaths(th)).toEqual([]);
  });

  it("Soft ACK #296 b14g / Core CONTAINED recovery Update: hard-fork clawback + residual Soft-locks + prior hold", () => {
    const b14g = getIncidentById("b14g-core-hardfork-recovery-2026-11-02")!;
    expect(b14g.status).toBe("CONTAINED");
    expect(b14g.status).not.toBe("RESOLVED");
    expect(b14g.amountSummary).toMatch(/68,?146,?177\.22/);
    expect(b14g.amountSummary).toMatch(/70\.2%/);
    expect(b14g.amountSummary).toMatch(/28\.9M|28\.90M/);
    expect(b14g.amountSummary).toMatch(/not distributed/i);
    expect(b14g.background?.protocolType).toBe("restaking");
    expect(b14g.background?.sizeMetrics?.length).toBeGreaterThan(0);
    const srcIds = new Set(b14g.sources.map((s) => s.id));
    for (const id of [
      "b14g-recovery-x",
      "corescan-recovery",
      "bitquery-b14g",
      "tokenpost-b14g",
      "pwn-b14g"
    ]) {
      expect(srcIds.has(id), id).toBe(true);
      expect(b14g.sources.find((s) => s.id === id)?.url.startsWith("https://")).toBe(true);
    }
    expect(b14g.sources.find((s) => s.id === "b14g-recovery-x")?.url).toContain(
      "2117155664980251068"
    );
    expect(b14g.sources.find((s) => s.id === "corescan-recovery")?.url).toContain(
      "0xb85095fE01C1d95da3B1df0998ff5eDDcC9ac064"
    );
    expect(b14g.sources.find((s) => s.id === "bitquery-b14g")?.url).toContain(
      "bitquery.io/investigations/b14g-hack"
    );
    expect(b14g.sources.find((s) => s.id === "tokenpost-b14g")?.url).toContain("46223");
    expect(b14g.sources.find((s) => s.id === "pwn-b14g")?.url).toContain(
      "b14g-core-staking-zero-withdrawal-drain-oct-2026"
    );
    const what = b14g.sections.find((s) => s.id === "what")!;
    const whatText = what.claims.map((c) => c.text).join("\n");
    expect(whatText).toMatch(/97,?045,?563/);
    expect(whatText).toMatch(/zero|0 CORE/i);
    expect(whatText).toMatch(/68,?146,?177\.22/);
    expect(whatText).toMatch(/0xb85095fE01C1d95da3B1df0998ff5eDDcC9ac064/);
    expect(whatText).toMatch(/fake recovery/i);
    const status = b14g.sections.find((s) => s.id === "status")!;
    const statusText = status.claims.map((c) => c.text).join("\n");
    expect(statusText).toMatch(/CONTAINED/i);
    expect(statusText).toMatch(/recovery in progress/i);
    expect(statusText).not.toMatch(/Status RESOLVED/);
    expect(statusText).toMatch(/not RESOLVED|do not flip to RESOLVED/i);
    expect(statusText).toMatch(/not been distributed|not distributed/i);
    expect(statusText).toMatch(/fake recovery/i);
    const money = b14g.sections.find((s) => s.id === "money")!;
    expect(money.figures!.some((f) => /68,?146,?177\.22/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /97,?045,?563/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /28\.90M|28\.9M/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /0xb85095fE01C1d95da3B1df0998ff5eDDcC9ac064/.test(f.amount))).toBe(
      true
    );
    expect(money.figures!.some((f) => /0 so far/i.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => f.confidence === "confirmed")).toBe(true);
    expect(money.figures!.some((f) => f.confidence === "estimate")).toBe(true);
    expect(incidents.map((i) => i.id).slice(4)).toEqual([
      "mercado-bitcoin-drain-2026-11-02",
      "btcpay-server-hot-wallet-sweeps-2026-11-01",
      "solana-mobile-skr-claim-dapp-store-phishing-2026-11-01",
      "zachxbt-eu-cex-theft-2026-11-01",
      "talis-protocol-injective-nft-exploit-2026-10-31",
      "vergex-account-drain-2026-10-31",
      "flap-kintsu-stonkbrokers-dns-frontend-2026-10-31",
      "threshold-tbtc-mint-redeem-pause-cve-2026-98432-2026-10-30",
      "binance-hot-wallet-2026-10-30",
      "polymarket-debugbear-rum-2026-10-29",
      "hifi-finance-governance-2026-10-28",
      "zklink-nova-bridge-2026-10-28",
      "tranchepool-avalanche-2026-10-28"
    ]);
    expect(collectUnsourcedClaimPaths(b14g)).toEqual([]);
    expect(collectOpsJargonPaths(b14g)).toEqual([]);
  });


  it("Soft ACK #301 ZachXBT EU CEX theft ACTIVE: Background-first + customer-side Soft-frame + product-safe copy + prior hold", () => {
    const eu = getIncidentById("zachxbt-eu-cex-theft-2026-11-01")!;
    expect(eu).toBeTruthy();
    expect(eu.status).toBe("ACTIVE");
    expect(eu.status).not.toBe("CONTAINED");
    expect(eu.status).not.toBe("RESOLVED");
    expect(eu.title).toBe(
      "Suspected $106M+ unauthorized withdrawals from EU entity exchange accounts (Nov 1)"
    );
    expect(eu.amountSummary).toMatch(/Active investigation/i);
    expect(eu.amountSummary).toMatch(/Monero/i);
    expect(eu.amountSummary).toMatch(/victim not publicly named/i);
    expect(eu.background?.protocolType).toBe("CEX");
    expect(eu.background?.sizeMetrics?.length).toBeGreaterThan(0);
    expect(eu.occurredAt).toBe("2026-11-01T12:25:00.000Z");
    const srcIds = new Set(eu.sources.map((s) => s.id));
    for (const id of [
      "zachxbt-tg",
      "bitquery-eu",
      "coindesk-eu",
      "defiant-eu",
      "techflow-eu",
      "cryptotimes-eu",
      "unchained-eu",
      "theblock-x-eu",
      "degennews-x-eu"
    ]) {
      expect(srcIds.has(id), id).toBe(true);
      expect(eu.sources.find((s) => s.id === id)?.url.startsWith("https://")).toBe(true);
    }
    expect(eu.sources.find((s) => s.id === "zachxbt-tg")?.url).toContain("t.me/investigations/372");
    expect(eu.sources.find((s) => s.id === "bitquery-eu")?.url).toContain(
      "bitquery.io/investigations/eu-106m-crypto-theft"
    );
    const what = eu.sections.find((s) => s.id === "what")!;
    const whatText = what.claims.map((c) => c.text).join("\n");
    expect(whatText).toMatch(/unnamed European entity/i);
    expect(whatText).toMatch(/Kraken, Crypto\.com, and OKX/);
    expect(whatText).toMatch(/customer-side compromise/i);
    expect(whatText).not.toMatch(/exchange was hacked/i);
    expect(whatText).toMatch(/not an exchange hot-wallet or treasury breach/i);
    expect(whatText).toMatch(/unsolicited recovery/i);
    expect(whatText).toMatch(/not Lazarus/i);
    const status = eu.sections.find((s) => s.id === "status")!;
    const statusText = status.claims.map((c) => c.text).join("\n");
    expect(statusText).toMatch(/ACTIVE/i);
    expect(statusText).toMatch(/not CONTAINED/i);
    expect(statusText).toMatch(/not RESOLVED/i);
    const money = eu.sections.find((s) => s.id === "money")!;
    expect(money.figures!.some((f) => /106/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /108\.80M/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /62\.98M/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /27,?553/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /78\.27M/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /Wagyu|Monero|LI\.FI/i.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => f.confidence === "confirmed")).toBe(true);
    expect(money.figures!.some((f) => f.confidence === "estimate")).toBe(true);
    const chains = eu.sections.find((s) => s.id === "chains")!;
    const chainsText = chains.claims.map((c) => c.text).join("\n");
    expect(chainsText).toMatch(/0xADd95cD98E0288ba69785E3151E1db86adF8Dd58/);
    expect(chainsText).toMatch(/0xd010cba790a6ab0048da18f2fbe8e3faf463a16a/);
    expect(incidents.filter((i) => i.id === "zachxbt-eu-cex-theft-2026-11-01")).toHaveLength(1);
    expect(incidents.map((i) => i.id).indexOf("zachxbt-eu-cex-theft-2026-11-01")).toBe(7);
    expect(collectUnsourcedClaimPaths(eu)).toEqual([]);
    expect(collectOpsJargonPaths(eu)).toEqual([]);
  });


  it("Soft ACK #303 Mercado Bitcoin drain ACTIVE: Background-first CEX + exchange custody Soft-frame + distinct from #301 + product-safe copy + prior hold", () => {
    const mb = getIncidentById("mercado-bitcoin-drain-2026-11-02")!;
    expect(mb).toBeTruthy();
    expect(mb.status).toBe("ACTIVE");
    expect(mb.status).not.toBe("CONTAINED");
    expect(mb.status).not.toBe("RESOLVED");
    expect(mb.title).toBe(
      "Mercado Bitcoin — multi-chain hot-wallet drain (~$40–49M, Nov 2)"
    );
    expect(mb.amountSummary).toMatch(/Active — Brazilian exchange/i);
    expect(mb.amountSummary).toMatch(/deposits and withdrawals paused/i);
    expect(mb.amountSummary).toMatch(/customers are covered/i);
    expect(mb.background?.protocolType).toBe("CEX");
    expect(mb.background?.sizeMetrics?.length).toBeGreaterThan(0);
    expect(mb.background?.sizeMetrics?.some((m) => /40.?49M|49M|40/.test(m.value))).toBe(true);
    expect(mb.occurredAt).toBe("2026-11-02T06:19:00.000Z");
    const srcIds = new Set(mb.sources.map((s) => s.id));
    for (const id of [
      "mb-update-1",
      "mb-destinations",
      "mb-x-1",
      "mb-x-2",
      "chainalysis-mb",
      "bitquery-mb",
      "coindesk-mb",
      "defiant-mb",
      "tokenpost-mb",
      "lookonchain-mb",
      "slowmist-mb"
    ]) {
      expect(srcIds.has(id), id).toBe(true);
      expect(mb.sources.find((s) => s.id === id)?.url.startsWith("https://")).toBe(true);
    }
    expect(mb.sources.find((s) => s.id === "chainalysis-mb")?.url).toContain(
      "chainalysis-response-mercado-bitcoin"
    );
    expect(mb.sources.find((s) => s.id === "bitquery-mb")?.url).toContain(
      "bitquery.io/investigations/mercado-bitcoin-hack"
    );
    const what = mb.sections.find((s) => s.id === "what")!;
    const whatText = what.claims.map((c) => c.text).join("\n");
    expect(whatText).toMatch(/Mercado Bitcoin, Brazil/);
    expect(whatText).toMatch(/\$40–49 million|\$40-49 million|40–49/);
    expect(whatText).toMatch(/unauthorized signing of ordinary withdrawals/i);
    expect(whatText).toMatch(/not a smart-contract bug/i);
    expect(whatText).toMatch(/customers will not lose funds/i);
    expect(whatText).toMatch(/no personal data was leaked/i);
    expect(whatText).toMatch(/\$9–11 million|\$9-11 million|9–11/);
    expect(whatText).toMatch(/separate from a concurrent report/i);
    expect(whatText).toMatch(/unnamed European entity/i);
    expect(whatText).toMatch(/exchange custody|signing compromise|signing pipeline|deposit key/i);
    expect(whatText).not.toMatch(/customer-side compromise/i);
    expect(whatText).not.toMatch(/BitMart/i);
    expect(whatText).not.toMatch(/linked to Binance/i);
    expect(whatText).not.toMatch(/Soft ACK|#303|#301/i);
    const status = mb.sections.find((s) => s.id === "status")!;
    const statusText = status.claims.map((c) => c.text).join("\n");
    expect(statusText).toMatch(/ACTIVE/i);
    expect(statusText).toMatch(/not CONTAINED/i);
    expect(statusText).toMatch(/not RESOLVED/i);
    expect(statusText).toMatch(/unnamed European entity/i);
    const money = mb.sections.find((s) => s.id === "money")!;
    expect(money.figures!.some((f) => /40.?49M|49M/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /38M/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /48\.5M/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /9.?11M|11M/.test(f.amount))).toBe(true);
    expect(money.figures!.some((f) => /0x5cc7|0x5cc7787778b4d20a947dcc53b41f593cfd27d548/.test(f.amount))).toBe(
      true
    );
    expect(money.figures!.some((f) => f.confidence === "confirmed")).toBe(true);
    expect(money.figures!.some((f) => f.confidence === "estimate")).toBe(true);
    const chains = mb.sections.find((s) => s.id === "chains")!;
    const chainsText = chains.claims.map((c) => c.text).join("\n");
    expect(chainsText).toMatch(/0xe485e7A70b1131216Cb47CA4555c4Bbb2C742478/);
    expect(chainsText).toMatch(/19qGpsHvzh1t6pVi526XNNkh6hW6prDZp/);
    expect(chainsText).toMatch(/3YX6WHncP1Ra4AotE9YLawFt4nPmxyux288FWXkEW97J/);
    expect(chainsText).toMatch(/TEX3HuDRHRa3tnYpy96M4UfSx62VhDyA5L/);
    // Distinct Soft IDs — never reuse ZachXBT Soft ID
    expect(incidents.filter((i) => i.id === "mercado-bitcoin-drain-2026-11-02")).toHaveLength(1);
    expect(incidents.filter((i) => i.id === "zachxbt-eu-cex-theft-2026-11-01")).toHaveLength(1);
    expect(mb.id).not.toBe("zachxbt-eu-cex-theft-2026-11-01");
    expect(incidents.map((i) => i.id).indexOf("mercado-bitcoin-drain-2026-11-02")).toBe(4);
    expect(collectUnsourcedClaimPaths(mb)).toEqual([]);
    expect(collectOpsJargonPaths(mb)).toEqual([]);
  });


  it("appends sourced incidents after 2026-11-02 newest first", () => {
    expect(incidents[0]!.occurredAt > "2026-11-02").toBe(true);
    expect(incidents[0]?.id).toBe("chainflip-btc-eth-vault-exploit-2026-11-21");
    expect(getIncidentById("signalplus-teams-api-keys-2026-11-04")).toBeTruthy();
    expect(getIncidentById("gnosis-pay-legacy-card-breach-2026-11-03")).toBeTruthy();
    for (const id of [
      "chainflip-btc-eth-vault-exploit-2026-11-21",
      "signalplus-teams-api-keys-2026-11-04",
      "gnosis-pay-legacy-card-breach-2026-11-03"
    ]) {
      const inc = getIncidentById(id)!;
      expect(inc.sources.length).toBeGreaterThan(0);
      expect(collectUnsourcedClaimPaths(inc)).toEqual([]);
    }
  });

  it("collectUnsourcedClaimPaths flags empty or unknown source ids", () => {
    const base = getIncidentById("binance-hot-wallet-2026-10-30")!;
    const bad: typeof base = {
      ...base,
      id: "bad",
      background: {
        protocolType: "other",
        sizeMetrics: [
          {
            label: "TVL",
            value: "$1",
            confidence: "estimate",
            sourceIds: ["missing-tvl"]
          }
        ],
        notes: [{ text: "unsourced note", sourceIds: [] }]
      },
      sections: [
        {
          id: "what",
          title: "What",
          claims: [{ text: "unsourced", sourceIds: [] }],
          bullets: [{ text: "unknown", sourceIds: ["nope"] }],
          figures: [
            {
              label: "x",
              amount: "1",
              confidence: "estimate",
              sourceIds: ["bbc", "missing"]
            }
          ]
        }
      ]
    };
    const paths = collectUnsourcedClaimPaths(bad);
    expect(paths.length).toBe(5);
    expect(paths.some((p) => p.includes("background.sizeMetrics"))).toBe(true);
    expect(paths.some((p) => p.includes("background.notes"))).toBe(true);
  });
});
