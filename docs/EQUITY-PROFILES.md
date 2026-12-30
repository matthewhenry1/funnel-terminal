# Equity research profiles

Build persistent research coverage for the listed companies in the Markets watchlist. Start with a company research overlay in Markets, then use the same stored profiles for Alpha and read-only MCP. A profile should explain how an issuer makes money, where it is investing, what it depends on, and which new developments warrant research.

## Coverage and interface

Pilot AAPL, NVDA and MSFT to test materials and manufacturing exposure, semiconductor supply and export controls, and cloud infrastructure investment. Expand to the remaining watchlist issuers as their listings, SEC identities and disclosures are verified. Use the existing instrument ID to link the watchlist and charts, and the SEC CIK to identify the reporting issuer across ticker changes. Show partial and unavailable coverage explicitly.

Open the overlay with **Research** beside **Trade** in the chart header, the Company Profile result in Cmd+K or Ctrl+K, or Alpha’s Equities table. Watchlist rows select the chart. Show compact attribute and value rows with expandable filing evidence. Reuse Markets controls and data surfaces, support deep links to the same company, and return focus to the invoking control on close. Follow the [design guide](DESIGN.md) for small screens, keyboard access and color schemes.

| Section | Information |
| --- | --- |
| Business | Products, revenue drivers, reported segments and geographic mix |
| Performance | Revenue and comparable growth, margins, earnings, cash flow and balance sheet |
| Strategy and investment | Management priorities and guidance, capital spending, R&D, acquisitions and announced projects |
| Exposure | Named suppliers and customers, materials and components, facilities, infrastructure, geographies and regulation |
| Filings and events | Recent source documents, attributable developments and unresolved research questions |

Alpha can use the same profile in a sortable Coverage view. Persistent coverage retains business history and evidence as it evolves. Events and Discovery surface time-sensitive research opportunities. A token can qualify for discovery temporarily while established protocols can have durable coverage.

## Sources and extraction

Reuse the existing EDGAR issuer mapping and filing ingestion where available. Use Submissions for accession discovery and Company Facts for standard issuer-wide numeric disclosures. Keep original units and fiscal periods, and carry the source accession with each observation. Compute comparable growth and margins only when the underlying periods and scopes align. Read the filing itself for custom tags, segment detail and narrative disclosures. [SEC EDGAR APIs](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)

Read 10-K business, risk, MD&A and financial statement sections for the baseline. Use 10-Q updates, 8-K disclosures and material exhibits to track changes. Add relevant issuer and counterparty filings, investor relations releases and supplier reports. Record who made each claim. Counterparties may disclose economics that the covered issuer omits. Public disclosures may lack supplier tiers, procurement shares, pricing terms or current operating status. Leave those fields null and expose the gap.

Use deterministic retrieval and parsing for structured facts. If narrative volume warrants it, run a classification agent on changed source documents using a controlled vocabulary for relationships, commitments, risk disclosures and plans. Validate supporting passages against the source, resolve identities against known entities, and review ambiguous, material or contradictory claims before publishing. Keep policy, model and schema versions with the extraction. Replay of stored evidence should produce the same accepted revision, including later corrections.

Start with public sources and bounded refreshes at zero incremental data cost. FactSet Revere is a reference for direct and counterparty-disclosed relationships. Evaluate commercial data against concrete pilot gaps, with a separate cost and display, retention and MCP rights decision. [FactSet Revere](https://www.factset.com/marketplace/catalog/product/factset-revere-supply-chain-relationships)

## Stored profile and delivery

Store a versioned profile of financial observations and evidence-backed claims. A relationship carries issuer, relationship type, named entity or exposure, geography where applicable, status and effective dates when disclosed. Link each claim to publisher, source URL, accession or document revision, exact section and supporting passage where reuse permits. Record publication, observation and retrieval times in UTC Unix milliseconds. Distinguish issuer disclosures, counterparty disclosures, management plans and research hypotheses. Preserve superseded and conflicting evidence with correction history.

Validate and publish in the collector. Deduplicate by source revision and claim identity, bound document and backfill reads, and measure retained rows and scheduled work before adding collection. Serve the same accepted revision, data, timestamps and coverage through the browser and read-only MCP. Show last accepted data with its original timestamps and stale status during a source outage. Follow the [MCP contract](MCP.md) and [architecture limits](ARCHITECTURE-LIMITS.md).

## First exposure test

Use Apple and a hypothetical headline about rising neodymium prices. Apple's annual report describes risks around material availability and commodity pricing, and Apple announced a $500 million multiyear rare-earth magnet commitment with MP Materials. MP Materials disclosed $200 million in milestone-dependent prepayments under the agreement. The prepayments and the announced commitment describe different figures and should retain their own labels. [Apple 10-K](https://www.sec.gov/Archives/edgar/data/320193/000032019325000079/aapl-20250927.htm) · [Apple announcement](https://www.apple.com/newsroom/2025/07/apple-expands-us-supply-chain-with-500-million-usd-commitment/) · [MP Materials 10-Q](https://www.sec.gov/Archives/edgar/data/1801368/000180136826000057/mp-20260930.htm)

A match should trace neodymium through magnets and the supply agreement to AAPL. Present higher component costs and supply disruption as hypotheses. Show disclosed domestic sourcing and recycling plans as possible mitigations. Leave procurement share, price pass-through, timing and financial magnitude unknown unless independently supported. Wire retains the original headline, link and timestamps. Show the exposure and its evidence in the research view.

To evaluate a sell-the-news hypothesis, reconstruct which facts and expectations were available when the headline was received. Examine comparable pre- and post-event returns against a stated benchmark and relevant peers, relative volume and prior disclosures. Report the measurement window and coverage. A price move near a headline leaves causation unresolved.

## Generate a first profile

Open an eligible issuer through chart Research, Cmd+K or Alpha's Equities table and choose **Generate profile**. The control appears when the issuer has no reviewed profile. The local Worker uses `OPENAI_API_KEY` and `SEC_USER_AGENT` from the ignored development settings. The hosted route requires the same provider credentials plus a separate URL-safe `EQUITY_PROFILE_GENERATION_TOKEN` of at least 32 characters. Enter that research token in the dialog or send it as an MCP Bearer token. The browser holds the token in memory for the request.

MCP clients connect to `/mcp/research` and call `generate_company_profile` with `{ "instrumentId": "ANT" }`. Read progress and the finished draft with `get_company_profile_generation`. The browser sends the same instrument ID to `POST /api/company-profile-generation` and polls with `GET` while the dialog is open and the job is active.

A single Durable Object queues eligible issuers, processes one at a time, and keeps one durable job per issuer. Duplicate requests return the existing job. Closing the dialog leaves the job running. Collection includes an S-1 and its latest matching amendment if an issuer has yet to file an annual report. A failed or interrupted job can be requested again if it stopped before reaching OpenAI. If a paid request may already have been submitted, the queue preserves that failure for operator review.

Generated drafts appear with their evidence and a review-pending label. Reviewed research remains available through the published profile reads. To review an app-generated draft, save the JSON response from `GET /api/company-profile-generation?instrumentId=ANT` or the structured MCP status result. Run `npm run equity:profiles -- import-draft ANT /path/to/status.json` to copy it into the review directory. This step does not call providers. Use the review and publication workflow below to release an approved revision. The queue adds no cron trigger and starts work only on explicit requests. Enabling a new ticker still requires a verified listing and SEC identity.

## Run and review the pilot

Local and hosted builds read the same checked-in revisions. AAPL, NVDA and MSFT ship with manually reviewed SEC excerpts and three years of available annual facts. Other covered watchlist companies show their publication status in Alpha. Collection and publication run as local commands. Browser and MCP requests perform zero provider calls and zero database reads or writes for this pilot. Publishing updates the bundled snapshot for the next build.

Use Node 22. Set `SEC_USER_AGENT` to your organization and contact email, and provide `OPENAI_API_KEY` in the collector process environment. The default read-only Worker build needs neither credential. Configure them on a hosted Worker only when enabling authorized profile generation. See the [OpenAI API quickstart](https://developers.openai.com/api/docs/quickstart).

```sh
npm run equity:profiles -- collect AAPL
npm run equity:profiles -- publish AAPL
```

After collection, open `.equity-profile-work/AAPL.draft.json`, check each statement against its filing passage, remove weak claims, and set `reviewed` to `true` before running publish. Repeat with NVDA, MSFT or another covered ticker. Commit the reviewed snapshot for the next application build. Use `collect AAPL --facts-only` for SEC facts without OpenAI. A facts-only draft cannot replace a published classified profile.

The default is the pinned `gpt-5.4-nano-2026-03-17` snapshot at $0.20 per million input tokens and $1.25 per million output tokens. For example, 25,000 input and 3,000 output tokens cost about $0.00875. The CLI reports actual billed token counts from new completions. Set `EQUITY_PROFILE_MODEL` to evaluate another Responses model with Structured Outputs against the same evidence. [GPT-5.4 nano pricing and capabilities](https://developers.openai.com/api/docs/models/gpt-5.4-nano)

Collection covers the latest annual report or an initial S-1, the latest subsequent quarterly report where available, their latest matching amendments, one recent material current report and the named Apple counterparty filing. Collection reads up to 4 MB per filing body and reports truncated coverage. Each document sends at most 18 excerpts of up to 3,000 characters to a single schema-constrained request capped at 6,000 output tokens. Identical inputs reuse local results keyed by issuer, accession, passages, extraction version and model. Only exact contiguous quotes from the submitted excerpt are accepted for review. A successful quote match establishes provenance. Review checks whether it supports the full claim. Company Facts are retrieved separately and annual history uses standard US GAAP tags and source accessions.

Use `list_company_profiles`, `get_company_profile`, `list_company_profile_revisions` and `search_company_exposures`, or read `market://companies/{instrumentId}/profile` for a published snapshot. See the [MCP contract](MCP.md#equity-research-profiles) for inputs and coverage. Live Wire matching and market response replay follow the profile collection pilot.

## Rollout and acceptance

1. Publish the pilot profiles in the chart’s research overlay and through a shared API and MCP read. Verify matching profile revisions and show source and fiscal-period coverage for each metric.
2. Add sourced relationships and verify the Apple exposure path, including links to both parties' disclosures. Check that a duplicate filing changes no accepted claims and a correction preserves the earlier revision.
3. Match retained Wire items to supported exposures in Alpha. Show the evidence chain and unknowns. Include supported holdings where a verified holding maps to a covered instrument.
4. Replay selected events against retained prices and explicit benchmarks. Compare hypotheses against a defined baseline before considering paper experiments. Verify reconnects and point-in-time reads across browser and MCP.
