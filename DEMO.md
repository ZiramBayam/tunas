# Replay the curator’s epoch

Open `/app/epoch` in the app to expand each ledger stage and inspect the corresponding receipts. The transaction walkthrough uses a genuine Base Sepolia Anvil fork with deployed Universal Router, Permit2, WETH and PoolManager. A separate Ethereum fork test exercises the Lido queue itself. The demo queue models finalization and the haircut.

All amounts below are WETH except the nominal units sold. Realized P&L includes settled positions only.

| Stage | WETH cash | Committed cash | Uncommitted cash | Open inventory cost | Cumulative proceeds | Realized P&L |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| LPs deposit 60 and 40 | 100 | 0 | 100 | 0 | 0 | 0 |
| Three bids for 20 units each at 0.98 | 100 | 58.8 | 41.2 | 0 | 0 | 0 |
| Router fills 10 units and 5 units | 85.3 | 44.1 | 41.2 | 14.7 | 0 | 0 |
| First claim settles at 97%, unused bid released | 95 | 34.3 | 60.7 | 4.9 | 9.7 | −0.1 |
| Second claim settles at 100%, unused bid released | 100 | 19.6 | 80.4 | 0 | 14.7 | 0 |
| Third bid expires, epoch closes | 100 | 0 | 100 | 0 | 14.7 | 0 |
| LPs redeem 60 and 40 | 0 | 0 | 0 | 0 | 14.7 | 0 |

The duplicate clone bid asks for another 5.88 WETH against a request already backed by 19.6 WETH. The hook rejects it because the resulting 25.48 WETH exceeds the 25 WETH request cap. The two positions net to zero realized P&L, so the performance fee is zero.

[Narrated browser recording](evidence/epoch-demo.webm) · [Base Sepolia fork receipts](evidence/epoch-base-rehearsal.json) · [Ethereum mainnet fork receipts](evidence/epoch-fork.json)

## Reproduce

From the repository root, run an isolated Ethereum mainnet fork on an archive provider and execute the replay in a separate terminal.

```sh
anvil --host 127.0.0.1 --port 18549 --chain-id 31337 \
  --fork-url "$TUNAS_FORK_RPC_URL" --fork-state-by-number --fork-block-number 26426211
python3 contracts/script/epoch_demo.py --output /tmp/tunas-epoch.json
```

For the Base Sepolia fork, start Anvil with `--port 18550 --chain-id 84532 --fork-url https://sepolia.base.org`. Then use `python3 contracts/script/epoch_demo.py --port 18550 --base-sepolia-fork --output /tmp/tunas-base-epoch.json`. The script mines a real CREATE2 hook deployment. Fork hashes and contract addresses are recorded in the output. Fresh transaction IDs may differ.

To check the walkthrough on desktop and mobile and capture a fresh recording, run the app and provide a Playwright module with Chromium installed.

```sh
node apps/qa/epoch-browser.mjs /path/to/playwright/index.mjs http://127.0.0.1:3000 /tmp/tunas-browser
```

## Base Sepolia deployment

With a funded Base Sepolia keystore, deploy a fresh mock queue, factory and vault. The command verifies chain ID and pinned external contract bytecode before signing. Verify the output manifest on the explorer.

```sh
python3 contracts/script/deploy_epoch_testnet.py \
  --keystore /path/to/testnet-keystore \
  --password-file /path/to/password-file \
  --output /tmp/tunas-public-epoch.json
```

Pass `--rehearse-port 18550` with a loopback-only signer to run the same signed deployment on the fork. Public testnet addresses for this epoch remain pending. [Existing public alpha manifest](deployments/base-sepolia-alpha/manifest.json)
