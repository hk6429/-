import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

async function readStyles(): Promise<string> {
  return readFile("src/app/globals.css", "utf8");
}

describe("phone-first design system", () => {
  it("uses primitive, semantic, and component token layers", async () => {
    const css = await readStyles();

    expect(css).toContain("--primitive-green-600: #315c4f");
    expect(css).toContain(
      "--color-action: var(--primitive-green-600)",
    );
    expect(css).toContain(
      "--button-primary-bg: var(--color-action)",
    );
    expect(css).toContain("--card-bg: var(--color-surface)");
    expect(css).toContain("--ink: var(--color-text)");
    expect(css).toContain("--brand: var(--color-action)");
  });

  it("defines the required component hooks and semantic variants", async () => {
    const css = await readStyles();
    const requiredSelectors = [
      ".app-header",
      ".brand-lockup",
      ".brand-mark",
      ".header-context",
      ".header-actions",
      ".button-primary",
      ".button-secondary",
      ".button-tertiary",
      ".button-danger",
      ".status-banner",
      ".status-chip",
      ".empty-state",
      ".home-dashboard",
      ".sync-card",
      ".sync-choice-grid",
      ".sync-choice",
      ".case-group",
      ".case-card",
      ".case-card-header",
      ".case-card-meta",
      ".case-card-actions",
      ".case-more",
      ".settings-panel",
      ".trust-center",
      ".password-field",
      ".password-control",
      ".password-toggle",
      ".lock-hero",
      ".recovery-details",
      ".modal-actions",
      ".flow-progress",
      ".visually-hidden",
      ".save-status",
    ];

    for (const selector of requiredSelectors) {
      expect(css, `missing ${selector}`).toContain(selector);
    }

    expect(css).toMatch(
      /\.button-danger\s*\{[^}]*background:\s*var\(--button-danger-bg\)/,
    );
    expect(css).toMatch(
      /\.error-message,[\s\S]*?color:\s*var\(--color-danger-text\)/,
    );
    expect(css).toMatch(
      /\.status-banner\[data-tone="success"\],[\s\S]*?background:\s*var\(--color-success-surface\)/,
    );
  });

  it("keeps phone layouts single-column with 44px targets", async () => {
    const css = await readStyles();

    expect(css).toMatch(
      /\.draft-options\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/,
    );
    expect(css).toMatch(
      /\.home-dashboard\s*\{[\s\S]*?grid-template-columns:\s*minmax\(0,\s*1fr\)/,
    );
    expect(css).toMatch(
      /button,[\s\S]*input,[\s\S]*textarea,[\s\S]*select\s*\{[\s\S]*?min-height:\s*var\(--touch-target\)/,
    );
    expect(css).toContain("--touch-target: 44px");
    expect(css).toContain(":focus-visible");
  });

  it("gives the phone action dock two secondary slots and a full-width primary action", async () => {
    const css = await readStyles();

    expect(css).toMatch(
      /\.flow-screen\s*\{[^}]*padding-bottom:\s*calc\([^}]*safe-area-inset-bottom/,
    );
    expect(css).toMatch(
      /\.flow-actions\s*\{[\s\S]*?position:\s*fixed[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)[\s\S]*?safe-area-inset-bottom/,
    );
    expect(css).toMatch(
      /\.flow-actions\s*>\s*button:last-child\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/,
    );
    expect(css).not.toMatch(
      /\.(?:preview|follow-up)-step[\s\S]*button:last-of-type\s*\{[\s\S]*?position:\s*fixed/,
    );
  });

  it("adds distinct tablet and desktop layouts without scattering the whole home page", async () => {
    const css = await readStyles();

    expect(css).toMatch(
      /@media\s*\(min-width:\s*48rem\)[\s\S]*?\.draft-options\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/,
    );
    expect(css).toMatch(
      /@media\s*\(min-width:\s*48rem\)[\s\S]*?\.flow-actions\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/,
    );
    expect(css).toMatch(
      /@media\s*\(min-width:\s*48rem\)[\s\S]*?\.case-overview-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/,
    );
    expect(css).toMatch(
      /@media\s*\(min-width:\s*48rem\)[\s\S]*?\.home-hero\s*\{[^}]*flex-direction:\s*row/,
    );
    expect(css).not.toMatch(
      /\.home-dashboard\s*\{[^}]*grid-template-columns:\s*repeat\(3,/,
    );
    expect(css).toMatch(
      /\.home-dashboard\s*\{[^}]*max-width:\s*72rem[^}]*align-content:\s*start/,
    );
    expect(css).toMatch(
      /\.screen\s*\{[\s\S]*?max-width:\s*var\(--content-app-width\)/,
    );
  });

  it("supports 200% reflow and narrow viewports without fixed content widths", async () => {
    const css = await readStyles();

    expect(css).toMatch(/@media\s*\(max-width:\s*40rem\)/);
    expect(css).toMatch(/@media\s*\(max-width:\s*22rem\)/);
    expect(css).toMatch(
      /@media\s*\(max-width:\s*22rem\)[\s\S]*?\.flow-actions\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/,
    );
    expect(css).toMatch(
      /\.screen\s*\{[\s\S]*?width:\s*100%[\s\S]*?min-width:\s*0/,
    );
    expect(css).toMatch(
      /input:not\(\[type="radio"\]\):not\(\[type="checkbox"\]\),[\s\S]*?width:\s*100%[\s\S]*?min-width:\s*0/,
    );
    expect(css).toContain("overflow-wrap: anywhere");
  });
});
