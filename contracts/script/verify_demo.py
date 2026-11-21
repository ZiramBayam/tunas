import argparse
import json
import subprocess
import sys

from deploy_local import DEPLOYMENTS_DIR
from deployment_manifest import json_bytes, write_atomic
from reserve_ops import WEI, ForkError, locked_reserve
from seed_demo import rollback_seed
from seller_flow import sell


def verify(reserve):
    scenes = {scene["scene"]: scene for scene in reserve.manifest["receipts"]}
    pending, historical = scenes["pending"], scenes["historical"]
    rpc = reserve.rpc
    start = int(rpc.call("eth_blockNumber"), 16)
    snapshot = rpc.call("evm_snapshot")
    reserve.transactions = []
    try:
        before = reserve.state(pending["receipt"])
        if before["supply"] != "0" or before["totalReserved"] != str(199 * WEI // 10):
            raise ForkError("Expected the original seeded demo baseline")
        sale = sell(reserve, pending["receipt"], 10 * WEI)
        if sale["actualWei"] != str(995 * WEI // 100) or sale["retainedUnits"] != str(90 * WEI):
            raise ForkError("Unexpected pending-sale result")
        rpc.call("evm_setNextBlockTimestamp", int(before["bid"]["until"]))
        rpc.call("evm_mine")
        released = reserve.release(pending["receipt"])
        if released["released"] != str(995 * WEI // 100) or released["acquiredUnits"] != str(10 * WEI):
            raise ForkError("Expiry changed purchased rights")

        receipt = historical["receipt"]
        settlement = reserve.claim(receipt)
        redeemed = []
        for actor in (reserve.capital, reserve.seller):
            units = reserve.read(receipt, "balanceOf(address)(uint256)", actor)
            balance = int(reserve.read(reserve.weth, "balanceOf(address)(uint256)", actor))
            reserve.send(actor, receipt, "redeem(uint256,address)", units, actor)
            paid = int(reserve.read(reserve.weth, "balanceOf(address)(uint256)", actor)) - balance
            redeemed.append(str(paid))
        if sum(map(int, redeemed)) != int(settlement["realized"]):
            raise ForkError("Historical payout was not conserved")
        if reserve.read(receipt, "totalSupply()(uint256)") != "0":
            raise ForkError("Historical receipt supply remains")
        report = {
            "deploymentId": reserve.manifest["deploymentId"],
            "environment": "local-fork",
            "pending": {"requestId": pending["requestId"], **sale, "release": released},
            "historical": {
                "requestId": historical["requestId"], "actualPayoutWei": settlement["realized"],
                "capitalRedeemedWei": redeemed[0], "sellerRedeemedWei": redeemed[1],
                "provenance": historical["provenance"],
            },
            "transactions": list(reserve.transactions),
            "snapshotRestored": True,
        }
    finally:
        rollback_seed(reserve, snapshot, start)
    if reserve.read(pending["receipt"], "totalSupply()(uint256)") != "0":
        raise ForkError("Pending baseline was not restored")
    if reserve.read(historical["receipt"], "settled()(bool)"):
        raise ForkError("Historical baseline was not restored")
    write_atomic(DEPLOYMENTS_DIR / "demo-verification.json", json_bytes(report))
    return report


def main():
    parser = argparse.ArgumentParser(description="Replay and restore both Tunas demo scenes")
    parser.add_argument("--port", type=int, default=8545)
    args = parser.parse_args()
    try:
        with locked_reserve(args.port) as reserve:
            report = verify(reserve)
    except (ForkError, KeyError, OSError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
