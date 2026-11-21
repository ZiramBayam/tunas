import argparse
import fcntl
import json
import subprocess
import sys
from contextlib import contextmanager

from deploy_local import DEPLOYMENTS_DIR, cast, checksum, send_transaction
from deployment_manifest import receipt_summary, verify_active
from local_fork import ForkError, LocalRPC

WEI = 10**18
MANIFEST = DEPLOYMENTS_DIR / "local.json"


@contextmanager
def locked_reserve(port):
    with (DEPLOYMENTS_DIR / ".local.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield Reserve(LocalRPC(port), json.loads(MANIFEST.read_text()))


def event_topic_address(value):
    return checksum("0x" + value[-40:])


def positive_int(value):
    amount = int(value)
    if not 0 < amount < 2**256:
        raise argparse.ArgumentTypeError("expected a positive uint256")
    return amount


class Reserve:
    def __init__(self, rpc, manifest):
        verify_active(rpc, manifest)
        self.rpc = rpc
        self.manifest = manifest
        self.queue = manifest["contracts"]["queue"]
        self.hook = manifest["contracts"]["hook"]
        self.factory = manifest["contracts"]["factory"]
        self.weth = manifest["contracts"]["weth"]
        self.manager = manifest["contracts"]["poolManager"]
        self.seller = manifest["roles"]["seller"]
        self.curator = manifest["roles"]["curator"]
        self.capital = manifest["roles"]["capitalOwner"]
        self.transactions = []
        self.submitted = []
        for signature, expected in {
            "curator()(address)": self.curator, "capitalOwner()(address)": self.capital,
            "factory()(address)": self.factory, "manager()(address)": self.manager,
            "weth()(address)": self.weth,
        }.items():
            if self.read(self.hook, signature).lower() != expected.lower():
                raise ForkError(f"Unexpected hook binding: {signature}")

    def read(self, target, signature, *args, actor=None):
        call = {"to": target, "data": cast("calldata", signature, *map(str, args))}
        if actor:
            call["from"] = actor
        raw = self.rpc.call("eth_call", call, "latest")
        data = json.loads(cast("abi-decode", "--json", signature, raw))["data"]
        return data[0] if len(data) == 1 else data

    def send(self, actor, target, signature, *args, value=0):
        call = {"from": actor, "to": target, "data": cast("calldata", signature, *map(str, args))}
        if value:
            call["value"] = hex(value)
        try:
            for attempt in range(3):
                try:
                    self.rpc.call("eth_call", call, "latest")
                    break
                except ForkError as error:
                    transient = any(text in str(error).lower() for text in ("502", "timed out", "connection reset"))
                    if not transient or attempt == 2:
                        raise
            receipt = send_transaction(self.rpc, call, submitted=self.submitted, mine=True)
        except ForkError as error:
            raise ForkError(f"{signature}: {error}") from error
        self.transactions.append({
            **receipt_summary(receipt), "actor": actor, "action": signature,
            "effectiveGasPrice": str(int(receipt["effectiveGasPrice"], 16)),
        })
        return receipt

    def timestamp(self):
        return int(self.rpc.call("eth_getBlockByNumber", "latest", False)["timestamp"], 16)

    def request_status(self, request_id):
        rows = self.read(
            self.queue, "getWithdrawalStatus(uint256[])((uint256,uint256,address,uint256,bool,bool)[])",
            f"[{request_id}]",
        )
        amount, _, owner, _, finalized, claimed = rows[0]
        return int(amount), checksum(owner), finalized, claimed

    def registered(self, receipt):
        receipt = checksum(receipt)
        if not self.read(self.factory, "created(address)(bool)", receipt):
            raise ForkError("Receipt is not registered by the active factory")
        return receipt

    def bid_state(self, receipt):
        price, remaining, cash, until = self.read(
            self.hook, "bids(address)(uint256,uint256,uint256,uint64)", receipt
        )
        return {"price": price, "remaining": remaining, "cash": cash, "until": until}

    def inventory(self, receipt):
        return self.read(self.manager, "balanceOf(address,uint256)(uint256)", self.hook, int(receipt, 16))

    def state(self, receipt=None):
        state = {key: self.read(self.hook, f"{key}()(uint256)") for key in ("cash", "totalReserved", "freeCash")}
        if receipt:
            state.update(
                receipt=receipt, bid=self.bid_state(receipt),
                supply=self.read(receipt, "totalSupply()(uint256)"), acquiredUnits=self.inventory(receipt),
            )
        return state

    def fund(self, amount):
        balance = int(self.read(self.weth, "balanceOf(address)(uint256)", self.capital))
        if balance < amount:
            self.send(self.capital, self.weth, "deposit()", value=amount - balance)
        allowance = int(self.read(self.weth, "allowance(address,address)(uint256)", self.capital, self.hook))
        if allowance < amount:
            self.send(self.capital, self.weth, "approve(address,uint256)", self.hook, amount)
        self.send(self.capital, self.hook, "fund(uint256)", amount)
        return self.state()

    def prepare(self, request_id):
        amount, _, _, claimed = self.request_status(request_id)
        if claimed or amount == 0:
            raise ForkError("Withdrawal request is ineligible")
        tx = self.send(self.curator, self.factory, "create(uint256)", request_id)
        topic = cast("keccak", "ReceiptCreated(uint256,address,address)")
        matches = [
            log["topics"] for log in tx["logs"]
            if log["address"].lower() == self.factory.lower() and log["topics"][0] == topic
        ]
        if len(matches) != 1 or int(matches[0][1], 16) != request_id:
            raise ForkError("Unexpected ReceiptCreated event")
        receipt = self.registered(event_topic_address(matches[0][2]))
        return {"requestId": str(request_id), **self.state(receipt)}

    def commit(self, receipt, units, price, expires_in):
        receipt = self.registered(receipt)
        if not 0 < price <= WEI or not 0 < expires_in <= 14 * 86400:
            raise ForkError("Price or expiry exceeds the bid bounds")
        self.send(
            self.curator, self.hook, "bid(address,uint256,uint256,uint64)",
            receipt, units, price, self.timestamp() + expires_in,
        )
        return self.state(receipt)

    def release(self, receipt):
        receipt = self.registered(receipt)
        before = int(self.bid_state(receipt)["cash"])
        self.send(self.curator, self.hook, "release(address)", receipt)
        return {"released": str(before), **self.state(receipt)}

    def claim_hint(self, request_id):
        last = self.read(self.queue, "getLastCheckpointIndex()(uint256)")
        hints = self.read(self.queue, "findCheckpointHints(uint256[],uint256,uint256)(uint256[])",
                          f"[{request_id}]", 1, last)
        return hints[0]

    def claim(self, receipt):
        receipt = self.registered(receipt)
        request_id = int(self.read(receipt, "requestId()(uint256)"))
        before = int(self.read(self.weth, "balanceOf(address)(uint256)", receipt))
        self.send(self.curator, receipt, "claim(uint256)", self.claim_hint(request_id))
        realized = self.read(receipt, "realized()(uint256)")
        after = int(self.read(self.weth, "balanceOf(address)(uint256)", receipt))
        if not self.read(receipt, "settled()(bool)") or after - before != int(realized):
            raise ForkError("Claim payout does not match wrapper settlement")
        return {"requestId": str(request_id), "realized": realized, **self.state(receipt)}

    def recycle(self, receipt, units):
        receipt = self.registered(receipt)
        before = int(self.inventory(receipt))
        cash = int(self.read(self.hook, "cash()(uint256)"))
        self.send(self.curator, self.hook, "recycle(address,uint256)", receipt, units)
        after = self.state(receipt)
        if before - int(after["acquiredUnits"]) != units or int(after["cash"]) < cash:
            raise ForkError("Recycle does not match reserve settlement")
        return {"recycledWeth": str(int(after["cash"]) - cash), **after}


def main():
    parser = argparse.ArgumentParser(description="Operate the reserve on the active Tunas fork")
    parser.add_argument("--port", type=int, default=8545)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("fund").add_argument("amount", type=positive_int, help="WETH wei")
    commands.add_parser("prepare").add_argument("request_id", type=positive_int)
    commit = commands.add_parser("commit")
    commit.add_argument("receipt")
    commit.add_argument("units", type=positive_int, help="receipt wei")
    commit.add_argument("price", type=positive_int, help="WETH wei per whole receipt")
    commit.add_argument("expires_in", type=positive_int, help="seconds from the latest block")
    commands.add_parser("release").add_argument("receipt")
    commands.add_parser("claim").add_argument("receipt")
    recycle = commands.add_parser("recycle")
    recycle.add_argument("receipt")
    recycle.add_argument("units", type=positive_int, help="receipt wei")
    args = vars(parser.parse_args())
    port, command = args.pop("port"), args.pop("command")
    reserve = None
    try:
        with locked_reserve(port) as reserve:
            result = getattr(reserve, command)(**args)
            print(json.dumps({"transactions": reserve.transactions, **result}, indent=2))
    except (ForkError, KeyError, OSError, ValueError, subprocess.SubprocessError) as error:
        if reserve and reserve.transactions:
            print(json.dumps({"transactions": reserve.transactions}, indent=2), file=sys.stderr)
        sys.exit(str(error))


if __name__ == "__main__":
    main()
