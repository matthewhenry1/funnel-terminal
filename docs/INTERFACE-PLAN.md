# Shared interface plan

Use Markets as the working reference. The first proof is opening an Alpha token, narrowing the list and inspecting its chart with the same controls used for SPY. The second is mounting the same activity panel under either chart. Follow the [design guide](DESIGN.md) for appearance and interaction.

## Component boundaries

Extract from working code in `src/overview/` as each view adopts it. The names below describe proposed components. Keep data fetching, routing, wallet state and evidence calculations outside them.

| Shared piece | Owns | Supplied by the view |
| --- | --- | --- |
| `ResearchWorkspace` | List, detail and optional right column, divider controls, focus return and responsive layout | Selected ID, navigation, list content, detail content and saved width key |
| `ChartPanel` | Existing `HistoryPlot`, range and display controls, inspection readout, zoom, reset, statistics and source disclosure | Timestamped series, units, precision, time zone, coverage, available ranges and optional OHLCV |
| `ActivityPanel` | Below-chart placement, section switching, collapse, sticky headings, scrolling, freshness and update controls | Instrument and venue identity, supported sections, source, status and typed rows |
| `AssetIdentity` and table styles | `AssetMark`, fallback, text hierarchy, selection, numeric alignment and accessible sorting | Network, identifier, name, symbol, column definitions and row actions |
| Picker and action controls | Dialog or sheet, focus management, selected option, disabled, pressed and pending states | Choices, search behavior, validation and action callbacks |

Keep each component’s styles next to its shared rules or in a shared stylesheet imported once. Feature CSS controls placement. Avoid copied selectors, tab-specific theme overrides and a single component with branches for every tab.

## Markets and Alpha

1. **List and detail.** Generalize `usePanel` in `PanelHandle.tsx`, which currently assumes Watchlist or Wire. Pass the side, target ID, accessible name and storage key. Preserve existing Markets preferences. Selecting an Alpha row opens its deep link and compresses the table into the left column. Keep the signal and net flow until space runs out. Support the existing 66px rail, keyboard resizing and full collapse. Restore sort, scroll and focus on return.
2. **Chart.** Both `main.tsx` and `AlphaActivity.tsx` already use `HistoryPlot`. Extract the surrounding Markets controls and readout into `ChartPanel`. Migrate Markets first and compare against the baseline. Then replace the separate Alpha chart wrapper. Resize the plot with its container without losing the inspected range. Offer only controls supported by the series. Preserve sparse observations and never synthesize candles from a partial tape.
3. **Activity below the chart.** Build the panel first with Alpha’s recent swaps. Mount it below the Markets chart statistics and above company news for supported instruments. Keep it collapsible so the chart retains its height. On phones use the same sections inline with the page. Reset rows and cancel stale requests when the instrument or venue changes.
4. **Markets order book.** Add a reusable book renderer for a verified depth feed. Start by checking HYPE/USDC spot in the [source catalog](SOURCES.md). Confirm venue, pair, display rights, update cadence, snapshot consistency and recovery from gaps before enabling it. Keep this work independent of the other tabs. Never attach spot depth to the SPY chart or present it as the reference quote.

| Section | Required data | Presentation |
| --- | --- | --- |
| Trades | Executed swap or trade with stable ID, time, side, amounts, price and source | Newest first, pause while reading, link receipts when available, show finality for chain events |
| Order book | Venue snapshot with bid and ask levels, price, size, units and timestamp | Best bid and ask nearest the spread, cumulative size by side, restrained depth bars behind aligned numbers |

Use the same renderer on either tab when the underlying data supports it. An AMM pool gets trades. A venue with resting orders can also get a book. Hide unsupported sections. If an enabled feed fails, show the last timestamp and stale state until a fresh snapshot arrives.

## Delivery sequence

| Order | Work in `src/overview/` | Proof before moving on |
| --- | --- | --- |
| 1. Markets baseline | Capture Markets in both themes. Inventory `Watchlist.tsx`, `AssetMark.tsx`, `HistoryPlot.tsx`, `TickerSearch.tsx` and `WalletPicker.tsx`. Extract shared surface, toolbar, button, row and focus styles in `style.css` as a second view adopts them. Keep layout rules in feature CSS. | Compare Markets before and after each extraction. Preserve density, chart size, keyboard behavior and theme switching. |
| 2. [Alpha](DESIGN.md#alpha) | Start with sortable discovery in `Alpha.tsx`. Adopt the shared workspace, chart and activity panel in both tabs. Build the activity summary and tape in `AlphaActivity.tsx` from the existing evidence and selected pool reads. | Replay GLEEP. Compare buys, sells, exclusions and gross versus net with the qualifying records. Verify later sells remain separate, a correction replaces the affected row, and Back restores the sorted list. Check zero, one and many results. |
| 3. [Trade](DESIGN.md#trade) | Recompose `TradeWallet.tsx` around the two amounts and one action. Share picker focus and dismissal with the wallet picker. Keep route validation, simulation and external signing in the existing flow. Check the separate paper view in `Trade.tsx`. | With a mock wallet, quote disconnected, connect, change network, review and follow a receipt. Exercise expiry, rejection, failed simulation and repeated taps. Verify unsupported directions stay unavailable and test and paper labels persist. |
| 4. [Portfolio](DESIGN.md#portfolio) | Replace the introductory block in `Portfolio.tsx` with the shared picker trigger or account controls. Replace its local asset mark with the shared component. Reuse Alpha table styles and source disclosures. Start with current mainnet balances. | Connect from the page, inspect an exact small balance by touch, refresh through partial failure, switch accounts during a pending read and disconnect. Verify a late response cannot reveal the previous account. |

## First implementation

- Alpha uses the Markets chart panel and divider. The discovery list keeps its sort when returning from detail. The shared activity panel hosts recent swaps below the chart.
- Markets mounts level-two snapshots from the existing Hyperliquid perpetual adapter when a perpetual is selected. HYPE spot remains a separate source-verification task. [Hyperliquid snapshot format](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#l2-book-snapshot)
- Trade uses the stacked ticket and a short pair picker. Portfolio has an in-page wallet action, full-precision balance disclosure and a common observation caption when reads agree.
- Follow-up work includes validating the live book and GLEEP replay, extending Alpha’s comparison columns and pair summary as coverage permits, and reusing the same picker framework between more flows.

## Portfolio coverage

The holdings table starts with finalized native balances and a configured token list. Each row has its own network, contract and chain observation. Keep a confirmed zero distinct from a failed read. [Base network](https://docs.base.org/get-started/connect-to-base) · [Optimism network](https://docs.optimism.io/op-mainnet/network-information/connecting-to-op) · [Robinhood Chain providers](https://docs.robinhood.com/chain/connecting/)

For arbitrary tokens and NFTs, verify an authorized address index against a wallet with several networks, an ERC-721 and an ERC-1155. Zerion is a candidate for EVM tokens and NFTs. Confirm chain-specific coverage and usage terms before enabling display or redistribution. OpenSea offers a paginated, API-key-protected NFT-only route with hidden-item controls. Public explorer instance probes returned HTTP 403. [Zerion coverage](https://developers.zerion.io/supported-blockchains) · [Zerion terms](https://zerion.io/api-license-agreement/13-july-2026) · [OpenSea NFTs by account](https://docs.opensea.io/reference/get_nfts_by_account)

Extend the same table with a Tokens / NFTs control once both views have data. Use collection marks and item counts for NFTs. Show a USD subtotal only for priced holdings and call out unpriced items. Label NFT marks as estimates and show their basis. Add value history and P/L after obtaining sourced historical observations and cost basis.

## Verification

Exercise both workspaces with identical chart and trade fixtures. Assert the same controls, values and keyboard behavior. Resize and reopen each list independently. Switch instruments during an update and verify that rows never cross instruments. Test book sorting, cumulative size, stale snapshots and recovery with labeled fixtures before enabling live depth.

Inspect each flow in Chrome at 320, 390, 800, 1100, 1440 and 1920 CSS pixels in light and dark modes. Check on a touch device with the keyboard open. Verify visible focus, keyboard-only completion, reduced motion, reduced transparency, long identifiers, loading, missing data and retry. Reject page-level horizontal overflow, obscured actions and focus loss during updates. Compare rendered amounts, units, timestamps and source links against the input records. Keep screenshots and test results with the change.
