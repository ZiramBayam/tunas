"""Replay the epoch on a disposable Ethereum or Base Sepolia Anvil fork."""
import argparse
import json
from pathlib import Path

from deploy_local import build_contracts, cast, encode_constructor, mine_hook, send_transaction
from deployment_manifest import receipt_summary
from local_fork import EXTERNAL, FORK_BLOCK, ForkError, LocalRPC, verify_fork
from reserve_ops import Reserve, WEI
from seller_flow import sell

POLICY = "openEpoch((uint128,uint128,uint128,uint64,uint64,uint64,uint64,uint16))"
ARTIFACTS = {
    "factory": ("TunasFactory.sol", "TunasFactory"),
    "hook": ("TunasEpoch.sol", "TunasEpoch"),
    "queue": ("MockWithdrawalQueue.sol", "MockWithdrawalQueue"),
}


def replay(rpc, base):
    contracts = {key: address for key, (address, _) in EXTERNAL.items()}
    if base:
        manifest = Path(__file__).resolve().parents[2] / "deployments/base-sepolia-alpha/manifest.json"
        live = json.loads(manifest.read_text())
        fork = rpc.call("anvil_nodeInfo")["forkConfig"]
        if int(rpc.call("eth_chainId"), 16) != 84532 or not fork.get("forkBlockNumber"):
            raise ForkError("Expected a Base Sepolia Anvil fork")
        contracts = live["contracts"]
        for key in ("weth", "poolManager", "router", "quoter", "permit2", "create2Deployer"):
            if rpc.call("eth_getCode", contracts[key], "latest") == "0x":
                raise ForkError(f"Missing Base Sepolia dependency {key}")
        block = fork["forkBlockNumber"]
    else:
        verify_fork(rpc)
        block = FORK_BLOCK

    curator, lp1, lp2, seller, keeper, *_ = rpc.call("eth_accounts")
    deployed = build_contracts(None, ARTIFACTS)
    receipts = {}

    def deploy(name, inputs=()):
        init = encode_constructor(deployed[name]["bytecode"]["object"], *inputs)
        if name == "hook":
            proxy = contracts["create2Deployer"]
            addr, salt = mine_hook(rpc, proxy, cast("keccak", init))
            tx = send_transaction(rpc, {"from": curator, "to": proxy, "data": salt + init[2:]})
        else:
            tx = send_transaction(rpc, {"from": curator, "data": init})
            addr = tx["contractAddress"]
        assert rpc.call("eth_getCode", addr, "latest") != "0x"
        receipts[name] = receipt_summary(tx)
        return addr

    reserve = object.__new__(Reserve)
    reserve.rpc = rpc
    reserve.transactions = []
    reserve.submitted = []
    reserve.weth = contracts["weth"]
    reserve.manager = contracts["poolManager"]
    reserve.curator = curator
    reserve.seller = seller
    reserve.queue = deploy("queue")
    reserve.factory = deploy("factory", (reserve.queue, reserve.weth))
    reserve.hook = deploy("hook", (reserve.manager, reserve.factory, curator))
    contracts = {key: contracts[key] for key in ("poolManager", "weth", "router", "quoter", "permit2", "create2Deployer")}
    contracts.update(hook=reserve.hook, queue=reserve.queue, factory=reserve.factory)
    reserve.manifest = {"contracts": contracts}

    cap, total, floor = (25 * WEI, 60 * WEI, 40 * WEI)
    price = 98 * WEI // 100
    fund_end = reserve.timestamp() + 300
    end = fund_end + 86400
    reserve.send(curator, reserve.hook, POLICY, f"({cap},{total},{floor},{95*WEI//100},{price},{fund_end},{end},1000)")
    for lp, amount in ((lp1, 60 * WEI), (lp2, 40 * WEI)):
        reserve.send(lp, reserve.weth, "deposit()", value=amount)
        reserve.send(lp, reserve.weth, "approve(address,uint256)", reserve.hook, amount)
        reserve.send(lp, reserve.hook, "deposit(uint256)", amount)

    snapshots = {}
    def snapshot(label):
        state = reserve.state()
        for key in ("principal", "inventoryCost", "totalSpent", "proceeds", "fee", "realizedAssets", "outstandingShares"):
            state[key] = reserve.read(reserve.hook, f"{key}()(uint256)")
        state["realizedPnL"] = reserve.read(reserve.hook, "realizedPnL()(int256)")
        snapshots[label] = state

    snapshot("funded")
    rpc.call("evm_setNextBlockTimestamp", fund_end)
    rpc.call("evm_mine")
    markets = []
    for id_ in (1, 2, 3):
        reserve.send(curator, reserve.queue, "createRequest(uint256,address,uint256)", id_, seller, 100 * WEI)
        markets.append(reserve.prepare(id_)["receipt"])
        reserve.send(curator, reserve.hook, "bid(address,uint256,uint256,uint64)", markets[-1], 20 * WEI, price, end)
    snapshot("threeBids")

    duplicate = reserve.prepare(1)["receipt"]
    data = cast("calldata", "bid(address,uint256,uint256,uint64)", duplicate, str(6 * WEI), str(price), str(end))
    reject = rpc.call("eth_sendTransaction", {"from": curator, "to": reserve.hook, "data": data, "gas": hex(500000)})
    rpc.call("evm_mine")
    rejected = rpc.call("eth_getTransactionReceipt", reject)
    assert rejected["status"] == "0x0"
    assert int(reserve.read(reserve.hook, "requestExposure(uint256)(uint256)", 1)) == 196 * WEI // 10

    sales = [sell(reserve, markets[0], 10 * WEI), sell(reserve, markets[1], 5 * WEI)]
    snapshot("filled")
    for id_, payout, units in ((1, 97, 10), (2, 100, 5)):
        market = markets[id_ - 1]
        reserve.send(curator, reserve.queue, "finalize(uint256)", id_, value=payout * WEI)
        reserve.send(keeper, market, "claim(uint256)", id_)
        reserve.send(keeper, reserve.hook, "release(address)", market)
        reserve.send(keeper, reserve.hook, "recycle(address,uint256)", market, units * WEI)
        snapshot(f"settled{id_}")

    rpc.call("evm_setNextBlockTimestamp", end)
    rpc.call("evm_mine")
    reserve.send(keeper, reserve.hook, "release(address)", markets[2])
    reserve.send(keeper, reserve.hook, "closeEpoch()")
    snapshot("closed")
    redemptions = []
    for lp, expected in ((lp1, 60 * WEI), (lp2, 40 * WEI)):
        before = int(reserve.read(reserve.weth, "balanceOf(address)(uint256)", lp))
        tx = reserve.send(lp, reserve.hook, "redeem()")
        delta = int(reserve.read(reserve.weth, "balanceOf(address)(uint256)", lp)) - before
        assert delta == expected
        redemptions.append({"lp": lp, "wethWei": str(delta), "tx": tx["transactionHash"]})
    snapshot("redeemed")
    assert int(snapshots["redeemed"]["cash"]) == int(snapshots["redeemed"]["outstandingShares"]) == 0
    block_hash = rpc.call("eth_getBlockByNumber", hex(block), False)["hash"]
    return dict(environment="Base Sepolia Anvil fork" if base else "Ethereum mainnet Anvil fork",
                forkBlock=block, forkHash=block_hash, withdrawalSource="MockWithdrawalQueue",
                contracts=contracts, deploy=receipts, markets=markets, snapshots=snapshots, sales=sales,
                rejectedBid=receipt_summary(rejected), redemptions=redemptions, transactions=reserve.transactions)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=18549)
    parser.add_argument("--base-sepolia-fork", action="store_true")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    args.output.write_text(json.dumps(replay(LocalRPC(args.port), args.base_sepolia_fork), indent=2) + "\n")
