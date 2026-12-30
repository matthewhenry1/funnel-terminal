# Terminal design

Markets sets the standard. Aim for Bloomberg density with the restraint of Apple Stocks, Weather, macOS Control Center and Linear. A reader should find the important number, its basis and the next action in five seconds.

## What earns space

- Start with the working view. The active tab names the page. Keep an accessible page name and use visible headings to distinguish sections. Cut repeated titles, introductions, instructions that point elsewhere and panels waiting for something to happen.
- Put the asset mark, symbol and name together. Add network and contract when identity could be ambiguous. Reserve the image footprint and fall back to a monogram. Keep the figure prominent, its unit adjacent and its timestamp quieter. Right-align numeric columns with tabular figures.
- Use short verbs for actions. Replace “Use Connect in the header to view wallet balances” with **Connect wallet** in place. Show **Receipt** once a submission exists. Explain a blocked action beside the control and offer a remedy when available.
- Give the chart, list or amount field room. Use alignment and whitespace before separators. A fine seam separates related regions. Reserve rounded outer surfaces for independent groups. Avoid a box around every metric.

## Shared components

Build each interaction once. The same chart, list divider, picker or activity panel should behave the same wherever it appears. Share the implementation and CSS. Each view supplies its data, supported actions and layout. Use the shared panel and data table for Watchlist, Assets, and Wallets. Fit column labels, sort, and filters on one header line. Open a compact filter panel from that line when the table is narrow. Keep selection and panel preferences independent across tabs.

Selecting a row in a wide discovery table brings the list to the left and opens detail beside it. Use the Markets watchlist behavior as space shrinks. Drop secondary columns first, then show names, then a narrow rail of marks. Keep the selected item visible and every mark accessible by name. Let the reader resize, hide and restore the list. On phones use list → detail → Back.

## Liquid glass and appearance

[Markets CSS](../src/overview/style.css) owns both palettes. Follow the system on first visit and retain the header override. Use the same semantic roles in each theme.

| Layer | Shared CSS | Use |
| --- | --- | --- |
| Frame | `--bg`, `--frame-inset`, `--surface-gap` | Align the workspace with the header |
| Reading surface | `--panel`, `--section`, `--border`, `--gutter`, `--surface-radius`, `--surface-shadow` | Solid charts, tables and amount fields with stable contrast |
| Controls | `--glass`, `--glass-ring`, `--glass-sheen`, `--lens` | Neutral tint, a fine upper highlight and shallow shadow on interactive elements |
| Overlays | `--glass-strong`, `--glass-shadow`, `--glass-solid` | Search, pickers, disclosures and floating dock. Use the solid fallback without blur or with reduced transparency |
| Data and state | `--ink`, `--muted`, `--soft`, `--selected`, `--accent`, `--up`, `--down` | Quiet metadata, distinct hover and selection, visible focus, signed moves |

Check the final composite over busy content. Require 4.5:1 contrast for small text and 3:1 for meaningful marks and controls. Pair direction colors with signs or side labels. [Apple materials](https://developer.apple.com/design/human-interface-guidelines/materials) · [Text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) · [Graphical contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)

## Touch and keyboard

- Make the whole row a target with one primary link. Give copy, explorer and menu actions independent targets. Aim for 44 × 44 CSS pixels on touch, including invisible padding. Never require hover, dragging or an icon-only guess to reach a value or action.
- Highlight on hover, deepen the tint and flatten the shadow on press. Keep the label and layout still. Show persistent selection separately from the focus ring. Give pending actions immediate feedback, prevent duplicate requests and announce the result. Respect reduced motion.
- Use a skeleton shaped like the next view for the initial load. Announce the wait to assistive technology and honor reduced motion. Keep existing rows or chart points available during refreshes and show any resulting outage or stale state where it applies.
- Open pickers as compact dialogs on desktop and bottom sheets on phones. Focus search or the current choice, contain focus, support Escape and a visible close button, then restore focus to the trigger. Keep the current choice and primary action reachable above the keyboard and safe area.
- Collapse secondary columns into row metadata or a disclosure before shrinking text. Preserve the primary figure and unit. Use one page scroll on phones. Keep the current selection, sort and reading position across refreshes and return navigation.

## Markets and Wire

Open Terminal on Markets. Order the tabs Markets, Alpha, Trade, then Portfolio. Direct links open their requested views.

### Chart and source presentation

- Lead with instrument name, ticker, value, unit, and the signed change alongside its comparison basis. Surface the observation time and provide provenance through **Data source**. Identify retained values as last known. The [source catalog](SOURCES.md) records differences in feed cadence and coverage. Show an explicit state when a quote or range is unavailable.
- Give supported instruments 1D, 1W, 1M, and All ranges. For daily Treasury and WTI series, 1D selects the latest release day. Longer ranges use published observations. Plot actual timestamped values and label shorter coverage. Keep oracle rounds, daily releases, and trades distinct in both the API and the chart.
- Label history in the unit the source supplies. A USD quote and a WETH pool history are separate measurements. Use seconds when multiple points fall in the same displayed minute. Reserve candlesticks for actual open, high, low, and close values.
- Keep the Tendies quote and chart in the same positions as other crypto instruments. Put Robinhood Chain pool and contract metadata in the disclosure below the chart and label its price history in WETH.
- Show comparable private-company fund marks as points with a dashed guide on a compact price chart, with a dated record for a single mark. Give the issuer valuation a separate row with its own date and source.
- Keep the Wire chronological. Lead with the headline, followed by publisher and publication time. Put excerpts in a disclosure and keep credits visible. Offer a new-headlines button when stories arrive above the current reading position.

### Interaction and layout

On wider desktops, place **Movers** before Connect and the appearance toggle at the right edge. Rank non-stale stock percentage changes over the latest shared intraday window, with the latest shared regular-session close window as a fallback. A comparable crypto window can supply movers when stock coverage is insufficient. Put the comparison and dates in the accessible description and tooltips. Each ticker opens its chart, and stock movers open the listed chart.

The watchlist lists the selected type and sort order directly in the two dropdowns. Click Value or Change to sort descending, then click again to sort ascending. Missing values stay at the bottom. Listed-stock Change uses completed regular-session closes and shows a dash if those closes are unavailable. The watchlist's seven-day charts use weekly history from the same endpoint as the instrument detail. Keep the horizontal scale fixed, leave gaps at the ends of the observed interval and show a dash when there is insufficient coverage. The tooltip identifies the source, unit and observed dates.

The MVP desktop layout puts the market strip directly below the header, with Watchlist on the left, the selected instrument in the center, and Wire on the right. The macro strip includes SPY and QQQ as ETFs with their own USD reference quotes and moves. Terminal opens on SPY. Each ETF detail links to its tracked benchmark on TradingView. Keep the three columns visible within the desktop viewport. Let each panel scroll when its content exceeds the available height. Give the chart room to grow on taller displays while keeping the market strip to one row.

Use Command or Ctrl + K to search, arrows and Enter to select, and Escape to close. Accept tickers, names, full contracts and mints, and supported token or pair links. Keep the network on each onchain result and distinguish Alpha research from executable Trade routes. [Uniswap token search](https://support.uniswap.org/hc/en-us/articles/8370549680909-How-to-swap-tokens-with-the-Uniswap-web-app) · [DEX Screener token and pair search](https://docs.dexscreener.com/token-listing)

At 1100px and above, the divider controls resize and collapse the Watchlist and Wire. Keep the theme toggle at the right edge of the header. At 800px and below, a floating glass dock tracks the reading position and jumps to Chart, Watchlist, or Wire. Chart returns to the top including the macro strip. Watchlist and Wire land below the sticky header. The chart, Watchlist and Wire share one document scroll. Leave space below the last headline for the dock. On narrow phones the macro strip scrolls horizontally to keep values legible. Intermediate widths keep the chart above the watchlist alongside Wire.

A watchlist row pairs the asset logo with its ticker and name, or with the company name and “Private” for private entries without a ticker. Keep the basis and date in the instrument detail. Sort the displayed changes from largest to smallest with unavailable changes last. The type filter defaults to all instruments and can show equities, crypto or private marks. Reordering a filtered list preserves the slots of hidden instruments. The change basis remains available on each row and in the instrument detail. At wider desktop widths, show a seven-day line for comparable reference observations where available. The whole row selects the instrument. **Custom** offers a dedicated grip for drag, keyboard and menu-based reordering. The OpenAI Blossom asset belongs to OpenAI. [OpenAI brand assets](https://openai.com/brand/)

## Alpha

Use the Alpha URL for the selected view and wallet subview. Reload and browser history restore the selected destination.

Lead with a single Markets-style strip with inline labels for Bitcoin sentiment, Crypto sentiment, U.S. stock outlook and U.S. financial stress. Show the provider classification alongside current scores when available. Keep each reading unselected until opened. Open a reading for its full indicator name, source and methodology.

**Assets.** List tokens and equities in one sortable table with a Type filter. Show the network beneath the token type and use a dash for unavailable comparable metrics. Pin the column headers while the discovery rows scroll on desktop and mobile. Keep search visible and put type, label, volume and sort behind **Filters** on narrow screens. Lead with market cap and 24-hour change, followed by 24-hour volume, liquidity and estimated FDV. Default to the highest market cap and place missing values last. Keep unit price in token details. Put signal criteria, timestamps and receipt evidence within reach of each matching token. Show missing data and delayed coverage explicitly. Keep market cap, change, network and signal visible on phones, with volume and liquidity on a second line. Use the shared row skeleton and show a retry when a feed fails.

**Wallet rankings.** Use a single sortable table with network, source and PnL basis on each row. Filter the table by network, source, period and basis. Default to the highest reported win rates and place missing rates last. Use PnL as the default when the selection has no win rates. Sort PnL within each currency and keep the source and basis visible. Keep wallet, network and PnL readable on phones.

**Selected pool.** At wide widths, narrow discovery to identity, market cap, change and signal. Give the center to the price chart and chronological swap tape, newest first. Use a compact right column for the pair summary. At intermediate widths fold the summary above the chart. On phones open the detail in place of the list, with Back returning to the same row. Keep identity, price and activity before the chart.

- Lead with the token image, pair, network, venue, contract copy and source links. Label creator links. Show the latest mark in quote units, its time and estimated FDV when supported. Keep full precision accessible by tap or keyboard.
- Group swap count and gross volume with paired buy and sell numbers and proportional bars. Print the period, units and signed net alongside. Derive each split from the same included events. Leave the bar empty for zero activity. Keep the qualifying window separate from later swaps. Keep covered pools browsable when signals are quiet or delayed and label each retained mark with its observation time.
- Align chart and tape times in one labeled time zone. Show time, side, token and quote amounts, mark and receipt. Keep block status visible. Let readers pause new rows while inspecting older ones. Distinguish quiet, delayed and unavailable reads.
- AMM swaps describe completed activity. Reserve bids and asks for a real order book. Require a sized quote for executable depth, circulating supply for market cap and verified attribution for trader counts. See the [Alpha contract](ALPHA.md).

## Trade

Center one ticket around 516 CSS pixels wide on desktop and use the available width on phones. Keep network, venue and slippage together above two self-contained amount surfaces. Use Markets materials and keep review details with the active confirmation control. [Uniswap swap field guide](https://support.uniswap.org/hc/en-us/articles/39862756339341-Uniswap-Web-App-The-Swap-Screen) · [Apple text fields](https://developer.apple.com/design/human-interface-guidelines/text-fields)

1. **Sell** pairs a large decimal input with an asset selector and available balance when known. **Buy** pairs a read-only quoted amount with the destination asset. Use a dash before a quote. A down arrow shows direction. Make it a button only when the reverse route exists.
2. Open a picker from a changeable asset. Show supported tokens with asset marks, names, symbols and networks. Filter by network and search supported token names or symbols. Look up complete contracts and mints onchain and show whether the result has an executable route. Keep fixed assets static. Put mainnet choices first and keep the Sepolia swap in a single test row. Label test amounts throughout the ticket. Show an unavailable route state when a Trade link names a missing route. Label the alternate pair before the reader chooses it.
3. Use one full-width primary action for the next step. Allow **Get quote** before connection. Show **Connect wallet** or **Switch network** when needed, then **Review swap** and **Send to wallet**. Keep minimum received, slippage, fees, expiry, network and recipient visible at review. Invalidate stale terms on edits or account changes.
4. Show submission status and the linked receipt below the ticket. Distinguish pending, failed and verified settlement. Keep simulation labels on paper amounts, actions and receipts. Follow the [Trade contract](TRADE-PLAN.md).

## Portfolio

**Disconnected.** Align the connection prompt with the holdings workspace and make **Connect wallet** the primary action. Put compact network and wallet marks below the prompt and keep the signature requirement with the action. Use real asset marks and omit sample balances. Open the shared wallet picker directly. [NN/G on in-context empty states](https://www.nngroup.com/articles/empty-state-interface-design/) · [Firefox Acorn on empty-state actions](https://acorn.firefox.com/latest/content/patterns/writing-for-empty-states-NQLxhgJJ)

**Connected.** Lead with wallet identity, copyable address and explorer link. Use one compact holdings table with asset identity, network, balance and estimated USD value. Expand the asset row to reveal exact units, contract, block or slot, and the price reference. Keep refresh and network filtering in the toolbar, with zero-balance visibility under Display and the check time in the caption. Flag last-known balances on the affected row. [Carbon data table](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines) · [Carbon disclosures](https://www.carbondesignsystem.com/building-blocks/core/patterns/disclosures)

Keep zero, unavailable and last known distinct. Retain successful rows during partial failures and offer retry. Clear prior holdings immediately on account change or disconnect. As coverage grows, keep each network and contract distinct. Show a priced subtotal only with verified prices, currency, time and coverage. Keep unpriced rows visible. Choose token artwork by chain and mint or contract. Use the same mark in Portfolio, Alpha and Trade, with a monogram when artwork is unavailable.

## Review

Use the [delivery checks](INTERFACE-PLAN.md#verification) for each change. For Markets, include keyboard search, panel resizing, responsive watchlist placement, sorting, reordering, chart ranges, missing history and source disclosures.
