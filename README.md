# Tunas

Tunas lets holders of a Lido withdrawal request sell part of their pending withdrawal rights for WETH. The holder keeps the unsold share and can redeem it after the request is finalized. A funded reserve bid provides the WETH for the sale through a Uniswap v4 hook.

## Base Sepolia demo

The deployment uses Base Sepolia (chain ID `84532`), testnet WETH, and a mock Lido withdrawal queue. The [read-only walkthrough](https://zirambayam.github.io/tunas/app/demo/) explains the flow and shows the recorded transactions without a wallet. If your wallet flags the site, leave it disconnected.

1. **Sell rights** — Select the pending request, enter the portion to sell, and review the quote before accepting the reserve bid. The [demo sale](https://sepolia.basescan.org/tx/0x2ac89ea895a3e860126e6d013379c6cdce8e248cb8082741a2e741a6fc5cda35) paid 0.000398 WETH and left the seller with 80% of the original rights.
2. **Claims** — Claim a finalized withdrawal into its receipt contract, then redeem the receipt units for WETH. The [demo redemption](https://sepolia.basescan.org/tx/0x37af03d092d7a13b17f54eb5457d47a14627d43bfd0136e16825b5e976cb20e5) paid 0.00095 WETH.
3. **Reserve** — Check the funded bids, remaining bid capacity, and reserve inventory.

The recorded finalized request has already been redeemed. Use a fresh local deployment to replay both transactions.

## Run locally

Use Node.js 24 or later, pnpm, Python 3, Foundry, and an Ethereum archive RPC that can serve block `26426211`. Foundry uses the Solidity version pinned in [contracts/foundry.toml](contracts/foundry.toml). Run the following from the repository root in separate terminals.

**Terminal 1** — Start the archive RPC bridge. Set `TUNAS_FORK_RPC_URL` to your HTTPS endpoint in this terminal first.

```sh
python3 contracts/script/archive_bridge.py --port 18547
```

**Terminal 2** — Start Anvil on chain ID `31337`.

```sh
anvil --host 127.0.0.1 --port 8545 --chain-id 31337 \
  --fork-url http://127.0.0.1:18547 --fork-block-number 26426211 \
  --fork-state-by-number --mnemonic-random 12
```

**Terminal 3** — Deploy the contracts, seed the pending and finalized requests, and start the frontend.

```sh
python3 contracts/script/deploy_local.py
python3 contracts/script/seed_demo.py
cd apps
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:3000/app](http://localhost:3000/app). To submit a demo transaction, connect the local seller account listed in the generated `deployments/local.json` using a development wallet on chain ID `31337`. Deploy and seed again after resetting Anvil.

To run the frontend against the existing Base Sepolia deployment, use `NEXT_PUBLIC_TUNAS_DEPLOYMENT=base-sepolia pnpm dev` from `apps/`. That profile reads the checked-in [Base Sepolia manifest](deployments/base-sepolia/manifest.json) and its ABI files.

## Tests

```sh
pnpm --dir apps test
pnpm --dir apps lint
forge test --root contracts
```

The fork-based contract tests use `TUNAS_FORK_RPC_URL`. Point it at your Ethereum archive endpoint or the running local bridge.

## Repository layout

| Path | Contents |
| --- | --- |
| [apps/](apps/) | Next.js frontend, deployment API, and browser checks |
| [contracts/](contracts/) | Factory, receipt, Uniswap v4 hook, Solidity tests, and deployment scripts |
| [deployments/](deployments/) | Deployment manifests and contract ABIs |
