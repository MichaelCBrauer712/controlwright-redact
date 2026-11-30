# Controlwright Redact: pricing proposal (for your decision)

These are proposals, not decisions. Every number is yours to change. The code today holds placeholder limits (listed at the end) and has no seat count or gateway gate yet.

## What the market shows

PrivacyScrubber's public prices (their site, November 2026):

| Plan | Price | Notes |
| --- | --- | --- |
| Free | $0 | 15,000 characters per prompt, one profile, small file limits |
| PRO, one person | $15 a month or $110 lifetime | All profiles, batch files, offline OCR, receipts, 3 devices |
| TEAMS | $99 a month flat | Unlimited seats, locked rules, MDM rollout, Outlook guard, receipts |
| Enterprise / MCP | $299 a month or $2,990 a year | Claude desktop gateway, locked firm wide policy, audit exports |
| Developer SDK | $299 a month | Node library for developers |

Older pages showed lower prices, so they have raised them since launch. A flat team price is attractive to a firm of eight and hard to beat on price alone.

## Proposal

| Plan | Price | Includes | Does not include |
| --- | --- | --- | --- |
| Free | $0 | Page and extension, 4,000 characters, 50 table rows, client list up to 25 lines, 3 PDF pages | Word, Excel, scans, server, gateway, team rules file |
| Solo | $12 a month or $99 a year | No limits in the page, command line and extension; Word and Excel; scan reader on the command line; audit receipts | Gateway, server |
| Firm | $79 a month flat for up to 10 people, then $5 for each extra person | Everything in Solo plus the team rules file, the local server and REST API, and the Claude desktop gateway | Quote based items below |
| On premise or container | By quote | Firm plus the container for the firm's own cloud, a setup call, and a support commitment | |

Reasoning:
* The gateway is our clearest difference from PrivacyScrubber, whose gateway sits in a $299 a month tier. Including it in a $79 Firm plan makes the comparison easy for a small firm.
* A lifetime license is not proposed. It gives away support and updates for good, and the product is young.
* A free pilot for the first firm is better than discounting. It needs no billing account and tests the product on their real files.

## Things to decide before any price is published

1. Whether the gateway is paid at all in the first release, since it has not run against a real vendor system. One option is to call it a preview and not charge for it yet.
2. Annual only, or monthly too. Annual is simpler to run before the billing site exists.
3. Whether the Firm plan counts people or computers. The license is offline, so a count needs a design.
4. Refunds and a trial length, in the terms the attorney drafts.
5. Support promise (email only, business days) and what happens when a firm's AI vendor changes its site and breaks the extension.

## Hold off on

* Creating Stripe products, a Supabase project or a Vercel project until the plans above are settled and a first firm agrees to pay. None exists today, and a free pilot does not need them.
* Publishing any comparison to PrivacyScrubber until the attorney has read their license.

## What the code limits are today (placeholders in `src/license/license.ts`)

| Limit | Demo | Solo | Firm | Container |
| --- | --- | --- | --- | --- |
| Characters per text | 4,000 | no limit | no limit | no limit |
| Table rows | 50 | no limit | no limit | no limit |
| Client list lines | 25 | no limit | no limit | no limit |
| Excel and Word | no | yes | yes | yes |
| Scan reader | no | yes | yes | yes |
| PDF pages | 3 | no limit | no limit | no limit |
| Local server and REST API | no | no | yes | yes |
| Container | no | no | no | yes |

Not in the code yet: a seat count, a gateway gate, a trial period, and a way to show the plan in the extension.
