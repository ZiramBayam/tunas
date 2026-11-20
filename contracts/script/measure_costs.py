import argparse
import json
import signal
import subprocess
import sys

from deploy_local import DEPLOYMENTS_DIR
from deployment_manifest import json_bytes, write_atomic
from reserve_ops import WEI, ForkError, locked_reserve
from seed_demo import originate_pending, rollback_seed
from seller_flow import sell

UNITS = 10 * WEI
PRICE = 995 * WEI // 1000


def summarize(transactions, fills):
    gas = sum(int(tx["gasUsed"]) for tx in transactions)
    cost = sum(int(tx["gasUsed"]) * int(tx["effectiveGasPrice"]) for tx in transactions)
    return {
        "gasUsed": str(gas), "costWei": str(cost),
        "costPerFillWei": str(cost // fills) if fills else None,
        "costPerFillRemainderWei": str(cost % fills) if fills else None,
    }


def campaign(reserve, fills):
    rpc = reserve.rpc
    start = int(rpc.call("eth_blockNumber"), 16)
    snapshot = rpc.call("evm_snapshot")
    reserve.transactions = []
    operator = []
    fixture = []
    seller = []
    receipts = []
    try:
        for _ in range(5):
            before = len(reserve.transactions)
            request_id, _ = originate_pending(reserve)
            fixture.extend(reserve.transactions[before:])
            before = len(reserve.transactions)
            receipt = reserve.prepare(request_id)["receipt"]
            reserve.commit(receipt, UNITS, PRICE, 86400)
            operator.extend(reserve.transactions[before:])
            receipts.append(receipt)
            print(f"Prepared {len(receipts)}/5 for {fills} fills", file=sys.stderr, flush=True)
        results = []
        for receipt in receipts[:fills]:
            before = len(reserve.transactions)
            results.append(sell(reserve, receipt, UNITS))
            seller.extend(reserve.transactions[before:])
        if fills < 5:
            expiry = max(int(reserve.bid_state(receipt)["until"]) for receipt in receipts)
            rpc.call("evm_setNextBlockTimestamp", expiry)
            rpc.call("evm_mine")
            before = len(reserve.transactions)
            for receipt in receipts[fills:]:
                reserve.release(receipt)
            operator.extend(reserve.transactions[before:])
        if any(int(reserve.bid_state(receipt)["cash"]) != 0 for receipt in receipts):
            raise ForkError("Campaign commitments were not fully consumed or released")
        result = {
            "prepared": 5, "successfulFills": fills, "nominalPurchasedWei": str(fills * UNITS),
            "operator": summarize(operator, fills), "seller": summarize(seller, fills),
            "operatorTransactions": operator, "sellerTransactions": seller,
            "fixtureTransactions": fixture, "results": results,
        }
        print(f"Campaign {fills}/5 verified", file=sys.stderr, flush=True)
        return result
    finally:
        rollback_seed(reserve, snapshot, start)


def measure(reserve):
    pending = next(scene for scene in reserve.manifest["receipts"] if scene["scene"] == "pending")
    receipt = pending["receipt"]
    if reserve.read(receipt, "totalSupply()(uint256)") != "0":
        raise ForkError("Expected the unwrapped pending demo baseline")
    start = int(reserve.rpc.call("eth_blockNumber"), 16)
    snapshot = reserve.rpc.call("evm_snapshot")
    reserve.transactions = []
    try:
        terms = reserve.bid_state(receipt)
        result = sell(reserve, receipt, UNITS)
        if result["actualWei"] != "9950000000000000000" or result["retainedUnits"] != str(90 * WEI):
            raise ForkError("Unexpected 10/100 sale outcome")
        pending_sale = {
            "fundedTerms": terms, **result, "seller": summarize(reserve.transactions, 1),
            "sellerTransactions": list(reserve.transactions),
        }
    finally:
        rollback_seed(reserve, snapshot, start)
    print("Pending 10/100 Router sale verified", file=sys.stderr, flush=True)
    report = {
        "deploymentId": reserve.manifest["deploymentId"],
        "environment": "local-fork", "chainId": reserve.manifest["chainId"],
        "forkBlockNumber": reserve.manifest["forkBlockNumber"],
        "costUnit": "wei", "pendingSale": pending_sale,
        "completed": False,
        "campaigns": [],
        "setupTransactions": reserve.manifest["transactions"],
        "fundingTransactions": [
            tx for tx in reserve.manifest.get("seedTransactions", [])
            if tx["actor"].lower() == reserve.capital.lower()
        ],
        "scope": {
            "operator": "per-request create, commit, expired releases including unfilled bids",
            "fixture": "canonical request origination, recorded separately",
            "setup": "factory, implementation, hook deployment and reserve funding excluded from per-fill cost",
            "settlement": "future pending-source claim and recycle costs remain unknown",
            "gasPrice": "actual local-fork receipt price",
        },
    }
    path = DEPLOYMENTS_DIR / "measurements.json"
    write_atomic(path, json_bytes(report))
    for fills in (5, 2, 1, 0):
        report["campaigns"].append(campaign(reserve, fills))
        write_atomic(path, json_bytes(report))
    report["completed"] = True
    write_atomic(path, json_bytes(report))
    return report


def stop_measurement(signum, frame):
    raise KeyboardInterrupt


def main():
    signal.signal(signal.SIGTERM, stop_measurement)
    parser = argparse.ArgumentParser(description="Measure Tunas transactions on isolated local snapshots")
    parser.add_argument("--port", type=int, default=8545)
    args = parser.parse_args()
    try:
        with locked_reserve(args.port) as reserve:
            report = measure(reserve)
    except (ForkError, KeyError, OSError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
