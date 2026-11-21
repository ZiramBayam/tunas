import unittest
from unittest.mock import Mock, patch
from local_fork import ForkError
from reserve_ops import Reserve


class SimulationRetryTest(unittest.TestCase):
    def test_recovers_archive_read_before_sending_once(self):
        reserve = Reserve.__new__(Reserve)
        reserve.rpc = Mock()
        reserve.rpc.call.side_effect = [ForkError("eth_call: HTTP error 502"), "0x"]
        reserve.transactions = []
        reserve.submitted = []
        receipt = {
            "transactionHash": "0x1", "blockHash": "0x2", "blockNumber": "0x3",
            "gasUsed": "0x4", "effectiveGasPrice": "0x5", "status": "0x1",
        }
        with patch("reserve_ops.cast", return_value="0x"), patch("reserve_ops.send_transaction", return_value=receipt) as send:
            reserve.send("actor", "target", "claim(uint256)", 1)
        self.assertEqual(reserve.transactions[0]["hash"], "0x1")
        send.assert_called_once()

    def test_revert_is_not_retried(self):
        reserve = Reserve.__new__(Reserve)
        reserve.rpc = Mock()
        reserve.rpc.call.side_effect = ForkError("eth_call: execution reverted")
        with patch("reserve_ops.cast", return_value="0x"), patch("reserve_ops.send_transaction") as send:
            with self.assertRaisesRegex(ForkError, "execution reverted"):
                reserve.send("actor", "target", "claim(uint256)", 1)
        send.assert_not_called()
        self.assertEqual(reserve.rpc.call.call_count, 1)
