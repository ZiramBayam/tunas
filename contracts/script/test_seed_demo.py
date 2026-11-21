import unittest
from unittest.mock import Mock

from seed_demo import WEI, historical_scene, rollback_seed, seed


class SeedTest(unittest.TestCase):
    def test_existing_scenes_do_not_send_transactions(self):
        reserve = Mock(manifest={"receipts": [{"scene": "pending", "requestId": "123"}]})
        with self.assertRaisesRegex(RuntimeError, "already seeded"):
            seed(reserve, 141701)
        reserve.send.assert_not_called()
        reserve.rpc.call.assert_not_called()

    def test_does_not_revert_unrelated_transactions(self):
        reserve = Mock(transactions=[{"hash": "0xa"}], submitted=[])
        reserve.rpc.call.side_effect = ["0x2", {"transactions": ["0xa", "0xb"]}]

        with self.assertRaisesRegex(RuntimeError, "unrelated transactions"):
            rollback_seed(reserve, "0x1", 1)

        self.assertNotIn("evm_revert", [call.args[0] for call in reserve.rpc.call.call_args_list])

    def test_accepts_null_anvil_impersonation_response(self):
        reserve = Mock(seller="seller", capital="capital", curator="curator")
        reserve.prepare.return_value = {"receipt": "receipt"}
        reserve.rpc.call.side_effect = [None, hex(WEI), None]
        reserve.send.return_value = {"transactionHash": "0xa"}
        reserve.read.side_effect = ["10", "9", "1"]
        reserve.request_status.return_value = (10, "receipt", True, False)

        self.assertEqual(historical_scene(reserve, 141701, "holder", 10)["claimableWei"], "10")
        self.assertEqual(reserve.rpc.call.call_args.args, ("anvil_stopImpersonatingAccount", "holder"))

    def test_rollback_drops_only_its_own_pending_transactions(self):
        reserve = Mock(transactions=[], submitted=["0xours"])
        reserve.rpc.call.side_effect = [
            "0x1", {"pending": {"actor": {"1": {"hash": "0xours"}, "2": {"hash": "0xother"}}}, "queued": {}},
            "0xours", True,
        ]
        rollback_seed(reserve, "snapshot", 1)
        calls = [call.args for call in reserve.rpc.call.call_args_list]
        self.assertIn(("anvil_dropTransaction", "0xours"), calls)
        self.assertNotIn(("anvil_dropTransaction", "0xother"), calls)
        self.assertEqual(calls[-1], ("evm_revert", "snapshot"))

    def test_rollback_recognizes_its_mined_transaction_after_receipt_timeout(self):
        reserve = Mock(transactions=[], submitted=["0xours"])
        reserve.rpc.call.side_effect = [
            "0x2", {"transactions": ["0xours"]}, {"pending": {}, "queued": {}}, True,
        ]
        rollback_seed(reserve, "snapshot", 1)
        self.assertEqual(reserve.rpc.call.call_args.args, ("evm_revert", "snapshot"))
