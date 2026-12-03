"""Deploy a fresh Tunas epoch vault using Base Sepolia test ETH."""
import argparse
import json
from pathlib import Path

from deploy_base_sepolia import RPC_URL, EXTERNAL, SepoliaRPC, verify_network
from deploy_local import build_contracts, cast, encode_constructor, mine_hook, verify_runtime
from deployment_manifest import receipt_summary
from epoch_demo import ARTIFACTS


def deploy(rpc, wallet):
    verify_network(rpc, rehearsal=rpc.url.startswith("http://127.0.0.1:"))
    curator = cast("wallet", "address", *wallet)
    if rpc.number("eth_getBalance", curator, "latest") == 0:
        raise RuntimeError("The Base Sepolia signer needs test ETH")
    artifacts = build_contracts(None, ARTIFACTS)
    addresses = {key: value[0] for key, value in EXTERNAL.items()}
    transactions = {}

    for name, args in (
        ("queue", lambda: ()),
        ("factory", lambda: (addresses["queue"], addresses["weth"])),
        ("hook", lambda: (addresses["poolManager"], addresses["factory"], curator)),
    ):
        bytecode = artifacts[name]["bytecode"]["object"]
        init = encode_constructor(bytecode, *args())
        if name == "hook":
            proxy = addresses["create2Deployer"]
            address, salt = mine_hook(rpc, proxy, cast("keccak", init))
            destination = [proxy, salt + init[2:]]
        else:
            destination = ["--create", init]
        tx = json.loads(cast("send", "--rpc-url", rpc.url, "--chain", "84532", "--json", *wallet, *destination))
        receipt = rpc.call("eth_getTransactionReceipt", tx["transactionHash"])
        assert receipt["status"] == "0x1"
        address = address if name == "hook" else receipt["contractAddress"]
        verify_runtime(name, rpc.call("eth_getCode", address, "latest"), artifacts[name]["deployedBytecode"])
        addresses[name] = address
        transactions[name] = receipt_summary(receipt)
        print(f"{name} {address} {receipt['transactionHash']}", flush=True)
    return {"chainId": 84532, "curator": curator, "contracts": addresses, "transactions": transactions}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--keystore", type=Path, required=True)
    parser.add_argument("--password-file", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--rehearse-port", type=int)
    args = parser.parse_args()
    url = f"http://127.0.0.1:{args.rehearse_port}" if args.rehearse_port else RPC_URL
    wallet = ["--keystore", str(args.keystore), "--password-file", str(args.password_file)]
    with args.output.open("x") as out:
        try:
            json.dump(deploy(SepoliaRPC(url), wallet), out, indent=2)
            out.write("\n")
        except Exception:
            args.output.unlink()
            raise
