# Tunas — Curated Markets for Pending Capital

Tunas pools WETH from passive LPs and lets a curator buy slices of pending Lido withdrawal claims through Uniswap v4. The curator commits cash across selected requests under an epoch policy. Sellers receive WETH through Universal Router and keep their unsold claim. LPs redeem after the last commitment and position clear.

The first user is someone who already holds an unstETH NFT and wants immediate liquidity for part of the claim. The first LP signs up for a finite trading window with explicit per-request exposure, aggregate exposure, minimum cash and purchase-price limits. External protocol finalization can extend the time until redemption. [Observed queue and comparables](RESEARCH.md)
