# Withdrawal evidence and economics

## Observed Ethereum activity

On December 3, 2026, the first page of the Lido queue’s recent Blockscout logs included 11 `WithdrawalClaimed` events. The fixed sample records the claim transactions, Wei paid, original stETH amount, first finalized block and latency. Ethereum RPC verified each payout against the transaction log and each finalization boundary against `getLastFinalizedRequestId`. [Claim data](evidence/lido-claims.json) · [Blockscout source](https://eth.blockscout.com/api/v2/addresses/0x889edC2eDab5f40e902b864aD4d7AdE8E412F9B1/logs) · [Reproduction script](contracts/script/sample_withdrawals.py)

- Total requested and claimed were both **625.477653194537909429**, in stETH and ETH respectively. One 600 ETH claim accounts for about 96% of that volume.
- Amounts ranged from **0.001 to 600 stETH**. Request-to-finalization ranged from **0.45 to 3.83 days**, with a **1.89-day median**. Finalization makes the claim available. Users can claim later.
- All 11 paid their full nominal amount. This claim-selected sample misses requests still pending and cannot estimate population-wide delay or haircut rates.
- The Lido API estimated roughly **4.30 days** for the current queue at the time of the check and returned December 7 at 12:30 UTC. This was a forecast. Dune exposed the SQL for the fixed May–August cohort. Its results API returned HTTP 401 without a key. [Lido API](https://docs.lido.fi/integrations/api/#withdrawals-api) · [Dune SQL](https://dune.com/queries/8206763)
- The queue uses a transferable ERC-721 and permits ETH payouts below nominal. The contracts test a real finalized Lido payout separately from the mock haircut. [Lido queue docs](https://docs.lido.fi/contracts/withdrawal-queue-erc721/) · [Mainnet fork tests](contracts/test/TunasFork.t.sol)

Queue usage demonstrates capital waiting for finalization. Willingness to sell pending claims, acceptable discounts, order fill rates and LP demand remain unmeasured. The receipt sample has no purchase-price data. Historical trading profitability remains unmeasured.

## Break-even sensitivity

Let `x` be nominal units purchased, `p` be WETH paid per unit, `h` the payout haircut, `G` allocated transaction cost in ETH, `r` the assumed opportunity APR and `d` the finalization delay in days. At simple interest, purchase cost is `x*p`, payout is `x*(1-h)` and capital cost is `x*p*r*d/365`. The minimum break-even discount is `1 - (1-h-G/x)/(1+r*d/365)`.

Assume 10 nominal ETH, 8% opportunity APR and 900,000 allocated gas at 10 gwei, for 0.009 ETH gas. The Base Sepolia fork measured 349,121 gas for the first Router fill, 303,165 for the initial bid and 181,212 for recycle. The 900,000 gas figure is an illustration. Actual allocation depends on who pays for preparation, approvals, unfilled bids, claim, L1 data fees on rollups, and recovery. The calculation also excludes time spent committing capital before the fill. [Fork transaction receipts](evidence/epoch-base-rehearsal.json)

| Payout haircut | Break-even discount at 1.89 days | At 3.83 days |
| --- | ---: | ---: |
| 0% | 13.13 bps | 17.39 bps |
| 0.5% | 63.11 bps | 67.34 bps |
| 2% | 213.05 bps | 217.22 bps |
| 3% | 313.01 bps | 317.13 bps |

At the same 0.009 ETH gas allocation, gas alone consumes 90 bps for a one-unit fill and 9 bps for a ten-unit fill. Short queues and small tickets leave little room for a spread. Long delays increase both potential willingness to pay and the LP cost of waiting.

## Alternatives

| Alternative | What it offers | Tunas’s design choice |
| --- | --- | --- |
| Fluid StETHQueue | Debt-backed early liquidity. The reviewed path accepts stETH and originates the withdrawal itself. | Buy a slice of an existing request and hold its payout risk. |
| Whole-NFT secondary sales | Transfer the queue NFT to a buyer at an agreed price. A token transfer alone cannot establish a sale price. | Sell specific units from a fractional receipt against already-funded bids. |
| Fluxa, UHI10 | A v4 hook proposal for RWA exit liquidity and queued assets. | Apply a shared LP budget and per-request exposure caps to Lido claims. |
| Direct sale or OTC | Can reproduce the economic transfer with funded quotes and custody. | One v4 Router flow with per-bid settlement and shared on-chain policy. |

Sources for the comparison include Fluid’s governance proposal and implementation, the Lido ERC-721 documentation, and Atrium’s prior submission export. Fluxa makes exit liquidity for queued assets clear prior art. [Fluid governance](https://gov.fluid.io/t/deploy-steth-redemption-protocol-on-fluid/693) · [Fluid source](https://github.com/Instadapp/fluid-contracts-public/blob/b6d3005fa65c95b15d6ac53e7f55742af3455747/contracts/protocols/steth/main.sol) · [UHI submission directory](https://github.com/AtriumAcademy/UHI-Hook-Data)
