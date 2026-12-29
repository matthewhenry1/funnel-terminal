# Shared interface plan

Use Markets as the reference for the list and detail layout. In Alpha, Pools and Signals share the same live chart when GeckoTerminal indexes the exact pool. Retained swap marks use the Terminal chart panel. Follow the [design guide](DESIGN.md) for appearance and interaction.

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
2. **Chart.** Markets and retained Alpha marks use `ChartPanel` and `HistoryPlot`. The live Alpha chart uses `AlphaPriceHistory` on both Pools and Signals. Resize the plot with its container without losing the inspected range. Offer only controls supported by the series. Preserve sparse observations and never synthesize candles from a partial tape.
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

- Alpha uses the shared divider, chart panel for retained marks and activity panel for recent swaps. The discovery list keeps its sort when returning from detail.
- Markets mounts level-two snapshots from the existing Hyperliquid perpetual adapter when a perpetual is selected. HYPE spot remains a separate source-verification task. [Hyperliquid snapshot format](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#l2-book-snapshot)
- Trade uses the stacked ticket and a short pair picker. Portfolio has an in-page wallet action, full-precision balance disclosure and a common observation caption when reads agree.
- Follow-up work includes validating the live book and GLEEP replay, extending Alpha’s comparison columns and pair summary as coverage permits, and reusing the same picker framework between more flows.

## Portfolio coverage

The holdings table starts with finalized native balances and a configured token list. Each row has its own network, contract and chain observation. Keep a confirmed zero distinct from a failed read. [Base network](https://docs.base.org/get-started/connect-to-base) · [Optimism network](https://docs.optimism.io/op-mainnet/network-information/connecting-to-op) · [Robinhood Chain providers](https://docs.robinhood.com/chain/connecting/)

Ink holdings cover ETH and USDT0 with canonical finalized reads against the documented Gelato RPC. Ink token lookup takes an explicit network selection or explorer URL, which keeps generic contract searches within their existing RPC budget. Kraken Wallet pairs through WalletConnect. An Ink pairing requests the Ink account for research and portfolio reads with an empty transaction-method list. [Ink network details](https://docs.inkonchain.com/general/network-information) · [USDT0 on Ink](https://usdt0.to/ecosystem/ink) · [Kraken Wallet pairing](https://support.kraken.com/articles/connect-to-dapps-using-walletconnect)

The NFT view uses the public Routescan Ethereum index to discover ERC-721 and ERC-1155 candidates. Terminal verifies ownership and ERC-1155 quantities against the same canonical finalized block per read. If PublicNode cannot supply an anchor, Terminal uses dRPC within its three-call batch limit and records the provider used. Routescan pagination bounds discovery and can omit inventory. The view credits Routescan and links each verified holding to its asset on the chain explorer. Metadata previews come from exact token contract pointers. Terminal reads inline metadata and uses fixed IPFS, Arweave, and Bueno endpoints for the supported off-chain formats. Thumbnail failures leave the holding available. The token subtotal covers priced token balances. NFT marks, Solana collectibles, additional EVM chains and broad indexed token discovery remain separate coverage gaps. [Routescan ownership endpoints](https://docs.routescan.io/api/addresses) · [Routescan API terms](https://routescan.io/terms-and-conditions) · [dRPC limits](https://drpc.org/docs/howitworks/ratelimiting)

## Verification

Exercise both workspaces with identical chart and trade fixtures. Assert the same controls, values and keyboard behavior. Resize and reopen each list independently. Switch instruments during an update and verify that rows never cross instruments. Test book sorting, cumulative size, stale snapshots and recovery with labeled fixtures before enabling live depth.

Inspect each flow in Chrome at 320, 390, 800, 1100, 1440 and 1920 CSS pixels in light and dark modes. Check on a touch device with the keyboard open. Verify visible focus, keyboard-only completion, reduced motion, reduced transparency, long identifiers, loading, missing data and retry. Reject page-level horizontal overflow, obscured actions and focus loss during updates. Compare rendered amounts, units, timestamps and source links against the input records. Keep screenshots and test results with the change.

## Review brief from the interface walkthrough

Focus the current iteration on Alpha, Trade, Portfolio and shared search. Use Markets as a regression baseline and check the requested live BTC perpetual depth separately.

| Reference | Apply in Terminal |
| --- | --- |
| [Apple materials](https://developer.apple.com/design/human-interface-guidelines/materials) and [sortable table accessibility](https://www.w3.org/WAI/ARIA/apg/patterns/table/examples/sortable-table/) | Put glass on controls and overlays. Keep data flat, readable and aligned. Use one chart edge, native themes, visible focus and clearly labeled filters. |
| [Fomo memecoins](https://fomo.family/crypto/memecoins), [Fomo prices](https://fomo.family/prices) and [DEX Screener NEET](https://dexscreener.com/solana/5wNu5QhdpRGrL37ffcd6TMMqZugQgxwafgz477rShtHy) | Use Pools for comparison and Signals for measured discovery. Keep the latest signal visible from Pools and take the reader to its evidence. Show sourced price, 24h and 7d change, volume and valuation only for covered periods. Label FDV, editorial selections and any future paid placements explicitly. |
| [DEX Screener ranking](https://docs.dexscreener.com/trending) and [Hyperliquid depth](https://app.hyperliquid.xyz/trade/BTC) | Put charts and executed swaps together on pool detail. Show a bid/ask book only for a venue with resting orders. Measure active instruments with consecutive authentic observations. |
| [Uniswap swap screen](https://support.uniswap.org/hc/en-us/articles/39862756339341-Uniswap-Web-App-The-Swap-Screen) and [DEX Screener](https://dexscreener.com/) | Give Trade more room for the amounts and one primary action. Show fees, slippage and the route when known. Try the exact TENDIES contract `0x45242320DBB855EeA8Fd36804C6487E10E97FCF9`, a Solana mint and a pool URL. Resolve network and asset identity before offering actions. |
| [OpenSea portfolio](https://support.opensea.io/en/articles/12417631-how-can-i-explore-my-portfolio) | Lead the NFT gallery with the actual artwork. Keep ownership, collection counts, original token links and the priced token subtotal distinct. Show a readable fallback for unavailable media. |

Treat the scanner and search as separate workflows. Scan quality depends on when a verified signal first becomes available and what the same pool offers afterward. Track coverage and delay, then assess candidate follow-through at fixed horizons with comparable sizing, liquidity, fees and slippage. See the [scanner review](VERIFICATION.md) for measured results.

After each change, open the affected views on the hosted build as well as locally. Inspect the screenshots in each theme for extra borders, clipping, contrast and hierarchy. Exercise keyboard and touch, empty and delayed states, exact addresses, live updates and return navigation. Compare shared browser and MCP evidence at the same point. Validate swaps with read-only quotes and isolated testnet or fork execution.
