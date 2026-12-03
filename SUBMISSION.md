# Tunas — Curated Markets for Pending Capital

Tunas is a curator-managed Uniswap v4 market that pools WETH to buy fractions of pending Lido withdrawal claims under enforced risk limits.

Lido withdrawals can leave capital waiting after the request is created. In our fixed 11-claim Ethereum sample, 625.48 ETH was eventually paid and the median finalization took 1.89 days. This measures queue usage. Willingness to pay for liquidity remains an open question.

Tunas lets a curator back multiple markets with cash from passive LPs. The hook aggregates acquired and committed exposure across every receipt clone of the same underlying withdrawal. Universal Router pays the seller and credits the hook with receipt units inside the same PoolManager settlement.

The demonstrated epoch accepts deposits from two LPs, backs three markets, rejects overlapping exposure, fills two fractional sales through Universal Router, absorbs a modeled haircut, recycles WETH and pays each LP their realized share. [Video walkthrough](evidence/epoch-demo.webm) · [Demo and receipts](DEMO.md) · [Judging criteria](HACKATHON.md) · [Research](RESEARCH.md)

| Form field | Value |
| --- | --- |
| Project | Tunas — Curated Markets for Pending Capital |
| Cohort | UHI 11 |
| Theme | Curated Liquidity / Active Management and Curation |
| Repository | [Submission branch](https://github.com/ZiramBayam/tunas/tree/feat/base-sepolia-alpha) |
| Demo | [Public epoch walkthrough](https://zirambayam.github.io/tunas/app/epoch/) |
| Video | [Browser walkthrough](https://zirambayam.github.io/tunas/app/epoch/epoch-demo.webm) |
| Evidence | [Ethereum fork receipts](https://zirambayam.github.io/tunas/app/epoch/epoch-fork.json) and [Base Sepolia fork receipts](https://zirambayam.github.io/tunas/app/epoch/epoch-base-rehearsal.json) |
| Partner integrations | None |

The public alpha demonstrates the earlier single-reserve seller flow. The epoch evidence comes from fork transactions. The final submission form confirmed receipt on December 3, 2026. No partner integrations.
