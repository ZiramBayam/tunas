import json
import unittest
from unittest.mock import Mock, patch

from archive_bridge import forward, validate_request


class ArchiveBridgeTest(unittest.TestCase):
    def test_pending_transaction_null_is_a_valid_response(self):
        completed = Mock(returncode=0, stdout=b'{"jsonrpc":"2.0","id":1,"result":null}')
        with patch("archive_bridge.subprocess.run", return_value=completed):
            result = forward({"id": 1, "method": "eth_getTransactionReceipt", "params": ["0x1"]}, ["https://example.com"], False)
        self.assertIsNone(result["result"])

    def test_falls_back_after_rpc_error(self):
        replies = [
            Mock(returncode=0, stdout=b'{"error":{"code":-32005,"message":"rate limit"}}'),
            Mock(returncode=0, stdout=b'{"id":1,"result":"0x1"}'),
        ]
        with patch("archive_bridge.subprocess.run", side_effect=replies):
            result = forward({"id": 1, "method": "eth_chainId", "params": []}, ["https://one.example", "https://two.example"], False)
        self.assertEqual(result["result"], "0x1")

    def test_rejects_broadcast(self):
        with self.assertRaises(ValueError):
            validate_request({"id": 1, "method": "eth_sendRawTransaction", "params": ["0x1"]})

    def test_rejects_mixed_batch_with_write(self):
        with self.assertRaises(ValueError):
            validate_request([{"id": 1, "method": "eth_chainId"},
                              {"id": 2, "method": "anvil_setBalance"}])
