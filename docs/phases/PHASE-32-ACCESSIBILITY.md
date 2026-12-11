# Phase 32 — Accessibility: contrast palette, viewport zoom, drawer focus

Date: 2026-12-11. Trigger: PageSpeed Insights on the home page —
Performance 100, Best Practices 100, SEO 100, Accessibility 83 mobile /
85 desktop (Osijo's run). The PageSpeed API quota was exhausted, so the
audit was done from source: WCAG contrast ratios computed for every
text/background pair on the home page, header/drawer and public
storefront, plus the structural Lighthouse checks.

## Findings

- Colour contrast (needs 4.5:1 for normal text): primary green text
  #128a3e on white 4.44; white on primary button #16a34a 3.30; eyebrow
  #0b9563 3.82; muted small text #7b8a89 3.35, #8a9791 3.04, drawer
  #98a4a0/#a4afaa ~2.5; step numbers #b6c4bc 1.81. Storefront: white on
  #0aa468 3.22, eyebrow #129463 3.86, meta #718078 4.15, small print
  #89988f 3.02, selected-plan button white on #08a66b 3.15.
- Viewport had maximum-scale=1, disabling pinch zoom (meta-viewport).
- The nav drawer was aria-hidden while closed but its links stayed
  keyboard-focusable (aria-hidden-focus).
- Step action links were ~16px tall (target-size).
- Footer links were distinguished from surrounding text by colour only
  (link-in-text-block).

## Changes (palette is site-wide, so every page lifts)

- #128a3e and #16a34a → #15803d (5.02:1 on white, 4.52 on the active-nav
  tint; white text on it 5.02); hover green → #166534.
- Storefront greens #0aa468/#08a66b/#129463 → #087e58 (5.08:1); its hover
  → #065f43. Eyebrow #0b9563 → #0a7a52 (5.36:1).
- Muted text #7b8a89/#8a9791/#98a4a0/#a4afaa/#6b7b73/#718078/#89988f →
  #5f7168 (5.19:1 on white, 4.74+ on the site's tinted backgrounds).
- Step numbers #b6c4bc → #66736f (4.94:1). Amber icon #d58a18 → #9a6206.
- client/index.html: maximum-scale removed; zoom works again.
- SiteHeader drawer: inert while closed, so focus cannot enter it.
- Home step links get vertical padding (24px target); footer links are
  underlined, not colour-only.

## Verification

- tsc clean; full suite 359/359; production build passes; built
  index.html carries the zoomable viewport.
- Every replacement colour verified ≥4.5:1 against white and the site's
  tinted backgrounds (#f6f7f6, #eaf6ef, #eef7f1) by computation.
- Final score needs a fresh PageSpeed run (API quota exhausted at audit
  time) — Osijo to re-run and confirm Accessibility.
