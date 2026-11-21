import argparse
import json
import subprocess
import sys

from deployment_manifest import json_bytes, write_atomic
from reserve_ops import (
    MANIFEST, WEI, ForkError, cast, event_topic_address, locked_reserve, positive_int,
)

ZERO_ADDRESS = "0x" + "0" * 40
NOMINAL = 100 * WEI
CAPACITY = 20 * WEI
PRICE = 995 * WEI // 1000


def originate_pending(reserve):
    steth = reserve.manifest["contracts"]["stETH"]
    reserve.send(reserve.seller, steth, "submit(address)", ZERO_ADDRESS, value=101 * WEI)
    reserve.send(reserve.seller, steth, "approve(address,uint256)", reserve.queue, NOMINAL)
    tx = reserve.send(
        reserve.seller, reserve.queue, "requestWithdrawals(uint256[],address)",
        f"[{NOMINAL}]", reserve.seller,
    )
    transfer = cast("keccak", "Transfer(address,address,uint256)")
    ids = [
        int(topics[3], 16) for log in tx["logs"]
        if log["address"].lower() == reserve.queue.lower()
        and len(topics := log["topics"]) == 4 and topics[0] == transfer
        and int(topics[1], 16) == 0 and event_topic_address(topics[2]) == reserve.seller
    ]
    if len(ids) != 1 or reserve.request_status(ids[0]) != (NOMINAL, reserve.seller, False, False):
        raise ForkError("Unexpected pending request issuance")
    return ids[0], tx["transactionHash"]


def historical_scene(reserve, request_id, original_owner, nominal):
    receipt = reserve.prepare(request_id)["receipt"]
    rpc = reserve.rpc
    rpc.call("anvil_impersonateAccount", original_owner)
    try:
        if int(rpc.call("eth_getBalance", original_owner, "latest"), 16) < WEI:
            rpc.call("anvil_setBalance", original_owner, hex(WEI))
        consent = reserve.send(
            original_owner, reserve.queue, "safeTransferFrom(address,address,uint256)",
            original_owner, reserve.seller, request_id,
        )
    finally:
        rpc.call("anvil_stopImpersonatingAccount", original_owner)

    reserve.send(reserve.seller, reserve.queue, "approve(address,uint256)", receipt, request_id)
    reserve.send(reserve.seller, receipt, "wrap()")
    portion = nominal // 10
    reserve.send(reserve.seller, receipt, "transfer(address,uint256)", reserve.capital, portion)
    payout = reserve.read(
        receipt, "claim(uint256)(uint256)", reserve.claim_hint(request_id), actor=reserve.curator,
    )
    if int(payout) <= 0 or reserve.request_status(request_id) != (nominal, receipt, True, False):
        raise ForkError("Historical receipt is not claimable")
    balances = [int(reserve.read(receipt, "balanceOf(address)(uint256)", actor))
                for actor in (reserve.seller, reserve.capital)]
    if balances != [nominal - portion, portion]:
        raise ForkError("Unexpected historical receipt split")
    return {
        "scene": "historical", "requestId": str(request_id), "receipt": receipt,
        "claimableWei": payout,
        "provenance": {
            "kind": "canonical-finalized-with-local-impersonation", "originalOwner": original_owner,
            "consentTx": consent["transactionHash"], "split": "local-transfer",
        },
    }


def rollback_seed(reserve, snapshot, start_block):
    rpc = reserve.rpc
    expected = {tx["hash"] for tx in reserve.transactions} | set(reserve.submitted)
    end_block = int(rpc.call("eth_blockNumber"), 16)
    for number in range(start_block + 1, end_block + 1):
        block = rpc.call("eth_getBlockByNumber", hex(number), False)
        if not set(block["transactions"]) <= expected:
            raise ForkError("Seed failed with unrelated transactions on the fork. Snapshot retained.")
    pool = rpc.call("txpool_content")
    submitted = set(reserve.submitted)
    for group in ("pending", "queued"):
        for transactions in pool[group].values():
            for transaction in transactions.values():
                if transaction["hash"] in submitted:
                    rpc.call("anvil_dropTransaction", transaction["hash"])
    if not rpc.call("evm_revert", snapshot):
        raise ForkError("Unable to restore seed snapshot")


def seed(reserve, historical_id):
    if reserve.manifest["receipts"]:
        raise ForkError("Deployment already seeded")
    nominal, original_owner, finalized, claimed = reserve.request_status(historical_id)
    if not finalized or claimed or nominal < 10:
        raise ForkError("Expected a finalized, unclaimed historical request")

    rpc = reserve.rpc
    start_block = int(rpc.call("eth_blockNumber"), 16)
    snapshot = rpc.call("evm_snapshot")
    try:
        reserve.fund(100 * WEI)
        pending_id, origination = originate_pending(reserve)
        receipt = reserve.prepare(pending_id)["receipt"]
        pending_state = reserve.commit(receipt, CAPACITY, PRICE, 86400)
        if pending_state["supply"] != "0" or int(pending_state["bid"]["cash"]) != CAPACITY * PRICE // WEI:
            raise ForkError("Pending scene has unexpected custody or commitment")
        pending = {
            "scene": "pending", "requestId": str(pending_id), "receipt": receipt,
            "provenance": {"kind": "canonical-queue-local-origination", "originationTx": origination},
        }
        historical = historical_scene(reserve, historical_id, original_owner, nominal)
        updated = {
            **reserve.manifest, "receipts": [pending, historical],
            "seedTransactions": reserve.transactions,
        }
        write_atomic(MANIFEST, json_bytes(updated))
    except Exception:
        rollback_seed(reserve, snapshot, start_block)
        raise
    return {"transactions": reserve.transactions, "pendingState": pending_state, "receipts": updated["receipts"]}


def main():
    parser = argparse.ArgumentParser(description="Seed the two Tunas demo scenes")
    parser.add_argument("--port", type=int, default=8545)
    parser.add_argument("--historical-id", type=positive_int, default=141701)
    args = parser.parse_args()
    try:
        with locked_reserve(args.port) as reserve:
            result = seed(reserve, args.historical_id)
    except (ForkError, KeyError, OSError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
