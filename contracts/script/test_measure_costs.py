import unittest

from measure_costs import summarize


class CostTest(unittest.TestCase):
    def test_counts_unfilled_costs_and_uses_integer_wei(self):
        txs = [{"gasUsed": "3", "effectiveGasPrice": "7"},
               {"gasUsed": "5", "effectiveGasPrice": "11"}]
        summary = summarize(txs, 2)
        self.assertEqual(summary["costWei"], "76")
        self.assertEqual(summary["costPerFillWei"], "38")
        self.assertEqual(summary["gasUsed"], "8")

    def test_zero_fills_retains_total_spend(self):
        summary = summarize([{"gasUsed": "3", "effectiveGasPrice": "7"}], 0)
        self.assertEqual(summary["costWei"], "21")
        self.assertIsNone(summary["costPerFillWei"])
