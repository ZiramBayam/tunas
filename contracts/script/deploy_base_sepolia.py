import argparse
import fcntl
import json
import re
import subprocess
import sys
import time
from pathlib import Path

from deploy_local import (
    ARTIFACTS, CONTRACTS_DIR, DEPLOYMENTS_DIR, HOOK_FLAGS, HOOK_MASK, build_contracts, cast,
    checksum, encode_constructor, mine_hook, read_address, verify_contract,
)
from deployment_manifest import build_manifest, json_bytes, receipt_summary, write_atomic
from local_fork import ForkError
from reserve_ops import event_topic_address

CHAIN_ID = 84532
RPC_URL = "https://sepolia.base.org"
TRACE_URL = "https://base-sepolia.blockscout.com/api/v2/transactions"
PREFIX = "base-sepolia/"
ALPHA_PREFIX = "base-sepolia-alpha/"
EXTERNAL = {
    "weth": ("0x4200000000000000000000000000000000000006", "83f731a17e6c0cdd04bc6f60b15d3e789e215b71403087b84b48650a1e5cbb21"),
    "poolManager": ("0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408", "03c45db6d09b14da7c1f7239a5a49697f976d395277e6d2acb6fbed3f9e0249f"),
    "router": ("0x492e6456d9528771018deb9e87ef7750ef184104", "952c879f642706a4d399eb917827b5a2a5519328446dba72aef3579909bf15ef"),
    "quoter": ("0x5e6B8B8AFA7e5CEF6C09dd2A67aBA9FB12C75623", "146bee3fc52c77af0dea3bb02e5d733841cd7e682e359c9b08b6ab2b36797c7f"),
    "permit2": ("0x000000000022D473030F116dDEE9F6B43aC78BA3", "dcde65555316946c298e4c60c6213eb5c3aeab4354d1f3fac5427236bcbb9ebe"),
    "create2Deployer": ("0x4e59b44847b379578588920cA78FbF26c0B4956C", "2fa86add0aed31f33a762c9d88e807c475bd51d0f52bd0955754b2608f7e4989"),
}
PENDING_NOMINAL = 2 * 10**15
FINALIZED_NOMINAL = 10**15
PAYOUT = 95 * 10**13
CAPACITY = 10**15
PRICE = 995 * 10**15
RESERVE = 15 * 10**14
COMMITTED = CAPACITY * PRICE // 10**18
ALPHA_COUNT = 5
ALPHA_PAYOUT = 19 * 10**14
MIN_GAS_BALANCE = 2 * 10**14
TARGETS = {**ARTIFACTS, "queue": ("MockWithdrawalQueue.sol", "MockWithdrawalQueue")}


class SepoliaRPC:
    def __init__(self, url):
        self.url = url

    def call(self, method, *params):
        if method == "web3_sha3":
            return cast("keccak", params[0])
        response = subprocess.run(
            ["curl", "-fsS", "--max-time", "30", "-H", "Content-Type: application/json", "--data-binary", "@-", self.url],
            input=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}),
            text=True, capture_output=True,
        )
        if response.returncode:
            raise ForkError(f"{method}: {response.stderr.strip()}")
        payload = json.loads(response.stdout)
        if "error" in payload:
            raise ForkError(f"{method}: {payload['error']['message']}")
        return payload["result"]

    def code_hash(self, address):
        code = self.call("eth_getCode", address, "latest")
        return cast("keccak", code) if code != "0x" else None

    def number(self, method, *params):
        return int(self.call(method, *params), 16)

    def read(self, target, signature, *args, actor=None):
        call = {"to": target, "data": cast("calldata", signature, *map(str, args))}
        if actor:
            call["from"] = actor
        raw = self.call("eth_call", call, "latest")
        values = json.loads(cast("abi-decode", "--json", signature, raw))["data"]
        return values[0] if len(values) == 1 else values


def verify_network(rpc, rehearsal):
    if rpc.number("eth_chainId") != CHAIN_ID:
        raise ForkError("Expected Base Sepolia chain ID 84532")
    if rehearsal:
        fork = rpc.call("anvil_nodeInfo").get("forkConfig") or {}
        if fork.get("forkUrl", "").rstrip("/") != RPC_URL:
            raise ForkError("Expected Anvil fork of the public Base Sepolia RPC")
    for name, (address, digest) in EXTERNAL.items():
        if rpc.code_hash(address) != "0x" + digest:
            raise ForkError(f"Unexpected Base Sepolia {name} runtime at {address}")
    if read_address(rpc, EXTERNAL["quoter"][0], cast("sig", "poolManager()")) != EXTERNAL["poolManager"][0]:
        raise ForkError("Unexpected Base Sepolia Quoter PoolManager")


def matching_calls(trace, request):
    if trace.get("error"):
        return 0
    matches = trace.get("type") == "CALL" and all(
        (trace.get(key) or "").lower() == request[key].lower() for key in ("from", "to", "input")
    ) and int(trace.get("value", "0x0"), 16) == int(request["value"], 16)
    return int(matches) + sum(matching_calls(child, request) for child in trace.get("calls", []))


def verify_wallet_relay(rpc, tx, request, digest):
    if rpc.url != RPC_URL or not request["to"] or tx.get("chainId") != hex(CHAIN_ID):
        return False
    receipt = rpc.call("eth_getTransactionReceipt", digest)
    if not receipt or receipt["status"] != "0x1" or receipt["blockHash"] != tx["blockHash"]:
        raise ForkError(f"Waiting for a successful receipt to verify the wallet relay: {digest}")
    code = rpc.call("eth_getCode", request["from"], receipt["blockNumber"])
    if not re.fullmatch(r"0xef0100[0-9a-fA-F]{40}", code):
        return False
    response = subprocess.run(
        ["curl", "-fsS", "--max-time", "15", f"{TRACE_URL}/{digest}/raw-trace"],
        text=True, capture_output=True,
    )
    if response.returncode:
        raise ForkError(f"Waiting for the Blockscout trace for {digest}. Rerun to check the recorded transaction.")
    trace = json.loads(response.stdout)
    return (
        all((trace.get(key) or "").lower() == tx[key].lower() for key in ("from", "to", "input"))
        and matching_calls(trace, request) == 1
    )


class DeploymentRun:
    def __init__(self, rpc, path, args, build):
        self.rpc, self.path = rpc, path
        self.deployer, self.seller = checksum(args.deployer), checksum(args.seller)
        self.browser_wallet = args.browser_wallet
        self.resume_browser_hash = args.resume_browser_hash
        self.retry_browser_step = args.retry_browser_step
        self.wallet = [] if self.browser_wallet else ["--keystore", str(args.keystore), "--password-file", str(args.password_file)]
        if not self.browser_wallet and checksum(cast("wallet", "address", *self.wallet)) != self.deployer:
            raise ForkError("Keystore does not match the specified deployer")
        identity = {"rpc": rpc.url, "deployer": self.deployer, "seller": self.seller, "artifacts": build["artifactHashes"]}
        if self.browser_wallet:
            identity["signer"] = "browser"
        if path.exists():
            self.journal = json.loads(path.read_text())
            if self.journal.get("identity") != identity:
                raise ForkError(f"Deployment journal belongs to a different run: {path}")
        else:
            minimum = (
                ALPHA_COUNT * (COMMITTED + ALPHA_PAYOUT) if getattr(args, "alpha", False) else RESERVE + PAYOUT
            ) + 10**15
            if rpc.number("eth_getBalance", self.deployer, "latest") < minimum:
                raise ForkError(f"Deployer requires at least {minimum} wei for reserve, payout and gas")
            if rpc.number("eth_getBalance", self.seller, "latest") < MIN_GAS_BALANCE:
                raise ForkError(f"Demo seller requires at least {MIN_GAS_BALANCE} wei for browser gas")
            nonce = rpc.number("eth_getTransactionCount", self.deployer, "latest")
            if rpc.number("eth_getTransactionCount", self.deployer, "pending") != nonce:
                raise ForkError("Wait for pending transactions from the deployer before starting")
            latest = rpc.call("eth_getBlockByNumber", "latest", False)
            self.journal = {"identity": identity, "nonce": nonce, "expiry": int(latest["timestamp"], 16) + 7 * 86400, "steps": {}}
            self.save()
        self.receipts = {}

    def save(self):
        write_atomic(self.path, json_bytes(self.journal))

    def send_browser(self, name, request, options):
        steps = self.journal["steps"]
        already_planned = name in steps
        if not already_planned:
            steps[name] = {"request": request}
            self.save()
        step = steps[name]
        if step["request"] != request:
            raise ForkError(f"{name}: planned browser transaction changed")
        if "hash" in step:
            return step

        candidate = self.resume_browser_hash or step.get("browserHash")
        self.resume_browser_hash = None
        if not candidate:
            nonce = self.rpc.number("eth_getTransactionCount", self.deployer, "pending")
            if nonce != int(request["nonce"], 16):
                raise ForkError(f"{name}: nonce changed. Inspect the wallet history and use --resume-browser-hash.")
            if already_planned and self.retry_browser_step != name:
                raise ForkError(f"{name}: check wallet history and use --resume-browser-hash or --retry-browser-step {name}.")
            to, data = request["to"], request["input"]
            destination = [to, data] if to else ["--create", data]
            print(f"{name}: open http://127.0.0.1:9545 in the browser with MetaMask and review the transaction.", flush=True)
            try:
                output = cast(
                    "send", *options, "--from", self.deployer, "--async", "--browser", "--browser-disable-open",
                    *destination,
                )
            except subprocess.CalledProcessError as error:
                raise ForkError(f"{name}: the wallet command ended (exit {error.returncode}). Check wallet history before retrying.") from error
            match = re.search(r"^0x[0-9a-fA-F]{64}$", output, re.MULTILINE)
            if not match:
                raise ForkError(f"{name}: wallet hash unavailable. Check wallet history before retrying.")
            candidate = match.group()
        step["browserHash"] = candidate
        self.save()
        observed = None
        for _ in range(8):
            observed = self.rpc.call("eth_getTransactionByHash", candidate)
            if observed:
                break
            time.sleep(1)
        if not observed:
            raise ForkError(f"{name}: {candidate} is not visible yet. Rerun to verify the recorded hash.")
        if any((observed[key] or "").lower() != (expected or "").lower() for key, expected in request.items()):
            if not verify_wallet_relay(self.rpc, observed, request, candidate):
                raise ForkError(f"{name}: {candidate} does not match the planned browser transaction")
            step["browserRelay"] = True
        step["hash"] = candidate
        del step["browserHash"]
        self.save()
        return step

    def send(self, name, to, data, value=0):
        steps = self.journal["steps"]
        if self.browser_wallet:
            if name in steps:
                nonce = int(steps[name]["request"]["nonce"], 16)
            elif name in ("queue", "factory"):
                nonce = self.journal["nonce"] + len(steps)
            else:
                nonce = self.rpc.number("eth_getTransactionCount", self.deployer, "latest")
            options = ["--rpc-url", self.rpc.url, "--chain", str(CHAIN_ID), "--nonce", str(nonce), "--value", str(value)]
            request = {"from": self.deployer, "to": to, "input": data, "value": hex(value), "nonce": hex(nonce)}
            self.send_browser(name, request, options)
        elif name not in steps:
            nonce = self.journal["nonce"] + len(steps)
            if self.rpc.number("eth_getTransactionCount", self.deployer, "pending") != nonce:
                raise ForkError("Deployer nonce changed outside the recorded deployment")
            call = {"from": self.deployer, "data": data, "value": hex(value)}
            if to:
                call["to"] = to
            gas = self.rpc.number("eth_estimateGas", call)
            options = [
                "--rpc-url", self.rpc.url, "--chain", str(CHAIN_ID), "--nonce", str(nonce),
                "--value", str(value), "--gas-limit", str((gas * 120 + 99) // 100), *self.wallet,
            ]
            try:
                raw = cast("mktx", *options, to, data) if to else cast("mktx", *options, "--create", data)
            except subprocess.CalledProcessError as error:
                raise ForkError(f"{name}: Foundry could not sign the transaction (exit {error.returncode})") from error
            steps[name] = {"hash": cast("keccak", raw), "raw": raw}
            self.save()
        step = steps[name]
        tx_hash = step["hash"]
        receipt = self.rpc.call("eth_getTransactionReceipt", tx_hash)
        if not receipt:
            if not self.browser_wallet and not self.rpc.call("eth_getTransactionByHash", tx_hash):
                if "raw" not in step:
                    raise ForkError(f"{name}: previously confirmed transaction is missing: {tx_hash}")
                submitted = self.rpc.call("eth_sendRawTransaction", step["raw"])
                if submitted != tx_hash:
                    raise ForkError(f"{name}: RPC returned an unexpected transaction hash")
            print(f"{name} {tx_hash}", flush=True)
            deadline = time.monotonic() + 90
            while receipt is None and time.monotonic() < deadline:
                time.sleep(2)
                receipt = self.rpc.call("eth_getTransactionReceipt", tx_hash)
        if not receipt or receipt["status"] != "0x1":
            raise ForkError(f"{name}: transaction reverted or still awaiting a receipt: {tx_hash}")
        if "raw" in step:
            del step["raw"]
            self.save()
        self.receipts[name] = receipt_summary(receipt)
        return receipt

    def call(self, name, to, signature, *args, value=0):
        return self.send(name, to, cast("calldata", signature, *map(str, args)), value)

    def prepare_receipt(self, name, factory, request_id):
        tx = self.call(name, factory, "create(uint256)", request_id)
        topic = cast("keccak", "ReceiptCreated(uint256,address,address)")
        events = [
            log["topics"] for log in tx["logs"]
            if log["address"].lower() == factory.lower() and log["topics"][0] == topic
        ]
        if len(events) != 1 or int(events[0][1], 16) != request_id or event_topic_address(events[0][3]) != self.deployer:
            raise ForkError(f"{name}: unexpected ReceiptCreated event")
        return event_topic_address(events[0][2])


def seed_alpha(run, queue, hook, inventory, weth, factory):
    reserve = ALPHA_COUNT * COMMITTED
    run.call("bindInventory", inventory, "bind(address,address)", factory, hook)
    run.call("depositWeth", weth, "deposit()", value=reserve)
    run.call("approveReserve", weth, "approve(address,uint256)", hook, reserve)
    run.call("fundReserve", hook, "fund(uint256)", reserve)
    until = run.journal["expiry"]
    for request_id in range(1, ALPHA_COUNT + 1):
        run.call(f"prepare{request_id}", inventory, "prepare(uint128)", PENDING_NOMINAL, value=ALPHA_PAYOUT)
        slot = run.rpc.read(inventory, "slots(uint256)(address,address,uint128,uint128,uint64,bool,bool)", request_id)
        receipt = checksum(slot[0])
        if not run.rpc.read(factory, "created(address)(bool)", receipt) or int(slot[3]) != ALPHA_PAYOUT:
            raise ForkError(f"Alpha request {request_id} has no verified payout or receipt")
        run.call(f"bid{request_id}", hook, "bid(address,uint256,uint256,uint64)", receipt, CAPACITY, PRICE, until)
        if checksum(run.rpc.read(queue, "ownerOf(uint256)(address)", request_id)) != inventory:
            raise ForkError(f"Alpha request {request_id} is not held by the inventory")
    ids = run.rpc.read(inventory, "availableIds()(uint256[])")
    if [int(value) for value in ids] != list(range(1, ALPHA_COUNT + 1)):
        raise ForkError("Not all alpha bids are available")
    if int(run.rpc.read(inventory, "escrowedPayout()(uint256)")) != ALPHA_COUNT * ALPHA_PAYOUT:
        raise ForkError("Alpha payouts do not match escrow")


def deploy(run, artifacts, build, alpha=False):
    rpc, operator, seller = run.rpc, run.deployer, run.seller
    addresses = {name: address for name, (address, _) in EXTERNAL.items()}
    hashes = {name: "0x" + digest for name, (_, digest) in EXTERNAL.items()}
    weth, manager, proxy = (addresses[key] for key in ("weth", "poolManager", "create2Deployer"))
    factory = cast("compute-address", operator, "--nonce", str(run.journal["nonce"] + 1))
    hook_code = encode_constructor(artifacts["hook"]["bytecode"]["object"], manager, factory, operator, operator)
    init_hash = cast("keccak", hook_code)
    if "create2" not in run.journal:
        hook, salt = mine_hook(rpc, proxy, init_hash)
        run.journal["create2"] = {"hook": hook, "salt": salt}
        run.save()
    hook, salt = (run.journal["create2"][key] for key in ("hook", "salt"))
    if "hook" not in run.journal["steps"] and rpc.code_hash(hook):
        raise ForkError("Mined hook address is already occupied")

    if alpha:
        tx = run.send("inventory", None, encode_constructor(artifacts["inventory"]["bytecode"]["object"], operator))
        inventory = checksum(tx["contractAddress"])
        queue = read_address(rpc, inventory, cast("sig", "queue()"))
        addresses["inventory"] = inventory
        hashes["inventory"] = verify_contract(rpc, "inventory", inventory, artifacts["inventory"], {
            "curator()": operator, "queue()": queue,
        })
    else:
        inventory = None
        tx = run.send("queue", None, artifacts["queue"]["bytecode"]["object"])
        queue = checksum(tx["contractAddress"])
    hashes["queue"] = verify_contract(rpc, "queue", queue, artifacts["queue"], {"controller()": inventory or operator})
    factory_code = encode_constructor(artifacts["factory"]["bytecode"]["object"], queue, weth)
    tx = run.send("factory", None, factory_code)
    if checksum(tx["contractAddress"]) != factory:
        raise ForkError("Factory was deployed at an unexpected address")
    implementation = read_address(rpc, factory, cast("sig", "implementation()"))
    hashes["factory"] = verify_contract(rpc, "factory", factory, artifacts["factory"], {
        "queue()": queue, "weth()": weth, "implementation()": implementation,
    })
    hashes["implementation"] = verify_contract(rpc, "implementation", implementation, artifacts["implementation"], {})

    run.send("hook", proxy, salt + hook_code[2:])
    hashes["hook"] = verify_contract(rpc, "hook", hook, artifacts["hook"], {
        "manager()": manager, "factory()": factory, "weth()": weth, "curator()": operator, "capitalOwner()": operator,
    })
    if inventory:
        seed_alpha(run, queue, hook, inventory, weth, factory)
        scenes = []
    else:
        scenes = seed_demo(run, queue, hook, weth, factory)

    anchor = run.receipts["hook"]
    return {
        "schemaVersion": 1, "environment": "base-sepolia-alpha" if alpha else "base-sepolia",
        "chainId": CHAIN_ID, "rpcUrl": RPC_URL,
        "deploymentId": anchor["hash"], "deploymentBlockNumber": anchor["blockNumber"],
        "deploymentBlockHash": anchor["blockHash"],
        "contracts": {**addresses, "queue": queue, "factory": factory, "hook": hook, "implementation": implementation},
        "codeHashes": hashes,
        "roles": {"seller": seller, "capitalOwner": operator, "curator": operator},
        "receipts": scenes,
        "transactions": run.receipts,
        "create2": {"deployer": proxy, "salt": salt, "initCodeHash": init_hash, "flags": hex(HOOK_FLAGS), "mask": hex(HOOK_MASK)},
        "build": build,
    }


def seed_demo(run, queue, hook, weth, factory):
    rpc, operator, seller = run.rpc, run.deployer, run.seller
    run.call("createPending", queue, "createRequest(uint256,address,uint256)", 1, seller, PENDING_NOMINAL)
    pending = run.prepare_receipt("preparePending", factory, 1)
    run.call("createFinalized", queue, "createRequest(uint256,address,uint256)", 2, operator, FINALIZED_NOMINAL)
    finalized = run.prepare_receipt("prepareFinalized", factory, 2)
    run.call("approveFinalized", queue, "approve(address,uint256)", finalized, 2)
    run.call("wrapFinalized", finalized, "wrap()")
    if seller != operator:
        run.call("transferFinalized", finalized, "transfer(address,uint256)", seller, FINALIZED_NOMINAL)
    run.call("fundFinalized", queue, "finalize(uint256)", 2, value=PAYOUT)
    run.call("depositWeth", weth, "deposit()", value=RESERVE)
    run.call("approveReserve", weth, "approve(address,uint256)", hook, RESERVE)
    run.call("fundReserve", hook, "fund(uint256)", RESERVE)
    expiry = run.journal["expiry"]
    run.call("commitBid", hook, "bid(address,uint256,uint256,uint64)", pending, CAPACITY, PRICE, expiry)

    if [int(value) for value in rpc.read(hook, "bids(address)(uint256,uint256,uint256,uint64)", pending)] != [
        PRICE, CAPACITY, COMMITTED, expiry,
    ] or int(rpc.read(hook, "cash()(uint256)")) != RESERVE or not rpc.read(hook, "poolCreated(address)(bool)", pending):
        raise ForkError("Pending bid funding or pool initialization did not verify")
    if checksum(rpc.read(queue, "ownerOf(uint256)(address)", 1)) != seller or rpc.read(pending, "wrapped()(bool)"):
        raise ForkError("Pending request did not verify")
    if int(rpc.read(finalized, "balanceOf(address)(uint256)", seller)) != FINALIZED_NOMINAL or int(
        rpc.read(finalized, "claim(uint256)(uint256)", 1, actor=seller)
    ) != PAYOUT:
        raise ForkError("Finalized claim and receipt balance did not verify")

    return [
        {"scene": "pending", "requestId": "1", "receipt": pending},
        {"scene": "finalized", "requestId": "2", "receipt": finalized},
    ]


def main():
    parser = argparse.ArgumentParser(description="Deploy or check the Tunas Base Sepolia demo")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true", help="Verify the public RPC and infrastructure without signing")
    mode.add_argument("--broadcast", action="store_true", help="Send transactions to the public Base Sepolia testnet")
    mode.add_argument("--rehearse-port", type=int, help="Send only to an Anvil fork at this loopback port")
    parser.add_argument("--alpha", action="store_true", help="Deploy isolated public alpha inventory and five funded requests")
    parser.add_argument("--rehearsal-output", type=Path, help="Directory for rehearsal output")
    parser.add_argument("--deployer", help="Public address of the deployment wallet")
    parser.add_argument("--seller", help="Public address of the demo wallet")
    parser.add_argument("--keystore", type=Path)
    parser.add_argument("--password-file", type=Path)
    parser.add_argument("--browser-wallet", action="store_true", help="Sign in the browser via Foundry on localhost:9545")
    parser.add_argument("--resume-browser-hash", help="Recover a submitted browser transaction after a lost response")
    parser.add_argument("--retry-browser-step", help="Retry a browser step after confirming nothing was submitted")
    parser.add_argument("--solc", help="Path to the pinned Solidity compiler")
    args = parser.parse_args()
    if args.alpha and args.seller is None:
        args.seller = args.deployer
    prefix = ALPHA_PREFIX if args.alpha else PREFIX
    directory = DEPLOYMENTS_DIR
    rpc = SepoliaRPC(RPC_URL)
    rehearsal = args.rehearse_port is not None
    if rehearsal:
        if not 1 <= args.rehearse_port <= 65535 or not args.rehearsal_output:
            parser.error("rehearsal requires a valid port and --rehearsal-output")
        directory = args.rehearsal_output.resolve()
        if directory == DEPLOYMENTS_DIR or DEPLOYMENTS_DIR in directory.parents:
            parser.error("rehearsal output must be outside deployments/")
        rpc = SepoliaRPC(f"http://127.0.0.1:{args.rehearse_port}")
    if not args.check:
        if not args.deployer or not args.seller:
            parser.error("deployment requires --deployer and --seller")
        if args.browser_wallet and (args.keystore or args.password_file):
            parser.error("choose the browser wallet or the keystore")
        if not args.browser_wallet and not all((args.keystore, args.password_file)):
            parser.error("deployment requires --browser-wallet or both --keystore and --password-file")
        if args.resume_browser_hash and (not args.browser_wallet or not re.fullmatch(r"0x[0-9a-fA-F]{64}", args.resume_browser_hash)):
            parser.error("--resume-browser-hash requires --browser-wallet and a transaction hash")
        if args.retry_browser_step and not args.browser_wallet:
            parser.error("--retry-browser-step requires --browser-wallet")
    try:
        verify_network(rpc, rehearsal)
        if args.check:
            print("Base Sepolia chain, v4 infrastructure and WETH verified.")
            return
        target = directory / prefix
        target.mkdir(parents=True, exist_ok=True)
        with (target / ".deploy.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            manifest_path = target / "manifest.json"
            if manifest_path.exists():
                raise ForkError(f"Deployment manifest already exists: {manifest_path}")
            targets = {**TARGETS, "inventory": ("TunasAlphaStock.sol", "TunasAlphaStock")} if args.alpha else TARGETS
            artifacts = build_contracts(args.solc, targets)
            commit = subprocess.check_output(
                ["git", "rev-parse", "HEAD"], cwd=CONTRACTS_DIR.parent, text=True,
            ).strip()
            build = build_manifest(directory, artifacts, commit, prefix)
            run = DeploymentRun(rpc, target / ".journal.json", args, build)
            manifest = deploy(run, artifacts, build, args.alpha)
            write_atomic(manifest_path, json_bytes(manifest))
        print(f"Manifest {manifest_path}")
    except (ForkError, KeyError, OSError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(str(error))


if __name__ == "__main__":
    main()
