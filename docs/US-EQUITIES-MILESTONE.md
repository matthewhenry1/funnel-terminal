# U.S. equities trading milestone

**Status: Open.** Last updated December 28, 2026. Our AAPL/USDC verification was a read-only review of two existing Solana mainnet transactions from a third-party wallet. A buy and sell through Terminal are still pending, as is proof of an authorized workflow for an eligible U.S. investor.

## Deliverable

Support one tokenized U.S. equity and one settlement asset on Solana for a defined U.S. investor cohort. A browser user and an autonomous MCP agent use the same wallet eligibility check and venue execution flow. Start with AAPL/USDC on Securitize as the lead to validate. Keep the [Trade architecture and venue research](TRADE-PLAN.md#tokenized-equities-on-solana) as the implementation reference.

The issuer or venue owns onboarding, product eligibility, quotes, any required acknowledgments, execution, and settlement. Terminal checks eligibility, passes through venue terms and transactions, and verifies receipts. The investor or their authorized signer controls the wallet. Any unattended flow must satisfy the venue’s requirements for the exact product and account.

## Evidence and open questions

| Question | Status | Evidence or next proof |
| --- | --- | --- |
| Did the exact product settle on Solana mainnet? | Observed in third-party receipts | The issuer feed identifies the canonical AAPL mint. The same wallet received 0.040636 AAPL for 14 USDC and later sold that amount for 13.970082 USDC. Both swap instructions had two signers. [Issuer feed](https://public-feed.securitize.io/asset-info?symbol=AAPL) · [Buy receipt](https://explorer.solana.com/tx/5EjZsCQvSCnrfUSee1NBwgBvBQg1RXx56EYXhbU3ozPywSMTpEBfdfNrVekuLTF4kK6qtFEVVfApMqLMgVqQj8Vz) · [Sell receipt](https://explorer.solana.com/tx/3LdJeT6pp3Gd2mvSTMmxqLw6m7VJeQJ2KCfFkwPYh1upSDtWdnPVaVjtJ4rTc3aEchukgT9vxymv51xjH47YTyCg) |
| Which U.S. investors and wallets can buy and sell this exact mint? | Open | Obtain the venue’s applicable cohort, onboarding requirements, and a documented eligibility check for the wallet, mint, venue, and side. Verify that an ineligible or revoked wallet is denied. |
| Can Terminal use a supported API for the Solana route? | Open | The ATS manual describes programmatic RFQ for its documented self-custody flow. Verify the exact Solana quote and preparation interfaces and that the venue permits the intended browser and MCP integration. [ATS Subscriber Manual](https://cdn.prod.website-files.com/6aedb7a67513df461ac64eff/6b1077cf2f6e515eaabd350f_securitize-markets-ats-subscriber-manual-v2.pdf#page=8) |
| How does an unattended agent satisfy the acknowledgment and obtain the second signature? | Open | The product disclosure describes affirmative acknowledgment at order entry. Verify the permitted delegated workflow, what the venue records, and how its required co-signing is obtained. The receipts show two signers and establish settlement. [Entitlement Token Disclosure](https://cdn.prod.website-files.com/6aedb7a67513df461ac64eff/6b1077d0645b9f06f2a2ebc7_securitize-entitlement-token-disclosure.pdf#page=3) |
| What can the public devnet sample prove? | Partially verified | The SDK reads an AAPL/USDC devnet market and prepares the investor transaction. Production uses a different program. An authorized sandbox trace is still needed for eligibility, firm quotes, acknowledgments, and co-signing. [Devnet market](https://explorer.solana.com/address/8Gj36Qy2DikteMMjfjH5UgjZkNV7GtG8T7pSUccGHAN5?cluster=devnet) |

## Milestone checklist

- [ ] Record the venue’s supported U.S. investor cohort, named product, network, canonical mint, settlement asset, and terms for external browser and unattended MCP execution.
- [ ] Verify an authorized sandbox buy and sell from a pre-onboarded, investor-controlled signer. Capture eligibility, the firm quote, order acknowledgment, unsigned transaction, required co-signing, and settlement receipts.
- [ ] Integrate that route through the shared Trade service. Verify equivalent browser and MCP eligibility decisions, venue denial for an ineligible or revoked wallet, and receipt reconciliation after a retry or reconnect.
- [ ] Verify one authorized mainnet buy and sell through Terminal. Reconcile the finalized receipts against the exact wallet, mint, route, and settled amounts before enabling the route for the supported cohort.

## Next research pass

Ask for an authorized sandbox trace of an unattended AAPL/USDC buy and sell on Solana from a pre-onboarded, investor-controlled signer. The trace needs to show how the venue determines U.S. investor and wallet eligibility, records the order-entry acknowledgment, and supplies the second signature. A redacted trace is sufficient if it preserves request and response fields, the instrument and network, and verifiable settlement references.

If the venue’s documented answer rules out unattended execution for this product, record the exact constraint and evaluate the other venues in the [Trade research](TRADE-PLAN.md#execution-and-venue-research) against the same checklist. Track any change in investor cohort, product, or network as a scope decision.

## Research log

| Date | Finding | Implication |
| --- | --- | --- |
| 2026-12-28 | Matched two existing public receipts from the same third-party wallet to the canonical AAPL mint. Compared the production instructions with the public devnet flow. | The product settled on mainnet. Terminal access, U.S. investor eligibility, authorized agent submission, and co-signing still need verification. |

Add a dated entry after each substantive research pass. Update the status table and next research step when new evidence resolves a question or changes the lead venue. Store public sources and redacted evidence references here.
