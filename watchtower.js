'use strict';
/**
 * Solana Watchtower — post-deployment monitoring core (observability + anomaly).
 * Reads LIVE Solana RPC. Two signals:
 *   1) network health  — is the chain itself congested/degraded right now?
 *   2) program health   — is a specific deployed program behaving abnormally?
 * Emits an actionable safe/degraded verdict with reasons (the input a dispatcher
 * would act on). No paid Geyser needed for this tier — RPC only.
 */
const { Connection, PublicKey } = require('@solana/web3.js');

const RPC = process.env.SOLANA_RPC || 'https://api.mainnet-beta.solana.com';
const conn = new Connection(RPC, 'confirmed');

// ── Network health ──────────────────────────────────────────────────────────
async function networkHealth() {
  const [perf, prio, epoch] = await Promise.all([
    conn.getRecentPerformanceSamples(3),
    conn.getRecentPrioritizationFees().catch(() => []),
    conn.getEpochInfo(),
  ]);
  const s = perf[0] || {};
  const tps = s.numTransactions ? s.numTransactions / s.samplePeriodSecs : 0;
  const nonVoteTps = s.numNonVoteTransactions ? s.numNonVoteTransactions / s.samplePeriodSecs : 0;
  const slotsPerSec = s.numSlots ? s.numSlots / s.samplePeriodSecs : 0; // healthy ≈ 2.5
  const fees = prio.map(p => p.prioritizationFee).filter(x => x != null);
  const medFee = fees.length ? fees.sort((a,b)=>a-b)[Math.floor(fees.length/2)] : 0;
  // slot rate well under ~2.0/s = the chain is falling behind (congestion/stall)
  const degraded = slotsPerSec > 0 && slotsPerSec < 2.0;
  return {
    tps: Math.round(tps), nonVoteTps: Math.round(nonVoteTps),
    slotsPerSec: +slotsPerSec.toFixed(2), medianPriorityFee: medFee,
    epoch: epoch.epoch,
    reason: degraded ? 'chain_slow_slots' : (medFee > 50000 ? 'high_fee_pressure' : 'ok'),
    degraded: degraded || medFee > 50000,
  };
}

// ── Program health (post-deployment monitoring) ─────────────────────────────
async function programHealth(programId, n = 80) {
  const pk = new PublicKey(programId);
  const sigs = await conn.getSignaturesForAddress(pk, { limit: n });
  if (!sigs.length) return { programId, samples: 0, reason: 'no_recent_activity' };
  const failed = sigs.filter(s => s.err != null).length;
  const errRatio = failed / sigs.length;
  // time window covered by these N txns → tx rate
  const times = sigs.map(s => s.blockTime).filter(Boolean);
  const spanSec = times.length > 1 ? (Math.max(...times) - Math.min(...times)) : 0;
  const txPerMin = spanSec > 0 ? (sigs.length / spanSec) * 60 : null;
  // caller cohort (Sybil-ish concentration): distinct fee-payers among a sample.
  // Fetch a few parsed txns individually (public RPC rejects large batch calls).
  const sample = sigs.slice(0, 12);
  const payers = [];
  for (const s of sample) {
    try {
      const t = await conn.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0 });
      const keys = t && (t.transaction.message.accountKeys || []);
      const feePayer = keys.find(k => k.signer) || keys[0];
      const p = feePayer && (feePayer.pubkey ? feePayer.pubkey.toString() : feePayer.toString());
      if (p) payers.push(p);
    } catch { /* skip */ }
  }
  const uniquePayers = new Set(payers).size;
  const concentration = payers.length ? 1 - uniquePayers / payers.length : null; // →1 = one actor dominates

  // Adaptive baseline: a program's own "normal" error ratio (a DEX aggregator's
  // 41% revert is normal; a lending program's 41% is an incident). Pass the
  // program's baseline via env BASELINE_ERR (0..1); we flag DEVIATION, not an
  // absolute number. Falls back to a conservative absolute floor only if no baseline.
  const baseErr = process.env.BASELINE_ERR != null ? parseFloat(process.env.BASELINE_ERR) : null;
  const flags = [];
  if (baseErr != null) {
    if (errRatio > baseErr + 0.20) flags.push(`error_deviation:+${((errRatio-baseErr)*100).toFixed(0)}pp_over_baseline`);
  } else if (errRatio > 0.70) {
    flags.push(`error_absolute:${(errRatio*100).toFixed(0)}%_no_baseline`); // no baseline → only extreme flags
  }
  if (concentration != null && concentration > 0.75 && uniquePayers <= 3)
    flags.push(`caller_concentration:${(concentration*100).toFixed(0)}%`);
  return {
    programId, samples: sigs.length,
    errorRatio: +errRatio.toFixed(3), baselineErr: baseErr, txPerMin: txPerMin ? Math.round(txPerMin) : null,
    uniquePayersInSample: uniquePayers, callerConcentration: concentration == null ? null : +concentration.toFixed(2),
    anomalies: flags, anomalous: flags.length > 0,
    reason: flags.length ? flags.join(',') : 'ok',
    note: baseErr == null ? 'calibrate BASELINE_ERR per program for real deviation detection' : undefined,
  };
}

// ── Combined actionable verdict ─────────────────────────────────────────────
async function assess(programId) {
  const net = await networkHealth();
  const prog = programId ? await programHealth(programId) : null;
  const safe = !net.degraded && !(prog && prog.anomalous);
  return { ts: Math.floor(Date.now()/1000), safe,
    reason: safe ? 'ok' : [net.degraded && net.reason, prog && prog.anomalous && prog.reason].filter(Boolean).join(' | '),
    network: net, program: prog };
}

if (require.main === module) {
  const target = process.argv[2] || 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'; // Jupiter v6
  assess(target).then(r => console.log(JSON.stringify(r, null, 2)))
    .catch(e => { console.error('watchtower error:', e.message); process.exit(1); });
}
module.exports = { networkHealth, programHealth, assess };
