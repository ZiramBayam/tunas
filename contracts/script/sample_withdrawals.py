"""Recompute nominal, realized payout and first finalized block for the pinned claim sample."""
import json
import os
from subprocess import run
from functools import cache
from pathlib import Path

from deploy_local import cast

QUEUE = "0x889edC2eDab5f40e902b864aD4d7AdE8E412F9B1"
FILE = Path(__file__).resolve().parents[2] / "evidence/lido-claims.json"


def rpc(method, *params):
    body = json.dumps(dict(jsonrpc="2.0", id=1, method=method, params=params)).encode()
    for url in os.environ["TUNAS_FORK_RPC_URL"].split(","):
        response = run(["curl", "-fsS", "--max-time", "15", url, "-H", "Content-Type: application/json",
                        "--data-binary", "@-"], input=body, capture_output=True)
        if response.returncode == 0:
            payload = json.loads(response.stdout)
            if payload.get("result") is not None:
                return payload["result"]
    raise RuntimeError(f"RPC providers could not answer {method}")


@cache
def last_finalized(block):
    return int(rpc("eth_call", {"to": QUEUE, "data": last_selector}, hex(block)), 16)


if __name__ == "__main__":
    assert rpc("eth_chainId") == "0x1"
    rows = json.loads(FILE.read_text())
    last_selector = cast("sig", "getLastFinalizedRequestId()")
    claimed = cast("keccak", "WithdrawalClaimed(uint256,address,address,uint256)")
    for row in rows:
        if "latencySeconds" in row:
            continue
        id_ = row["id"]
        receipt = rpc("eth_getTransactionReceipt", row["claimTx"])
        log, = [log for log in receipt["logs"] if log["address"].lower() == QUEUE.lower()
                and log["topics"][0] == claimed and int(log["topics"][1], 16) == id_]
        assert row["claimedWei"] == str(int(log["data"], 16))
        high = row["claimBlock"]
        data = cast("calldata", "getWithdrawalStatus(uint256[])", f"[{id_}]")
        status = rpc("eth_call", {"to": QUEUE, "data": data}, hex(high))[2:]
        words = [int(status[i:i+64], 16) for i in range(0, len(status), 64)]
        _, _, nominal, _, _, requested, finalized, was_claimed = words
        assert finalized and was_claimed
        low = 17_300_000
        assert last_finalized(low) < id_ <= last_finalized(high), id_
        while low + 1 < high:
            mid = (low + high) // 2
            if last_finalized(mid) >= id_:
                high = mid
            else:
                low = mid
        block = rpc("eth_getBlockByNumber", hex(high), False)
        row.update(nominalWei=str(nominal), requestedTimestamp=requested, finalizedBlock=high,
                   finalizedBlockHash=block["hash"], latencySeconds=int(block["timestamp"], 16)-requested)
        FILE.write_text(json.dumps(rows, indent=2) + "\n")
