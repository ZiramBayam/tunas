import unittest
from unittest.mock import Mock, patch

from deployment_manifest import verify_active
from local_fork import BLOCK_HASH, CHAIN_ID, EXTERNAL, FORK_BLOCK, ForkError, UPSTREAM_CHAIN_ID


class ActiveDeploymentTest(unittest.TestCase):
    def setUp(self):
        self.rpc = Mock(url="http://127.0.0.1:8545")
        common = {"status": 1, "blockHash": "0x12", "blockNumber": "20"}
        factory = {**common, "hash": "0x13"}
        hook = {**common, "hash": "0x14"}
        contracts = {name: address for name, (address, _) in EXTERNAL.items()}
        contracts.update(factory="0x15", implementation="0x16", hook="0x17")
        hashes = {name: digest for name, (_, digest) in EXTERNAL.items()}
        hashes.update(factory="0x40", implementation="0x41", hook="0x42")
        self.manifest = {
            "rpcUrl": self.rpc.url, "schemaVersion": 1, "environment": "local-fork",
            "chainId": CHAIN_ID, "upstreamChainId": UPSTREAM_CHAIN_ID, "forkBlockNumber": str(FORK_BLOCK),
            "forkBlockHash": BLOCK_HASH, "deploymentId": hook["hash"],
            "deploymentBlockNumber": factory["blockNumber"], "deploymentBlockHash": factory["blockHash"],
            "transactions": {"factory": factory, "hook": hook}, "contracts": contracts,
            "roles": {"capitalOwner": "0x18", "curator": "0x19", "seller": "0x20"}, "codeHashes": hashes,
        }
        self.receipts = {"0x13": {"status": "0x1", "blockNumber": "0x14", "blockHash": "0x12", "contractAddress": "0x15"},
                         "0x14": {"status": "0x1", "blockNumber": "0x14", "blockHash": "0x12",
                                  "to": contracts["create2Deployer"]}}
        self.hashes = {address: hashes[name] for name, address in contracts.items()}
        self.rpc.code_hash.side_effect = self.hashes.get
        self.rpc.call.side_effect = self.read
        self.fork = patch("deployment_manifest.verify_fork")
        self.fork.start()
        self.addCleanup(self.fork.stop)

    def read(self, method, *args):
        if method == "eth_getTransactionReceipt":
            return self.receipts.get(args[0])
        if method == "eth_accounts":
            return ["0x18", "0x19", "0x20"]
        self.fail(f"Unexpected RPC {method}")

    def test_accepts_active_deployment(self):
        verify_active(self.rpc, self.manifest)

    def test_rejects_stale_hook_receipt(self):
        del self.receipts["0x14"]
        with self.assertRaisesRegex(ForkError, "hook deployment"):
            verify_active(self.rpc, self.manifest)

    def test_rejects_changed_hook_code(self):
        self.hashes["0x17"] = "0xff"
        with self.assertRaisesRegex(ForkError, "hook runtime"):
            verify_active(self.rpc, self.manifest)

    def test_rejects_non_local_role(self):
        self.manifest["roles"]["seller"] = "0xff"
        with self.assertRaisesRegex(ForkError, "local accounts"):
            verify_active(self.rpc, self.manifest)

    def test_rejects_role_with_mainnet_code(self):
        self.hashes["0x20"] = "0xcode"
        with self.assertRaisesRegex(ForkError, "empty bytecode"):
            verify_active(self.rpc, self.manifest)
