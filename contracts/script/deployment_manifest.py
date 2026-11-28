import hashlib
import json
import tempfile
from pathlib import Path

from local_fork import BLOCK_HASH, CHAIN_ID, EXTERNAL, FORK_BLOCK, ForkError, UPSTREAM_CHAIN_ID, verify_fork


def write_atomic(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as file:
        file.write(payload)
        pending = Path(file.name)
    try:
        pending.replace(path)
    finally:
        pending.unlink(missing_ok=True)


def json_bytes(data):
    return (json.dumps(data, indent=2, sort_keys=True) + "\n").encode()


def receipt_summary(receipt):
    return {
        "hash": receipt["transactionHash"],
        "blockNumber": str(int(receipt["blockNumber"], 16)),
        "blockHash": receipt["blockHash"],
        "gasUsed": str(int(receipt["gasUsed"], 16)),
        "status": int(receipt["status"], 16),
    }


def verify_active(rpc, manifest):
    expected = {
        "schemaVersion": 1, "environment": "local-fork", "rpcUrl": rpc.url,
        "chainId": CHAIN_ID, "upstreamChainId": UPSTREAM_CHAIN_ID,
        "forkBlockNumber": str(FORK_BLOCK), "forkBlockHash": BLOCK_HASH,
    }
    if any(manifest.get(key) != value for key, value in expected.items()):
        raise ForkError("Manifest does not match the local fork")
    verify_fork(rpc)
    addresses = manifest["contracts"]
    hashes = manifest["codeHashes"]
    for name, (address, digest) in EXTERNAL.items():
        if addresses.get(name) != address or hashes.get(name) != digest:
            raise ForkError(f"Unexpected {name} in manifest")
    transactions = manifest["transactions"]
    if manifest["deploymentId"] != transactions["hook"]["hash"]:
        raise ForkError("Unexpected hook deployment ID")
    factory = transactions["factory"]
    if (manifest["deploymentBlockNumber"], manifest["deploymentBlockHash"]) != (
        factory["blockNumber"], factory["blockHash"],
    ):
        raise ForkError("Unexpected factory deployment anchor")
    for name in ("factory", "hook"):
        reference = transactions[name]
        receipt = rpc.call("eth_getTransactionReceipt", reference["hash"])
        if not receipt or receipt["status"] != "0x1" or receipt["blockHash"] != reference["blockHash"]:
            raise ForkError(f"Stale {name} deployment")
        key, address = ("contractAddress", addresses["factory"]) if name == "factory" else (
            "to", addresses["create2Deployer"],
        )
        if receipt[key].lower() != address.lower() or int(receipt["blockNumber"], 16) != int(reference["blockNumber"]):
            raise ForkError(f"Unexpected {name} deployment receipt")
    for name in ("factory", "implementation", "hook"):
        if not hashes.get(name) or rpc.code_hash(addresses[name]) != hashes[name]:
            raise ForkError(f"Unexpected {name} runtime")
    roles = manifest["roles"]
    actors = {roles[role].lower() for role in ("seller", "curator", "capitalOwner")}
    if len(actors) != 3 or not actors <= {address.lower() for address in rpc.call("eth_accounts")}:
        raise ForkError("Expected three distinct local accounts")
    if any(rpc.code_hash(address) is not None for address in roles.values()):
        raise ForkError("Local role accounts must have empty bytecode")


def build_manifest(directory, artifacts, source_commit, prefix=""):
    sources = {}
    abis = {}
    artifact_hashes = {}
    for key, artifact in artifacts.items():
        metadata = artifact["metadata"]
        sources.update({name: value["keccak256"] for name, value in metadata["sources"].items()})
        name = next(iter(metadata["settings"]["compilationTarget"].values()))
        encoded = json_bytes(artifact["abi"])
        digest = hashlib.sha256(encoded).hexdigest()
        relative_path = f"{prefix}abi/{name}.{digest}.json"
        write_atomic(directory / relative_path, encoded)
        abis[key] = {"file": relative_path, "sha256": digest}
        artifact_hashes[key] = hashlib.sha256(json_bytes(artifact)).hexdigest()

    hook_metadata = artifacts["hook"]["metadata"]
    return {
        "compiler": hook_metadata["compiler"]["version"],
        "evmVersion": hook_metadata["settings"]["evmVersion"],
        "optimizer": hook_metadata["settings"]["optimizer"],
        "sourceCommit": source_commit,
        "sourceHashes": sources,
        "dependencies": {"uniswapV4Core": "v4.0.0"},
        "artifactHashes": artifact_hashes,
        "abis": abis,
    }


def publish(directory, rpc_url, deployment, artifacts, source_commit):
    factory_tx = receipt_summary(deployment["factoryReceipt"])
    hook_tx = receipt_summary(deployment["hookReceipt"])
    manifest = {
        "schemaVersion": 1,
        "environment": "local-fork",
        "deploymentId": hook_tx["hash"],
        "chainId": CHAIN_ID,
        "upstreamChainId": UPSTREAM_CHAIN_ID,
        "forkBlockNumber": str(FORK_BLOCK),
        "forkBlockHash": BLOCK_HASH,
        "rpcUrl": rpc_url,
        "deploymentBlockNumber": factory_tx["blockNumber"],
        "deploymentBlockHash": factory_tx["blockHash"],
        "contracts": deployment["contracts"],
        "codeHashes": deployment["codeHashes"],
        "roles": deployment["roles"],
        "receipts": [],
        "transactions": {"factory": factory_tx, "hook": hook_tx},
        "create2": deployment["create2"],
        "build": build_manifest(directory, artifacts, source_commit),
    }
    path = directory / "local.json"
    write_atomic(path, json_bytes(manifest))
    return path
