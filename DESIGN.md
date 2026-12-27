# Terminal design

Terminal is the working product name. The Overview is a market research workspace with a ticker search, market strip, instrument chart, watchlist, and publisher wire. A reader should be able to scan prices, select an instrument, and compare observations without leaving the page.

## Surface hierarchy

- **Frame.** Use a softly lit blue-gray background in light mode and deep slate in dark mode. Cool and warm ambient tones give the elevated controls something to pick up.
- **Data.** Keep the market strip, chart, watchlist, and Wire on solid or near-solid surfaces. Use thin section dividers, restrained borders, and tabular figures. Use an accent outline or fill for selection and focus.
- **Glass.** Use translucent material on the sticky toolbar controls, command palette, chart range switcher, and compact selectors. Layer backdrop blur, a soft rim, and a short shadow. Use more opaque glass where a surface contains text or sits over a chart. The sticky toolbar should remain legible as content scrolls below it. [Apple HIG on materials](https://developer.apple.com/design/human-interface-guidelines/materials) · [Meet Liquid Glass](https://developer.apple.com/videos/play/wwdc2025/219/)

## Light and dark palettes

The palette is defined in [the Overview stylesheet](src/overview/style.css). Use semantic tokens so controls, charts, and panels switch together. Match the operating system initially and preserve an explicit theme choice. Set the preference before the first app render. [Apple HIG on color](https://developer.apple.com/design/human-interface-guidelines/color/) · [Apple HIG on Dark Mode](https://developer.apple.com/design/human-interface-guidelines/dark-mode)

| Role | Light | Dark |
| --- | --- | --- |
| Frame | `#dee4ef` | `#171d29` |
| Data panel | `#fcfdff` | `#212734` |
| Section band | `#f4f6fb` | `#282f3d` |
| Primary ink | `#202737` | `#f4f6fc` |
| Secondary ink | `#535f74` | `#b9c3d6` |
| Selection and focus | `#194ea3` | `#a5caff` |
| Chart line | `#4d5e78` | `#d5dfef` |
| Positive / negative | `#206747` / `#a93448` | `#96dcba` / `#f9a7b1` |

Primary text on the solid data panel measures about **14.7:1** in light mode and **13.8:1** in dark mode. Secondary text measures **6.3:1** and **8.4:1**. Test rendered glass separately against content behind it. Target at least 4.5:1 for small text and 3:1 for meaningful control boundaries and chart marks. Keep signs alongside red and green. Provide solid material when transparency is reduced and stronger boundaries when increased contrast is requested. [WCAG text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) · [WCAG non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)

## Chart and source presentation

- Lead with instrument name, ticker, value, unit, and change. Keep source, timestamp, and comparison basis behind the compact, keyboard-accessible **Data source** info control. Show an explicit state when a quote or range is unavailable.
- Give supported instruments 1D, 1W, 1M, and All ranges. For daily Treasury and WTI series, 1D selects the latest release day. Longer ranges use published observations. Plot actual timestamped values and label shorter coverage. Keep oracle rounds, daily releases, and trades distinct in both the API and the chart.
- Label history in the unit the source supplies. A USD quote and a WETH pool history are separate measurements. Use seconds when multiple points fall in the same displayed minute. Reserve candlesticks for actual open, high, low, and close values.
- Keep the Wire chronological. Use the publisher name and publication time on each row. Put a publisher-supplied excerpt and required credits inside the item. Show a publisher filter when multiple sources are available.

## Interaction and review

The MVP desktop layout puts the market strip directly below the header, with Watchlist on the left, the selected instrument in the center, and Wire on the right. Keep the three columns visible within the desktop viewport. Let each panel scroll when its content exceeds the available height. Give the chart room to grow on taller displays while keeping the market strip to one row.

Use Command or Ctrl + K to search by ticker or name, arrows and Enter to select, and Escape to close. At 1100px and above, Command or Ctrl + B moves the watchlist below the chart or restores it to the left and preserves that choice across visits. Put the matching expand control at the top right of the instrument panel and keep the theme selector at the right edge of the header. At 800px and below, a floating glass dock tracks the current section and jumps to Chart, Watchlist, or Wire. Keep one continuous scroll surface and leave space below the last headline for the dock. Intermediate widths keep the chart above the watchlist alongside Wire.

A watchlist row pairs the asset logo with its ticker and name, or with the company name and “Private company” for private entries without a ticker. Keep the basis and date in the instrument detail. The whole row selects the instrument, and a dedicated grip supports drag, keyboard, and menu-based reordering. The OpenAI Blossom asset belongs to OpenAI. [OpenAI brand assets](https://openai.com/brand/)

Review a change in both themes, at 320px, 1440px, and 1920px. Test keyboard search, chart expansion and watchlist placement, selectors, chart range selection, the source disclosure, reduced motion, and reduced transparency. Verify that actual data survives the layout change and that a missing series displays an honest empty state.
