# Terminal design

Markets sets the visual standard for the app. Reuse its workspace frame, reading surfaces, section headers, controls, tabular figures, instrument identity, and chart and source components where they fit. Use headings for sections people need to find. Every label should help someone read the data or take an action.

## Surface hierarchy

- **Frame and data.** Use graphite in dark mode and warm white in light mode. Put the watchlist, chart and Wire on one solid reading surface with fine seams between columns. Use tabular figures and reserve color for focus, selection and signed moves.
- **Glass.** Apply neutral translucency, a soft shadow and an upper highlight to the sticky toolbar, search palette and mobile dock. Use a denser surface for source disclosures and solid surfaces when backdrop blur is unavailable or reduced transparency is preferred. Keep sort and publisher controls visually quiet. [Apple HIG on materials](https://developer.apple.com/design/human-interface-guidelines/materials) · [Meet Liquid Glass](https://developer.apple.com/videos/play/wwdc2025/219/)

## Light and dark palettes

Semantic tokens in the [Overview stylesheet](../src/overview/style.css) set the palette. Appearance follows the system on the first visit. The header button switches to the opposite theme and remembers the user's choice.

| Role | Light | Dark |
| --- | --- | --- |
| Frame | `#F4F3F0` | `#0D0E0F` |
| Reading surface | `#FFFFFF` | `#141516` |
| Primary text | `#191A1C` | `#F4F3EF` |
| Metadata | `#606366` | `#A4A6A8` |
| Focus and selection | `#245BC2` | `#9BBCFF` |
| Chart line | `#303234` | `#E4E3DE` |
| Positive / negative | `#08754E` / `#B73338` | `#63D6A1` / `#FF8985` |

Check composited surfaces at 4.5:1 for small text and 3:1 for meaningful graphical marks. Keep signs alongside red and green. [WCAG text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) · [WCAG graphical contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)

## Chart and source presentation

- Lead with instrument name, ticker, value, unit, and the signed change alongside its comparison basis. Surface the observation time and provide provenance through **Data source**. Identify retained values as last known. The [source catalog](SOURCES.md) records differences in feed cadence and coverage. Show an explicit state when a quote or range is unavailable.
- Give supported instruments 1D, 1W, 1M, and All ranges. For daily Treasury and WTI series, 1D selects the latest release day. Longer ranges use published observations. Plot actual timestamped values and label shorter coverage. Keep oracle rounds, daily releases, and trades distinct in both the API and the chart.
- Label history in the unit the source supplies. A USD quote and a WETH pool history are separate measurements. Use seconds when multiple points fall in the same displayed minute. Reserve candlesticks for actual open, high, low, and close values.
- Keep the Tendies quote and chart in the same positions as other crypto instruments. Put Robinhood Chain pool and contract metadata in the disclosure below the chart and label its price history in WETH.
- Show comparable private-company fund marks as points with a dashed guide on a compact price chart, with a dated record for a single mark. Give the issuer valuation a separate row with its own date and source.
- Keep the Wire chronological. Lead with the headline, followed by publisher and publication time. Put excerpts in a disclosure and keep credits visible. Offer a new-headlines button when stories arrive above the current reading position.

## Interaction and review

On wider desktops, place Movers before Connect and the appearance toggle at the right edge. Movers shows the largest gain and loss among tracked non-stale percentage changes measured against each instrument’s previous oracle update. Each ticker opens its chart.

The watchlist lists the selected type and sort order directly in the two dropdowns. Click Value or Change to sort descending, then click again to sort ascending. Missing values stay at the bottom. Listed-stock Change uses completed regular-session closes and shows a dash if those closes are unavailable. The watchlist's seven-day charts use weekly history from the same endpoint as the instrument detail. Keep the horizontal scale fixed, leave gaps at the ends of the observed interval and show a dash when there is insufficient coverage. The tooltip identifies the source, unit and observed dates.

The MVP desktop layout puts the market strip directly below the header, with Watchlist on the left, the selected instrument in the center, and Wire on the right. The macro strip includes SPY and QQQ as ETFs with their own USD reference quotes and moves. Terminal opens on SPY. Each ETF detail links to its tracked benchmark on TradingView. Keep the three columns visible within the desktop viewport. Let each panel scroll when its content exceeds the available height. Give the chart room to grow on taller displays while keeping the market strip to one row.

Use Command or Ctrl + K to search by ticker or name, arrows and Enter to select, and Escape to close. The layout follows viewport width. At 1100px and above, the divider controls resize and collapse the Watchlist and Wire. Keep the theme toggle at the right edge of the header. At 800px and below, a floating glass dock tracks the current section and jumps to Chart, Watchlist, or Wire. Keep one continuous scroll surface and leave space below the last headline for the dock. Intermediate widths keep the chart above the watchlist alongside Wire.

A watchlist row pairs the asset logo with its ticker and name, or with the company name and “Private” for private entries without a ticker. Keep the basis and date in the instrument detail. Sort the displayed changes from largest to smallest with unavailable changes last. The type filter defaults to all instruments and can show equities, crypto or private marks. Reordering a filtered list preserves the slots of hidden instruments. The change basis remains available on each row and in the instrument detail. At wider desktop widths, show a seven-day line for comparable reference observations where available. The whole row selects the instrument. **Custom** offers a dedicated grip for drag, keyboard and menu-based reordering. The OpenAI Blossom asset belongs to OpenAI. [OpenAI brand assets](https://openai.com/brand/)

Review a change in both themes, at 320px, 1440px, and 1920px. Test keyboard search, panel resizing and responsive watchlist placement, selectors, chart range selection, the source disclosure, reduced motion, and reduced transparency. Verify that actual data survives the layout change and that a missing series displays an honest empty state.

For Alpha, review the actual launch list and selected evidence together. Check that the table aligns with the header, the selected row is visible, long identifiers wrap in the evidence pane, and the narrow layout uses one scroll surface. Inspect the rendered page in Chrome before handing off a visual change.

## Alpha, Trade and Portfolio

Keep Alpha’s shortlist compact with a specific reason to investigate each token. When a token is selected, put identity, market observations and the chart in the main reading column. Keep the qualifying evidence and linked receipts within reach. Distinguish marks, estimates, activity, rank and coverage. [Alpha contract](ALPHA.md)

Give Trade one legible ticket with an explicit network, quote terms, signing state and receipt. Label test assets and simulations in the ticket. Portfolio uses the shared wallet and the same compact reading surfaces for balances, source, freshness and connection states. [Trade contract](TRADE-PLAN.md)
