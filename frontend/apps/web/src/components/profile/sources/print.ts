// What a printed profile page or card wears: the light theme's colours, whatever the screen's theme, so "Save as PDF"
// gives the same paper in light and dark.

/** The light theme's variables, for a `@media print` rule on the printed element. */
export const PRINT_LIGHT_VARS = `
    color-scheme: light;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
    --app-bg: 255 255 255; --app-surface: 255 255 255; --app-surface-sunken: 243 244 246;
    --app-border: 229 231 235; --app-border-subtle: 243 244 246; --app-border-strong: 209 213 219;
    --app-text: 17 24 39; --app-text-strong: 31 41 55; --app-text-secondary: 78 85 99; --app-text-muted: 95 103 117;
    --color-link: #0369A1;
    --color-identity-home: #15803D; --color-identity-business: #7C3AED; --color-identity-personal: #0369A1;
`;

/**
 * Prints only the element with class `name` (and what is inside it): everything else on the page is not printed,
 * and the element's ancestors become plain blocks, so no bar, menu, sheet or frame of the app comes along. A copy
 * inside a hidden container (a server-rendered stream React never revealed, a page kept for Back) stays hidden, so
 * the page prints once.
 */
export function printOnly(name: string): string {
  return `
  html, body { background: #fff !important; }
  body *:not(:has(.${name})):not(.${name}):not(.${name} *) { display: none !important; }
  body [hidden], body [hidden] * { display: none !important; }
  body *:has(.${name}):not([hidden]):not([hidden] *) {
    display: block !important; position: static !important; margin: 0 !important; padding: 0 !important;
    width: auto !important; max-width: none !important; min-height: 0 !important; height: auto !important;
    overflow: visible !important; border: 0 !important; box-shadow: none !important; background: #fff !important;
    transform: none !important;
  }
  .${name} {${PRINT_LIGHT_VARS}}`;
}
