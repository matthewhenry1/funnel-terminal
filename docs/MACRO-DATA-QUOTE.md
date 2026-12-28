# Macro market data quote request

Status — Ready to send. No vendor quote or entitlement has been obtained.

## Recipients

- [Twelve Data sales](https://twelvedata.com/pricing-business) for cross-asset coverage and optional exchange add-ons.
- [CME Group Market Data](https://www.cmegroup.com/tools-information/contacts-list.html) or a licensed distributor for ES and NQ if those contracts need a separate agreement.

## Draft

**Subject — Quote for delayed U.S. index and futures data for a public dashboard and read-only API**

Hello,

We're building Terminal, a public market dashboard with a read-only Model Context Protocol (MCP) endpoint that returns structured quotes and historical observations to third-party clients. We collect data on our server, store it for historical views, and serve the same observations to both consumers.

Could you confirm coverage and quote your smallest package for these exact series?

| Series | Required identity |
| --- | --- |
| SPX | S&P 500 cash price index |
| NDX | Nasdaq-100 cash price index |
| VIX | Cboe VIX cash index |
| DXY | ICE U.S. Dollar Index cash index |
| ES, NQ | CME E-mini S&P 500 and Nasdaq-100 futures, with individual expiries and official settlements |

Please price delayed or end-of-day coverage separately from real time. If you only cover a subset, please identify the available symbols and their original source. For futures, please identify the exchange, session calendar, contract metadata, expiry, official settlement time, and any available continuous history and roll policy.

We need permission for public browser display and third-party programmatic delivery through the MCP endpoint. Please specify any access controls, subscriber reporting, separate redistribution fees, permitted cache and history retention, data export restrictions, attribution, and whether the license covers percentage changes, sparklines and downsampled chart points. Please include sample responses, available historical depth, update delay, minimum monthly commitment, one-time fees and exchange fees.

Thanks.
