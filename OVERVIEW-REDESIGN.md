# Overview design review

Approved design direction

The first glance should land on the selected instrument, then the latest report. The second glance should reveal the age and basis of each number. Keep the existing workspace and shortcuts. This plan covers presentation. [DESIGN.md](DESIGN.md) describes the current implementation.

## What to change first

In the supplied dark screenshot, a bright blue row, repeated logo tiles, luminous buttons and a ruled chart all compete with the price. The biggest object on screen is a diagonal between just two fund marks. The date is small and the separate $159B tender valuation sits below a large plot. A reader could mistake two disclosures for a continuous market price.

The [stylesheet](src/overview/style.css) gives both themes a colored frame, two ambient gradients and several layers of reflection and shadow. Even the sticky bar is 94% opaque behind the glass controls. That leaves little scenery for the glass to pick up. The light proposal follows a review of those styles. Verify it against a rendered baseline in the first design pass.

## Art direction

Use graphite and warm white with a single cool selection accent. Let the chart line, typography and space define the center. Use one continuous canvas with two faint vertical seams. Remove the outer stroke, panel shadow, tinted column headers and most horizontal rules. Retain a divider under column labels and at meaningful group changes. Give the watchlist and Wire the same top baseline.

| Role | Dark | Light |
| --- | --- | --- |
| Outer frame | #0D0E0F | #F4F3F0 |
| Reading surface | #141516 | #FFFFFF |
| Hover surface | #202123 | #F5F5F3 |
| Primary text | #F4F3EF | #191A1C |
| Metadata | #A4A6A8 | #606366 |
| Focus and selected edge | #9BBCFF | #245BC2 |
| Gain | #63D6A1 | #08754E |
| Loss | #FF8985 | #B73338 |

Calculated contrast on the reading surface in table order from primary text through loss is 16.5, 7.5, 9.6, 10.2 and 8.0 to one in dark mode and 17.4, 6.0, 6.3, 5.7 and 5.9 to one in light mode. Recheck hover, selection and composited glass separately. In light mode keep the chart paper white, draw a graphite trace and use a fine shadow under floating controls. In dark mode use an off-white trace and a catchlight along the top edge of glass. Avoid glowing lines.

**Upper left** — Set the actual heading in [main.tsx](src/overview/main.tsx) to lowercase **terminal**. Try the existing Inter Variable at 18px, weight 620, tracking −0.045em, with a short stationary baseline stroke after the l, 7 × 2px, spaced 3px away. Draw the stroke in CSS in currentColor at 65% opacity. Keep it out of the accessible name. Compare with plain lowercase at actual size and drop the stroke if it reads as an input cursor. Keep the browser title and other strings unchanged.

**Type** — Keep tabular figures. Try 34/38px at weight 560 for the value, 19/24px for the name, 14/19px for headlines, 13/18px for rows and 12/16px for metadata. Reserve semibold for identifiers and headlines. Align units on the value baseline. Use 4px spacing increments.

**Glass** — Give the sticky toolbar a single translucent surface. Recess search slightly within it and render appearance as a quiet icon with a named menu showing System, Light and Dark. Use flat text and chevrons for sort and publisher. Let the search palette and mobile dock carry the strongest material effect. Start with 20px backdrop blur, 70% neutral fill, a single 1px upper highlight and a soft contact shadow. Increase opacity over busy rows. Keep menu text on a denser surface. Avoid stacking blurs. Use a solid equivalent for reduced transparency or unsupported blur. Test a 150ms fade and 4px lift on opening search, instant under reduced motion.

## Interaction priorities

1. **Read the observation.** Place the latest date and freshness beside the unit or immediately below it. Show the comparison window with the signed change. Keep full provenance in Data source. Give the macro strip a shared alignment for names, values and changes. Label daily observations and keep stale dates visible. Keep — for missing comparisons and expose the reason on focus or tap when known.
2. **Match the chart to the evidence.** For Stripe, lead with “Stripe · Private”, “67.03 USD per share” and “Common stock · Fund mark · 31 Oct 2026”. Show the two dated marks on a compact time axis with directly labeled dots, no connecting line, no scrubber and no repeated low/high/count block. Put the tender valuation in its own labeled row with its own source and date when available. Never compare unlike share classes or valuation bases. For one point show a dated observation. For none show the coverage gap. For dense history keep the large interactive chart, quiet horizontal guides, exact inspection times, range controls and attribution. Keep the latest value distinct from the inspected point.
3. **Scan the list.** Start at 40px rows with a 20px optical logo area. Remove uniform tile backgrounds except where contrast requires one. Use a 2px selected edge and faint neutral fill. Keep grips discoverable on touch and keyboard focus, subdued at rest. Align values right. Show thin sparklines only for comparable histories with a stated window and sufficient width. Preserve reorder and manual sort.
4. **Read more headlines.** Lead each item with a full headline, followed by publisher and publication time. Collapse permitted excerpts into the existing disclosure. Keep original links and required credits. Preserve scroll position when new stories arrive and offer a count button to return to the top. Keep chronological order and avoid suggesting a story caused a move.
5. **Keep context on small screens.** At 1440px try 300px / flexible / 344px columns with 16px outer insets. Preserve the current intermediate layout below 1100px and the continuous page at 800px and below. At 320px use a compact search trigger, wrap the quote metadata, and keep the dock clear of content and focus. Keep Chart, Watchlist and Wire as local jumps.

## Review sequence

- **First proof** — Capture the same Stripe and dense BTC states before and after at 1440 × 900 in both themes. Review the lowercase title, alignment, glass at rest and glass above scrolling text. Approve the material and type before extending them.
- **Sort by change** — Label each comparison basis, keep the highest value first within each group, and place unavailable comparisons last.
- **Interaction proof** — Walk through search → selection → chart inspection → source → Wire → return. Include daily Treasury, stale and unavailable fixtures. Check that incoming updates preserve selection, focus and scroll. Verify Cmd/Ctrl+K, arrows, Enter, Escape, Cmd/Ctrl+B, keyboard reorder and touch equivalents.
- **Release check** — Test 320, 390, 800, 1099, 1100, 1440 and 1920px, both themes, 200% zoom, increased contrast, reduced motion and reduced transparency. Check small text at 4.5:1 and meaningful graphical marks at 3:1 on actual backgrounds. Inspect scroll performance with the palette open. Compare identical fixture values, units, timestamps and source links before and after.
- **Five-second test** — Show five readers a dense fixture briefly. Ask which instrument moved, over what period, how fresh it was and what the latest headline reported. Aim for four complete answers. Repeat with Stripe and require all five to identify the figure as a dated fund mark. These tests are proposed.

## Research behind the decisions

- [Apple · Meet Liquid Glass](https://developer.apple.com/videos/play/wwdc2025/219/) explains how controls respond to scrolling content. Apply that separation to the toolbar, palette and dock. The CSS values above are prototype settings.
- [Linear · How we redesigned the Linear UI](https://linear.app/now/how-we-redesigned-the-linear-ui) describes adjusting alignment, hierarchy and density together. Start with shared baselines and quieter controls before changing column widths.
- [Apple Stocks on Mac](https://support.apple.com/en-euro/guide/stocks/st96acfa8842/8.0/mac/27) pairs a persistent list with the selected chart and news. Preserve the fast switch between instruments.
- [WCAG text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) and [graphical contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) inform the release checks.
