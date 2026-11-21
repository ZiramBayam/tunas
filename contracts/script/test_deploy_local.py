import unittest
from unittest.mock import Mock, patch

from deploy_local import ForkError, encode_constructor, mine_hook, send_transaction, verify_runtime


class DeploymentBytecodeTest(unittest.TestCase):
    def test_explicit_local_mining_uses_the_submitted_hash(self):
        rpc = Mock()
        receipt = {"status": "0x1"}
        submitted = []
        rpc.call.side_effect = ["0x1", None, receipt]
        self.assertEqual(send_transaction(rpc, {"from": "0xa"}, submitted=submitted, mine=True), receipt)
        self.assertEqual(submitted, ["0x1"])
        self.assertEqual([call.args[0] for call in rpc.call.call_args_list], [
            "eth_sendTransaction", "evm_mine", "eth_getTransactionReceipt",
        ])

    def test_appends_abi_encoded_addresses(self):
        init_code = encode_constructor("0xab", "0x" + "12" * 20, "0x" + "34" * 20)
        self.assertEqual(init_code, "0xab" + "0" * 24 + "12" * 20 + "0" * 24 + "34" * 20)

    def test_accounts_for_compiler_immutable_slots(self):
        runtime = {"object": "0xa10000d4", "immutableReferences": {"4": [{"start": 1, "length": 2}]}}
        verify_runtime("hook", "0xa1b2c3d4", runtime)

    def test_rejects_runtime_changes_outside_immutable_slots(self):
        runtime = {"object": "0xa10000d4", "immutableReferences": {"4": [{"start": 1, "length": 2}]}}
        with self.assertRaisesRegex(ForkError, "hook runtime"):
            verify_runtime("hook", "0xa1b2c3ff", runtime)

    def test_rejects_truncated_runtime(self):
        runtime = {"object": "0xa10000d4", "immutableReferences": {"4": [{"start": 1, "length": 2}]}}
        with self.assertRaisesRegex(ForkError, "hook runtime"):
            verify_runtime("hook", "0xa1", runtime)

    def test_reads_the_miner_stdout_pair(self):
        address = "0x" + "1" * 36 + "2a88"
        salt = "0x" + "2" * 64
        rpc = Mock()
        rpc.call.return_value = "0x" + "0" * 24 + address[2:]
        with patch("deploy_local.cast", side_effect=[f"{address}\t{salt}", address]):
            self.assertEqual(mine_hook(rpc, "0x" + "3" * 40, "0x" + "4" * 64), (address, salt))

    def test_retries_receipt_read_without_resending_transaction(self):
        rpc = Mock()
        receipt = {"status": "0x1"}
        rpc.call.side_effect = ["0x1", ForkError("HTTP 502"), receipt]
        with patch("deploy_local.time.sleep"):
            self.assertEqual(send_transaction(rpc, {"from": "0xa"}), receipt)
        self.assertEqual([call.args[0] for call in rpc.call.call_args_list], [
            "eth_sendTransaction", "eth_getTransactionReceipt", "eth_getTransactionReceipt",
        ])
