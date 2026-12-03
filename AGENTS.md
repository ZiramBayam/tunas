# Tunas repository instructions

Read [SPEC.md](SPEC.md) and [DEMO.md](DEMO.md) for epoch changes. Keep the existing deployment manifests available as the public fallback. Run Foundry from the repository root with `forge test --root contracts --offline` and provide a verified Ethereum archive RPC through `TUNAS_FORK_RPC_URL`. Run `pnpm --dir apps test` and `pnpm --dir apps lint` for web changes.

Use fork-only fixture controls against loopback Anvil. Keep signer files outside the repository. Mainnet transactions or real-fund spending require explicit authorization. Label genuine protocol deployments, modeled payout and public or local receipts in every submission artifact. Derive claim and ledger numbers from checked evidence.
