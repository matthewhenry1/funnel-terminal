# Digital asset profiles

Markets Research, Alpha token details and public MCP read one accepted dossier. Native BTC, ETH, SOL and HYPE reuse their Markets IDs. Contract and mint coverage includes TENDIES, PEPE, FARTCOIN and NEET from the verified pool catalog. One recent Solana mint at a time is selected from Alpha's retained Jupiter list. Terminal obtains the mint account from Solana before publishing the identity. The discovery feed supplies a candidate address only.

## Disclosure mapping

The Blockworks Token Transparency Framework B1 v1.4 and B2 v2.2 were reviewed as field catalogs. The Hyperliquid filing is a manual reference. Terminal keeps its own fields, obtains the HYPE genesis and contributor facts from attributed filings and uses official Hyperliquid documentation for utility and fee routing. A regulatory filing retains the publishing party's attribution. [Framework versions](https://app.blockworks.com/disclosures/change-log) · [Hyperliquid disclosure](https://app.blockworks.com/projects/hyperliquid/disclosures) · [T-Rex filing](https://www.sec.gov/Archives/edgar/data/1771146/000199937125014645/rex_485apos-100325.htm) · [Coinbase Derivatives filing](https://www.cftc.gov/filings/ptc/ptc0518263585.pdf)

| Disclosure topic | Dossier section |
| --- | --- |
| Identity, products and launch | Overview and Developments |
| Foundation, DevCo, governance, contributors and privileges | Control |
| Genesis allocation, vesting, emissions, treasury and buybacks | Tokenomics and Developments |
| Resource accrual, fee routing and operating metrics | Fundamentals |
| Exchange arrangements, pool identifiers and liquidity terms | Markets and Ownership |
| Exploits, authority changes and material risks | Control and Developments |

Native networks describe security, issuance and network fees. A published genesis allocation has a different basis from circulating supply. A pool address and quote identify a market independently of the asset. Solana token account balances have no beneficial-owner attribution and use raw integer strings and decimals. The Pump launch curve has its own state and address. Coverage of any graduated or independent quote market stays unknown until an exact pool is verified.

## Publication and collection

The checked-in documentary manifest is operator-reviewed. Run `node scripts/review-asset-documents.mjs hyper-fees hyper-staking pump-program` to verify approved Markdown and print dated evidence fingerprints. Pass `id=<previous SHA-256>` to identify a duplicate. The script accepts fixed document IDs, allows up to three distinct documents, rejects redirects and unexpected media types, and discards document bodies. Approve actual changes to fields and provenance before editing the manifest and advancing its accepted date. Checked-in approved profile revisions reconcile into the existing log on the next build. Browser acquisition and model extraction are outside this pilot. An extraction integration needs explicit source policy.

Open **Research** in Markets or **Asset profile** in Alpha, then choose **Generate profile**. The hosted action uses the same research verification token as Anthropic. Authorized agents call `generate_asset_profile` with `{ "id": "HYPE" }` at `/mcp/research` and inspect the job with `get_asset_profile_generation`. The browser uses `/api/research/asset-profile-generation?id=HYPE` for both operations. The browser holds the token in memory. Provider credentials stay server-side.

Requests share one durable queue. Duplicate submissions reuse the job and closing the overlay leaves it running. One-shot alarms process queued work. Public profile reads return accepted evidence and never start a job. Public generation status excludes draft content. The initial request roster includes HYPE, the curated pools and exact Solana mints. Other native dossiers have reviewed seed coverage.

Generated drafts await evidence review. Save the authenticated browser status response or MCP structured content to a local file and run:

```sh
npm run asset:profiles -- import-draft HYPE /path/to/status.json
npm run asset:profiles -- publish HYPE
```

After import, inspect the claim values, scope, evidence and timestamps in the ignored review directory. Set `reviewed` to `true` after completing review, then run the publish command. Commit the approved publication for the next build. The published profile continues serving its existing revision until the new approved snapshot is available.

The profile Durable Object atomically changes the accepted revision, journal and head. Identical normalized claims keep their evidence and revision while freshness records successful checks. The journal retains changed revisions for 90 days. Current covered profiles stay available, and former emerging profiles age out after 90 days. Replay provides a per-asset integer cursor and correction events point to previous revisions. An expired cursor requires a new snapshot. An as-of read uses the revisions accepted by that time. An upstream outage leaves accepted observations with explicit coverage state. Dynamic RPC coverage is limited to observed anchor corrections. Full multi-block reorg reconciliation requires inputs from the owning collectors.

## Open coverage

The pilot leaves historical unlock schedules, privileged signer and beneficial-owner attribution, LP custody, creator/first-buyer analysis, full network activity series and broader exact pools as gaps. It does not activate unverified source permissions or infer safety from absent findings. Existing market readouts continue to supply prices and trades. DefiLlama reports fees, retained revenue and holder-directed revenue independently. Holder-directed revenue can include burns and has a separate basis from distributions or profit. See [Sources](SOURCES.md#digital-asset-profile-sources) and [Verification](VERIFICATION.md#digital-asset-profiles).
