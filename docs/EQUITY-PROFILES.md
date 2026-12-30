# Equity research profiles

Build persistent research coverage for the listed companies in the Markets watchlist. Start with a company research overlay in Markets, then use the same stored profiles for Alpha and read-only MCP. A profile should explain how an issuer makes money, where it is investing, what it depends on, and which new developments warrant research.

## Coverage and interface

Pilot AAPL, NVDA and MSFT to test materials and manufacturing exposure, semiconductor supply and export controls, and cloud infrastructure investment. Expand to the remaining watchlist issuers as their listings, SEC identities and disclosures are verified. Use the existing instrument ID to link the watchlist and charts, and the SEC CIK to identify the reporting issuer across ticker changes. Show partial and unavailable coverage explicitly.

Open the overlay through an accessible company-name control in the watchlist. Keep chart selection available. Reuse Markets controls and data surfaces, support deep links to the same company, and return focus to the invoking control on close. Follow the [design guide](DESIGN.md) for small screens, keyboard access and color schemes.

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

## Rollout and acceptance

1. Publish the pilot profiles in the watchlist overlay and through a shared API and MCP read. Verify matching profile revisions and show source and fiscal-period coverage for each metric.
2. Add sourced relationships and verify the Apple exposure path, including links to both parties' disclosures. Check that a duplicate filing changes no accepted claims and a correction preserves the earlier revision.
3. Match retained Wire items to supported exposures in Alpha. Show the evidence chain and unknowns. Include supported holdings where a verified holding maps to a covered instrument.
4. Replay selected events against retained prices and explicit benchmarks. Compare hypotheses against a defined baseline before considering paper experiments. Verify reconnects and point-in-time reads across browser and MCP.
