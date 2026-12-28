# AP and Reuters Wire licensing

No direct entitlement or pricing is confirmed. The GDELT discovery snapshot is separate from a publisher subscription and provides no delivery commitment. Start with linked headlines and narrowly scoped desks. Expand only if the approved package and price justify it.

| Publisher | Contact and request |
| --- | --- |
| Associated Press | [AP Content Sales](https://www.ap.org/contact-us/contact-sales/). Ask for a text-only AP Media API package for World and Business headlines, with Finance and Economics if separately available. AP documents [feed cursors](https://api.ap.org/media/v/docs/Feed.htm) and [item metadata](https://api.ap.org/media/v/docs/Content_Metadata_Fields.htm). |
| Reuters | [Reuters News Agency sales](https://reutersagency.com/content-delivery-platforms/reuters-connect/). Ask for Reuters Connect text API access for Markets, Business, and major World breaking news. Specify actual text-wire coverage and ask for the available feed format and credentials. |

## Outreach draft

**Subject — Linked breaking-news headlines for a small market dashboard**

Hello,

We're building Terminal, a public market dashboard with a chronological news wire. We're looking for the smallest text package that supplies breaking headlines from your own newsroom with the original story URL, publisher, publication time, update or correction status, and available desk or topic metadata. We would collect the feed centrally and display the headline with attribution and a link back to the original.

Could you quote two options?

1. Public browser display of headlines, links and permitted metadata.
2. The same browser display plus read-only, structured delivery of the approved fields through an MCP endpoint that third-party clients and AI tools can query. Please specify any audience, access, client-use, retention or export restrictions.

Please include the covered desks, delivery method, normal publication-to-feed delay, attribution format, update and withdrawal mechanisms, and allowed cache and archive duration. If you offer a short trial or a headline-only minimum package, we'd like to evaluate one. Please price excerpts separately.

Thank you.

## Integration acceptance

- Obtain an order form or written permission for each surface and field. A browser-only agreement can support the Wire while MCP delivery stays disabled for that publisher.
- Validate the trial feed against the order form. Confirm the publisher and desks, stable story and version IDs, canonical links, timestamps, embargoes, corrections, withdrawals, rate limits and allowed retention.
- Poll centrally, store the provider's position, deduplicate by publisher and stable story ID, and apply corrections and withdrawals before delivery. Browser refresh reads the stored snapshot.
- Measure publication-to-ingest delay and test replay, duplicate delivery, outages and rights restrictions. Prefer the direct version when a discovery result links to the same article.
