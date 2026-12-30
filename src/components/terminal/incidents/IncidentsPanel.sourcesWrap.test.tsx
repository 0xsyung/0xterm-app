// @vitest-environment jsdom
/**
 * @file IncidentsPanel.sourcesWrap.test.tsx
 * @description 29 Dec morning QA item 2: Sources index links wrap between words.
 * @license Proprietary / All Rights Reserved
 * © 2026 0xTERM. All rights reserved. Unauthorized copying or distribution is strictly prohibited.
 */
import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { THEMES } from "../constants";
import IncidentsPanel from "./IncidentsPanel";
import { incidents } from "./corpus";

const theme = THEMES.finance ?? Object.values(THEMES)[0]!;

function openReport(id: string) {
  for (let i = 0; i < 5; i++) {
    const row = screen.queryByTestId(`incident-row-${id}`);
    if (row) {
      fireEvent.click(row);
      return;
    }
    const next = screen.queryByTestId("incident-next") as HTMLButtonElement | null;
    if (!next || next.disabled) break;
    fireEvent.click(next);
  }
  throw new Error(`report ${id} not found`);
}

describe("Sources index word wrap (29 Dec item 2)", () => {
  it("Sources index links in every report carry no break-all or overflow-wrap:anywhere and show the stored title", () => {
    expect(incidents.length).toBeGreaterThan(0);
    for (const incident of incidents) {
      render(<IncidentsPanel theme={theme} onClose={vi.fn()} />);
      openReport(incident.id);
      const index = screen.getByTestId("incident-sources-index");
      const links = within(index).getAllByRole("link");
      expect(links.length).toBe(incident.sources.length);
      links.forEach((a, i) => {
        const stored = incident.sources[i]!;
        const cls = a.getAttribute("class") ?? "";
        expect(cls.split(/\s+/)).not.toContain("break-all");
        expect(cls).not.toMatch(/overflow-wrap\s*:\s*anywhere/);
        expect(cls).not.toMatch(/break-anywhere|wrap-anywhere/);
        expect(cls).not.toContain("hyphens-auto");
        expect(a.textContent).toBe(stored.title);
        expect(a.getAttribute("href")).toBe(stored.url);
        expect(a.getAttribute("target")).toBe("_blank");
        expect(a.getAttribute("rel")).toBe("noopener noreferrer");
        const li = a.closest("li");
        expect(li?.className).toContain("min-h-[44px]");
      });
      cleanup();
    }
  });

  it("Chainflip Part 1 Sources link keeps the stored title with Vault whole", () => {
    render(<IncidentsPanel theme={theme} onClose={vi.fn()} />);
    openReport("chainflip-btc-eth-vault-exploit-2026-11-21");
    const index = screen.getByTestId("incident-sources-index");
    const link = within(index)
      .getAllByRole("link")
      .find((a) => a.textContent?.includes("Vault"));
    expect(link).toBeTruthy();
    expect(link!.textContent).toBe(
      "Chainflip — Incident Report Part 1: Bitcoin and Ethereum Vault Exploit"
    );
    expect(link!.textContent).not.toMatch(/[\u00ad\u200b]/);
    expect(link!.getAttribute("class")).not.toContain("break-all");
    cleanup();
  });

  it("leaves inline [source] citations unchanged", () => {
    render(<IncidentsPanel theme={theme} onClose={vi.fn()} />);
    openReport("chainflip-btc-eth-vault-exploit-2026-11-21");
    const cites = screen
      .getByTestId("incident-detail")
      .querySelectorAll('a[data-testid^="incident-source-"]');
    const inline = Array.from(cites).filter(
      (a) => !screen.getByTestId("incident-sources-index").contains(a)
    );
    expect(inline.length).toBeGreaterThan(0);
    for (const a of inline) {
      expect(a.getAttribute("class")).toContain("break-all");
      expect(a.getAttribute("class")).toContain("[overflow-wrap:anywhere]");
    }
    cleanup();
  });
});
