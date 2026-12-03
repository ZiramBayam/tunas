# Decisions

- Keep the deployed Base Sepolia alpha as the fallback. Put the vault in a new hook contract that inherits the existing PoolManager execution path.
- Pool WETH inside the hook’s PoolManager balance. Epoch shares are internal and redeemable at close.
- Denominate exposure in WETH purchase cost plus committed WETH. Key exposure by request ID across clones. Use nominal receipt units for quantity and quotes.
- Settle each acquired receipt position in one recycle call. Realized gains and losses net across the whole epoch before curator fees.
- Use retained Ethereum and Base Sepolia protocol deployments for integration. Model the haircut with an explicit mock queue. Verify real Lido payout independently.
- Give judges an expandable ledger using recorded transactions. Use the existing seller UI for the public alpha.
