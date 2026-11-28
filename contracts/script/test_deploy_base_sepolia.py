import unittest
from unittest.mock import Mock, patch

from deploy_base_sepolia import DeploymentRun, ForkError

ACTOR = "0x" + "1" * 40
HASH = "0x" + "2" * 64
REQUEST = {"from": ACTOR, "to": None, "input": "0x6000", "nonce": "0x3", "value": "0x0"}


class BrowserSigningTest(unittest.TestCase):
    def setUp(self):
        self.run = DeploymentRun.__new__(DeploymentRun)
        self.run.deployer = ACTOR
        self.run.rpc = Mock(url="http://127.0.0.1:18548")
        self.run.rpc.number.return_value = 3
        self.run.rpc.call.return_value = REQUEST
        self.run.journal = {"steps": {}}
        self.run.resume_browser_hash = None
        self.run.save = Mock()

    def test_journals_browser_hash_and_verifies_contract_creation(self):
        with patch("deploy_base_sepolia.cast", return_value=HASH) as cast:
            step = self.run.send_browser("queue", REQUEST, ["--nonce", "3"])
        self.assertEqual(step["hash"], HASH)
        cast.assert_called_once_with(
            "send", "--nonce", "3", "--from", ACTOR, "--async", "--browser", "--browser-disable-open",
            "--create", "0x6000",
        )

    def test_resume_rejects_other_transactions_and_never_represents_them_as_deployment(self):
        self.run.journal["steps"]["queue"] = {"request": REQUEST, "browserHash": HASH}
        self.run.rpc.call.return_value = dict(REQUEST, input="0x6001")
        with patch("deploy_base_sepolia.cast") as cast:
            with self.assertRaisesRegex(ForkError, "does not match"):
                self.run.send_browser("queue", REQUEST, [])
            cast.assert_not_called()
        self.assertNotIn("hash", self.run.journal["steps"]["queue"])

    def test_pending_nonce_blocks_second_prompt_after_unknown_submission(self):
        self.run.journal["steps"]["queue"] = {"request": REQUEST}
        self.run.rpc.number.return_value = 4
        with patch("deploy_base_sepolia.cast") as cast:
            with self.assertRaisesRegex(ForkError, "--resume-browser-hash"):
                self.run.send_browser("queue", REQUEST, [])
            cast.assert_not_called()


class SponsoredCallTest(unittest.TestCase):
    def test_matches_the_exact_descendant_call_from_the_wallet(self):
        from deploy_base_sepolia import matching_calls

        planned = dict(REQUEST, to="0x" + "3" * 40, value="0x1234")
        call = dict(planned, type="CALL")
        self.assertEqual(matching_calls({"calls": [{"calls": [call]}]}, planned), 1)
        self.assertEqual(matching_calls({"calls": [{"error": "reverted", "calls": [call]}]}, planned), 0)
        self.assertEqual(matching_calls({"calls": [dict(call, value="0x0")]}, planned), 0)
        self.assertEqual(matching_calls({"calls": [dict(call, input="0x6001")]}, planned), 0)

    def test_identical_calls_in_one_trace_are_counted_as_ambiguous(self):
        from deploy_base_sepolia import matching_calls

        planned = dict(REQUEST, to="0x" + "3" * 40)
        call = dict(planned, type="CALL")
        self.assertEqual(matching_calls({"calls": [call, call]}, planned), 2)
