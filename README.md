# Tunas — Curated Markets for Pending Capital

Tunas pools WETH from LPs so a curator can buy fractions of pending Lido withdrawal claims through Uniswap v4 under enforceable epoch risk limits.

Eleven real Ethereum withdrawals totaled **625.48 ETH** in realized payout and took a **median 1.89 days** to finalize. This fixed, claim-selected sample measures queue usage. Seller willingness to accept a discount remains unmeasured. [Evidence and economics](RESEARCH.md)

The hook enforces one budget across pools and receipt clones. A curator cannot stack exposure to one underlying request by committing bids to multiple wrappers. PoolManager settles the fill through Universal Router. LPs redeem realized WETH after commitments clear and inventory settles.

## Try it in 60 seconds

- **Epoch** · Open the [public epoch walkthrough](https://zirambayam.github.io/tunas/app/epoch/) or [watch the video](https://zirambayam.github.io/tunas/app/epoch/epoch-demo.webm) to see two LP deposits, three funded bids, a rejected clone bid, real Router execution on a fork, a modeled haircut and full LP redemption. For an expandable ledger, run `pnpm --dir apps dev` and open [the local epoch walkthrough](http://localhost:3000/app/epoch).
- **Public fallback** · Open the [hosted withdrawal walkthrough](https://zirambayam.github.io/tunas/app/demo/) without a wallet or try the existing Base Sepolia alpha. The public hook is [`0xF60E…2A88`](https://sepolia.basescan.org/address/0xF60E286059F05084220aC8CB3bcB3CC1bEb92A88). Its sale and redemption transactions are linked below.
- **Verify** · Run `forge test --root contracts --offline` with `TUNAS_FORK_RPC_URL` set to an Ethereum archive provider. Replay the epoch and inspect addresses, block hashes and transaction receipts. [Replay commands](DEMO.md) · [Ethereum fork receipts](evidence/epoch-fork.json) · [Base Sepolia fork receipts](evidence/epoch-base-rehearsal.json)

The new vault is a hackathon prototype. LPs bear haircut and finalization risk. Testnet withdrawal finalization is modeled. The public deployment of the epoch vault remains pending. No partner integrations. [Judging map](HACKATHON.md) · [Vault rules](SPEC.md) · [Submission](SUBMISSION.md)

## Public alpha

The alpha is available for local rehearsal and uses a separate Base Sepolia deployment profile. A new wallet can take a pre-funded test withdrawal, sell part through v4, then finalize the same withdrawal and claim or redeem. The curator prepares new requests and bids in Reserve. The capital owner can wrap test ETH, approve WETH funding, and fund the reserve there.

Transactions use Base Sepolia ETH for gas. The original UHI walkthrough and a local Anvil rehearsal are available without spending public testnet ETH. The walkthrough remains usable when wallet access is paused.

Use `NEXT_PUBLIC_TUNAS_DEPLOYMENT=base-sepolia-alpha` to select the alpha manifest. Add `NEXT_PUBLIC_TUNAS_ALPHA_WALLET=enabled` to enable wallet access on a verified release or a local rehearsal. Wallet access is paused by default for the alpha.

To prepare a rehearsal, start a Base Sepolia Anvil fork on loopback, then use `contracts/script/deploy_base_sepolia.py --alpha --rehearse-port` with a local signer and a scratch output directory. The script deploys the alpha inventory, creates and funds five withdrawals, and writes the manifest and ABIs under `base-sepolia-alpha/`. Point the app's deployment API at a copy of these public artifacts for the rehearsal. Keep the signer files and journal outside the app.

The [alpha browser check](apps/qa/base-sepolia-alpha.mjs) accepts a Playwright module, rehearsal manifest, loopback RPC URL, loopback app URL, and evidence directory. It runs the full sale and redemption flow and restores the Anvil snapshot afterwards.

For Vercel, use `apps/` as the project root and enable access to source files outside that root so the deployment API can read the alpha manifest and ABI files. Use a public Base Sepolia alpha manifest for preview and production. Verify the manifest endpoint and the browser flow before promoting the preview.

## Base Sepolia demo

The deployment uses Base Sepolia (chain ID `84532`), testnet WETH, and a mock Lido withdrawal queue. The interactive walkthrough follows one request from a funded bid through sale, claim, and redemption. If your wallet flags the site, leave it disconnected.

1. **Sell rights** — Select the pending request, enter the portion to sell, and review the quote before accepting the reserve bid. The [demo sale](https://sepolia.basescan.org/tx/0x2ac89ea895a3e860126e6d013379c6cdce8e248cb8082741a2e741a6fc5cda35) paid 0.000398 WETH and left the seller with 80% of the original rights.
2. **Claims** — Claim a finalized withdrawal into its receipt contract, then redeem the receipt units for WETH. The [demo redemption](https://sepolia.basescan.org/tx/0x37af03d092d7a13b17f54eb5457d47a14627d43bfd0136e16825b5e976cb20e5) paid 0.00095 WETH.
3. **Reserve** — Check the funded bids, remaining bid capacity, and reserve inventory.

On Base Sepolia, request #1 is the recorded sale and request #2 is the recorded redemption. You can replay settlement of request #1 on an Anvil fork from the sale block. The replay verifies the public swap, then locally finalizes the mock request and accounts for the payout to both the seller and the reserve.

## Why Uniswap v4

A curator chooses the withdrawal request, purchase price, capacity, and expiry. The reserve locks WETH for that bid before the seller deposits their withdrawal NFT. Universal Router settles the sale through PoolManager. The hook enforces the committed bid and adjusts both capacity and cash on fill. See [TunasHook.sol](contracts/src/TunasHook.sol).

## Reproduce the same-request settlement

Start an isolated Anvil fork in one terminal.

```sh
anvil --host 127.0.0.1 --port 8545 --chain-id 84532 --silent \
  --fork-url https://sepolia.base.org --fork-block-number 65427182
```

From the repository root, install the frontend dependencies and run the replay. It restores the local fork snapshot after the run.

```sh
pnpm --dir apps install --frozen-lockfile
node apps/qa/base-sepolia-retained-replay.mjs http://127.0.0.1:8545
```

Expected result for a modeled payout of 0.0019 WETH: the seller redeems 0.00152 WETH for the 80% they kept, the reserve recovers 0.00038 WETH, and the receipt's payout balance and supply both reach zero.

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
