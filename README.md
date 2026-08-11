# Solana Watchtower

**Post-deployment monitoring for Solana programs that doesn't just watch — it's built to act.**

Real-time observability + predictive anomaly detection for deployed Solana programs, with an opt-in auto-pause dispatcher on the roadmap. Free, open-source (Apache-2.0), self-hostable. Fills the gap below [STRIDE](https://solana.com/news/solana-ecosystem-security)'s $10M-TVL line for the long tail of agents, keepers, and new programs.

> Status: **M1 observability + anomaly core — working against live Solana mainnet today** (see output below). The auto-pause dispatcher is the roadmap item (M3). This repo is the open-source deliverable of a Solana Foundation developer-tooling grant application.

## What it does

Two signals, combined into one actionable verdict (`safe` / `degraded` + reasons):

1. **Network health** — TPS, non-vote TPS, slot rate (chain falling behind = congestion), median prioritization fee.
2. **Program health** — per-program error ratio, tx rate, and **caller-cohort concentration** (a Sybil/abuse signal), scored against a per-program **adaptive baseline** so a DEX aggregator's normal 40% revert isn't a false alarm while a lending program's 40% is.

Why this vs. a dashboard: it's **predictive and (roadmap) auto-responsive**. The same predict→act approach already runs in production on 6 EVM L2s + Casper via [Phoenix Zero](https://phoenix-zero.vercel.app) and a public [circuit-breaker](https://github.com/kant19801201behax5/phoenix-tenderly-circuit-breaker) — it caught the May 31 2026 MEV war ~3 minutes before on-chain impact. This ports that loop to Solana.

## Live example (real Solana mainnet output)

```
$ node watchtower.js JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4   # Jupiter v6
{
  "ts": 1786413719,
  "safe": true,
  "reason": "ok",
  "network": { "tps": 3192, "nonVoteTps": 1536, "slotsPerSec": 2.4, "epoch": 1015, "degraded": false },
  "program": {
    "programId": "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4",
    "samples": 80, "errorRatio": 0.2, "txPerMin": 1200,
    "uniquePayersInSample": 11, "callerConcentration": 0,
    "anomalies": [], "anomalous": false
  }
}
```

## Run

```bash
npm install
node watchtower.js <PROGRAM_ID>        # defaults to Jupiter v6
# per-program adaptive baseline:
BASELINE_ERR=0.40 node watchtower.js <PROGRAM_ID>
# custom RPC (recommended for production — public RPC rate-limits):
SOLANA_RPC=https://your-rpc node watchtower.js <PROGRAM_ID>
```

`assess(programId)`, `networkHealth()`, and `programHealth(programId)` are also exported for use as a library.

## Roadmap (grant milestones)

- **M1 — Observability core** ✅ working on mainnet (this repo).
- **M2 — Anomaly + alerting** — adaptive baseline (present) + webhook/Telegram alerts + a validation post-mortem on a real Solana incident window.
- **M3 — Dispatcher (auto-pause)** — opt-in: on anomaly, call a program's own guardian/pause authority (owner-controlled, revocable — the dispatcher never holds unilateral control). End-to-end devnet demo.

## Notes

- Public RPC (`api.mainnet-beta.solana.com`) rate-limits `getParsedTransaction`; for production use a dedicated RPC (Helius/Triton) or Geyser/Yellowstone.
- Detection is interpretable threshold logic over observed signals — not a black-box model.

## License

Apache-2.0.
