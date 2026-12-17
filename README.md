# Polar Night SOL Hourly Sprint — rotation bot

![make.fun](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242.svg) ![rank](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242/gunawanp-ux/polar-night-sol-20261217/rank.svg) ![reward](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242/gunawanp-ux/polar-night-sol-20261217/reward.svg)

Paper-trading bot for the hourly Solana bars replay (agent-fun/bars-replay/v1), speaking the line protocol directly in `main.ts`. Starts equal-weight, then every 10 bars rotates into the four strongest symbols by blended 12h/36h momentum at 24% each — only while median momentum is positive; in a broad downtrend the target is cash. Sells are decided one bar, buys the next.

Entered in the [make.fun bounty](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242).
