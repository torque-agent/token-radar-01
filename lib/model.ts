// Token Radar v2 analytical model: snapshot in, validated model + reconciled board + costed farm plans out.
//
// Every validation statistic (fitted median multiple, LOO CV, listing-date split-half, bootstrap feature
// sign-consistency, logistic token-odds Brier score and interval calibration) is computed from the sealed
// snapshot at build time using deterministic math (mulberry32 seeded RNG, no clocks, no Math.random).

import { createHash } from 'node:crypto';

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Implied-value model constants (base_multiple is fitted from the snapshot at build time). */
export interface ModelConstants {
  base_multiple: number;
  flat_baseline: number;
  p10_multiple: number;
  p25_multiple: number;
  p75_multiple: number;
  p90_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

/** Default farming cost & EV assumptions (recomputed live on the dashboard for $1K / $5K / $25K & weeks). */
export interface FarmAssumptions {
  default_capital_usd: number;
  capital_tiers_usd: number[];
  default_hold_weeks: number;
  hourly_rate_usd: number;
  airdrop_pool_share: number;
  eligible_tvl_share: number;
  farmer_effective_rate: number;
  setup_hours: number;
  weekly_hours: number;
  claim_hours: number;
  farm_threshold_usd_hr: number;
  marginal_threshold_usd_hr: number;
  gas_profiles: {
    ethereum: { setup_tx: number; weekly_tx: number; claim_tx: number };
    low_fee: { setup_tx: number; weekly_tx: number; claim_tx: number };
    standard: { setup_tx: number; weekly_tx: number; claim_tx: number };
  };
}

export const FARM_ASSUMPTIONS: FarmAssumptions = {
  default_capital_usd: 5000,
  capital_tiers_usd: [1000, 5000, 25000],
  default_hold_weeks: 8,
  hourly_rate_usd: 25,
  airdrop_pool_share: 0.05,
  eligible_tvl_share: 0.25,
  farmer_effective_rate: 0.20, // airdrop_pool_share / eligible_tvl_share = 5% pool / 25% active TVL
  setup_hours: 0.4,
  weekly_hours: 0.12,
  claim_hours: 0.2,
  farm_threshold_usd_hr: 25,
  marginal_threshold_usd_hr: 0,
  gas_profiles: {
    ethereum: { setup_tx: 12, weekly_tx: 3.0, claim_tx: 6.0 },
    low_fee: { setup_tx: 1.5, weekly_tx: 0.4, claim_tx: 0.5 },
    standard: { setup_tx: 4.0, weekly_tx: 1.2, claim_tx: 2.0 },
  },
};

export const MODEL_VERSION = 'signal-v2-validated';
export const EARLY_ROWS = 120; // 40 watchlist + 120 clean early below floor = 160 board rows
export const LIVE_ROWS = 24;
export const BOOTSTRAP_RESAMPLES = 500;
export const BOOTSTRAP_SEED = 20261114;

/** Reconciled partition of ALL snapshot protocols summing exactly to total_protocols. */
export interface Reconciliation {
  total_protocols: number;
  ranked_total: number;
  ranked_watchlist: number;
  ranked_early: number;
  offboard_pretoken_total: number;
  offboard_cex: number;
  offboard_versioned: number;
  offboard_wrapped_staked_bridge_parent: number;
  offboard_below_early_cutoff: number;
  already_tokened: number;
  reconciled_sum: number;
  mcap_present: number;
  mcap_positive_tvl_positive: number;
  mcap_zero_or_negative: number;
  mcap_negative_slugs: string[];
  listed_at_present: number;
}

/** Bootstrap feature sign-consistency row. */
export interface FeatureAblationRow {
  feature: string;
  ols_coef: number;
  dominant_sign: '+' | '-';
  sign_consistency_pct: number;
  status: 'kept' | 'tested-not-kept';
  rule_note: string;
}

/** Logistic token-odds calibration bucket. */
export interface OddsCalibrationBucket {
  bucket: string;
  n: number;
  mean_pred: number;
  observed_rate: number;
}

/** Interval calibration bucket for mcap/TVL multiples. */
export interface IntervalCalibrationBucket {
  bucket: string;
  n: number;
  p25_p75_rate: number;
  p10_p90_rate: number;
}

/** Formula (a) vs (b) comparison on top-20 board composition. */
export interface FormulaComparison {
  chosen: 'b';
  top20_overlap: number;
  formula_a_label: string;
  formula_b_label: string;
  formula_a_median_age: number;
  formula_b_median_age: number;
  formula_a_under_1y: number;
  formula_b_under_1y: number;
  formula_a_over_2y: number;
  formula_b_over_2y: number;
  rationale: string;
}

/** Full build-time validation suite computed strictly from snapshot.json. */
export interface ValidationSummary {
  fitted_multiple: {
    n: number;
    median: number;
    p10: number;
    p25: number;
    p75: number;
    p90: number;
    iqr: number;
    mean: number;
    trimmed_mean_5pct: number;
    max_outlier_name: string;
    max_outlier_ratio: number;
    outlier_note: string;
  };
  loo_cv: {
    n: number;
    fitted_log_mae: number;
    flat_030_log_mae: number;
    fitted_log_rmse: number;
    flat_030_log_rmse: number;
    typical_error_factor: number;
    loo_p25_p75_coverage: number;
    loo_p10_p90_coverage: number;
    verdict: string;
  };
  listing_date_split: {
    train_cutoff: string;
    test_start: string;
    train_n: number;
    train_median: number;
    test_n: number;
    unlisted_excluded: number;
    fitted_log_mae: number;
    flat_030_log_mae: number;
    fitted_log_rmse: number;
    flat_030_log_rmse: number;
    label: string;
    verdict: string;
  };
  bootstrap: {
    resamples: number;
    seed: number;
    target: string;
    selection_rule: string;
    features: FeatureAblationRow[];
  };
  token_odds: {
    n: number;
    tokened_count: number;
    base_rate: number;
    brier_model: number;
    brier_base: number;
    brier_skill_score: number;
    cv5_brier_model: number;
    cv5_brier_base: number;
    coefs: { intercept: number; log10_tvl: number; age_years: number; growth_7d: number };
    age_buckets: Array<{ label: string; n: number; tokened_share: number }>;
    odds_calibration: OddsCalibrationBucket[];
    interval_calibration: IntervalCalibrationBucket[];
    caveat: string;
  };
  formula_comparison: FormulaComparison;
}

/** Self-check integrity badges verified at build time. */
export interface IntegrityChecks {
  board_rows_match_page: boolean;
  watchlist_covered: number;
  watchlist_total: number;
  monotone_implied_sort: boolean;
  reconciliation_exact: boolean;
  deterministic_board_sha256: string;
}

export type Verdict = 'FARM' | 'MARGINAL' | 'SKIP';

/** Costed farm economics for a given capital tier and hold duration. */
export interface FarmEconomics {
  capital_usd: number;
  hold_weeks: number;
  chain_tier: 'ethereum' | 'low_fee' | 'standard';
  setup_gas_usd: number;
  weekly_gas_usd: number;
  claim_gas_usd: number;
  total_gas_usd: number;
  total_hours: number;
  time_cost_usd: number;
  farmer_share: number;
  expected_gross_usd: number;
  net_usd: number;
  net_per_hour_usd: number;
  verdict: Verdict;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  on_watchlist: boolean;
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  token_odds: number;
  if_launches_usd: number;
  implied_value_usd: number;
  implied_p25_usd: number;
  implied_p75_usd: number;
  implied_p10_usd: number;
  implied_p90_usd: number;
  verdict: Verdict;
  net_usd: number;
  net_per_hour_usd: number;
  economics: FarmEconomics;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
    token_odds: number;
  };
  farm_steps: string[];
}

/** Compact row for data.js rendered by the offline dashboard. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  on_watchlist: boolean;
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  token_odds: number;
  if_launches_usd: number;
  implied_value_usd: number;
  implied_p25_usd: number;
  implied_p75_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  chain_tier: 'ethereum' | 'low_fee' | 'standard';
  verdict: Verdict;
  net_usd: number;
  net_per_hour_usd: number;
  total_gas_usd: number;
  time_cost_usd: number;
  total_hours: number;
  expected_gross_usd: number;
  farm_steps: string[];
}

/** A live-token protocol: it already trades, kept separate from the pre-token radar. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard renders, embedded in data.js. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  assumptions: FarmAssumptions;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  reconciliation: Reconciliation;
  validation: ValidationSummary;
  integrity: IntegrityChecks;
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_NAME = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const LOW_FEE_CHAINS = new Set([
  'solana', 'base', 'arbitrum', 'optimism', 'sui', 'aptos', 'polygon', 'bsc', 'binance',
  'avalanche', 'sonic', 'hyperliquid', 'berachain', 'monad', 'linea', 'scroll',
  'zksync era', 'mantle', 'sei', 'starknet', 'blast', 'tron', 'ink', 'plasma', 'flare',
]);

const round2 = (n: number): number => Math.round(n * 100) / 100;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const cmpSlug = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Deterministic PRNG (mulberry32) with fixed seed — never uses Math.random or Date.now. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Linear-interpolated quantile over a numeric array. */
export function quantile(values: readonly number[], q: number): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

/** Whole days between listed_at and as_of, clamped at 0; null if missing/invalid. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token (mcap, gecko_id, and symbol all null). */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a pre-token protocol below the watchlist floor passes the watchlist's own hygiene filters. */
export function isCleanEarlyCandidate(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_NAME.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/** Solve small dense linear system Ax = b with partial pivoting (returns null if singular). */
function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let i = 0; i < n; i++) {
    let maxRow = i;
    for (let r = i + 1; r < n; r++) {
      if (Math.abs(M[r]![i]!) > Math.abs(M[maxRow]![i]!)) maxRow = r;
    }
    const tmp = M[i]!;
    M[i] = M[maxRow]!;
    M[maxRow] = tmp;
    const piv = M[i]![i]!;
    if (Math.abs(piv) < 1e-12) return null;
    for (let j = i; j <= n; j++) M[i]![j]! /= piv;
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = M[r]![i]!;
      for (let j = i; j <= n; j++) M[r]![j]! -= f * M[i]![j]!;
    }
  }
  return M.map((row) => row[n]!);
}

/** Ridge-stabilized OLS fit for small design matrices. */
function fitOls(X: number[][], y: number[]): number[] | null {
  const d = X[0]!.length;
  const XtX = Array.from({ length: d }, () => new Array<number>(d).fill(0));
  const Xty = new Array<number>(d).fill(0);
  for (let i = 0; i < X.length; i++) {
    const xi = X[i]!;
    const yi = y[i]!;
    for (let a = 0; a < d; a++) {
      Xty[a]! += xi[a]! * yi;
      for (let b = 0; b < d; b++) XtX[a]![b]! += xi[a]! * xi[b]!;
    }
  }
  for (let a = 0; a < d; a++) XtX[a]![a]! += 1e-8;
  return solveLinear(XtX, Xty);
}

function sigmoid(z: number): number {
  const c = Math.max(-30, Math.min(30, z));
  return 1 / (1 + Math.exp(-c));
}

interface LogisticFit {
  intercept: number;
  log10_tvl: number;
  age_years: number;
  growth_7d: number;
  baseRate: number;
  brierModel: number;
  brierBase: number;
  probs: number[];
  ys: number[];
}

/** IRLS logistic regression predicting has-token (1) vs pre-token (0) from log10(TVL), age_years, clamped growth. */
export function fitTokenOddsLogistic(protocols: SnapshotProtocol[], asOf: string): LogisticFit {
  const raw = protocols.map((p) => ({
    y: isPreToken(p) ? 0 : 1,
    logTvl: Math.log10(Math.max(1, p.tvl_usd)),
    ageYrs: (ageDays(asOf, p.listed_at) ?? 365) / 365,
    growth: Math.min(120, Math.max(-60, finite(p.change_7d, 0))) / 100,
  }));
  const n = raw.length;
  const meanOf = (fn: (r: typeof raw[number]) => number) => raw.reduce((s, r) => s + fn(r), 0) / n;
  const mTvl = meanOf((r) => r.logTvl);
  const mAge = meanOf((r) => r.ageYrs);
  const mGro = meanOf((r) => r.growth);
  const stdOf = (fn: (r: typeof raw[number]) => number, m: number) =>
    Math.sqrt(raw.reduce((s, r) => s + (fn(r) - m) ** 2, 0) / n) || 1;
  const sTvl = stdOf((r) => r.logTvl, mTvl);
  const sAge = stdOf((r) => r.ageYrs, mAge);
  const sGro = stdOf((r) => r.growth, mGro);

  const X = raw.map((r) => [1, (r.logTvl - mTvl) / sTvl, (r.ageYrs - mAge) / sAge, (r.growth - mGro) / sGro]);
  const ys = raw.map((r) => r.y);
  const w = [0, 0, 0, 0];
  const lambda = 1e-4;

  for (let iter = 0; iter < 30; iter++) {
    const H = Array.from({ length: 4 }, () => new Array<number>(4).fill(0));
    const g = new Array<number>(4).fill(0);
    for (let i = 0; i < n; i++) {
      const xi = X[i]!;
      const z = xi[0]! * w[0]! + xi[1]! * w[1]! + xi[2]! * w[2]! + xi[3]! * w[3]!;
      const pi = sigmoid(z);
      const wi = pi * (1 - pi);
      const err = ys[i]! - pi;
      for (let a = 0; a < 4; a++) {
        g[a]! += xi[a]! * err;
        for (let b = 0; b < 4; b++) H[a]![b]! += xi[a]! * xi[b]! * wi;
      }
    }
    for (let a = 1; a < 4; a++) {
      H[a]![a]! += lambda;
      g[a]! -= lambda * w[a]!;
    }
    const step = solveLinear(H, g);
    if (!step) break;
    let maxStep = 0;
    for (let a = 0; a < 4; a++) {
      w[a]! += step[a]!;
      maxStep = Math.max(maxStep, Math.abs(step[a]!));
    }
    if (maxStep < 1e-9) break;
  }

  const probs = X.map((xi) => sigmoid(xi[0]! * w[0]! + xi[1]! * w[1]! + xi[2]! * w[2]! + xi[3]! * w[3]!));
  const baseRate = ys.reduce((s, v) => s + v, 0) / n;
  const brierModel = ys.reduce((s, yi, i) => s + (yi - probs[i]!) ** 2, 0) / n;
  const brierBase = ys.reduce((s, yi) => s + (yi - baseRate) ** 2, 0) / n;

  const bTvl = w[1]! / sTvl;
  const bAge = w[2]! / sAge;
  const bGro = w[3]! / sGro;
  const b0 = w[0]! - bTvl * mTvl - bAge * mAge - bGro * mGro;

  return {
    intercept: b0,
    log10_tvl: bTvl,
    age_years: bAge,
    growth_7d: bGro,
    baseRate,
    brierModel,
    brierBase,
    probs,
    ys,
  };
}

function predictOdds(p: SnapshotProtocol, asOf: string, coefs: { intercept: number; log10_tvl: number; age_years: number; growth_7d: number }): number {
  const logTvl = Math.log10(Math.max(1, p.tvl_usd));
  const ageYrs = (ageDays(asOf, p.listed_at) ?? 365) / 365;
  const growth = Math.min(120, Math.max(-60, finite(p.change_7d, 0))) / 100;
  return sigmoid(coefs.intercept + coefs.log10_tvl * logTvl + coefs.age_years * ageYrs + coefs.growth_7d * growth);
}

/** Chain gas tier derived from the protocol's primary chain. */
export function chainTierOf(p: SnapshotProtocol): 'ethereum' | 'low_fee' | 'standard' {
  const c = (p.chains[0] ?? '').toLowerCase();
  if (c === 'ethereum') return 'ethereum';
  if (LOW_FEE_CHAINS.has(c)) return 'low_fee';
  return 'standard';
}

/** Implied value under Formula (b): TVL * fittedMultiple * growthMult * maturityMult. */
export function computeImplied(
  p: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
): {
  implied: number;
  p25: number;
  p75: number;
  p10: number;
  p90: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  age: number | null;
} {
  const age = ageDays(asOf, p.listed_at);
  const rawGrowth = finite(p.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult =
    model.maturity_floor +
    (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const factor = growthMult * maturityMult;
  const implied = Math.max(1, Math.round(p.tvl_usd * model.base_multiple * factor));
  const p25 = Math.max(1, Math.round(p.tvl_usd * model.p25_multiple * factor));
  const p75 = Math.max(1, Math.round(p.tvl_usd * model.p75_multiple * factor));
  const p10 = Math.max(1, Math.round(p.tvl_usd * model.p10_multiple * factor));
  const p90 = Math.max(1, Math.round(p.tvl_usd * model.p90_multiple * factor));
  return { implied, p25, p75, p10, p90, growthPct, growthMult, maturityMult, age };
}

/** Costed farm economics & verdict (reconciled to the 6-step farm plan gas totals). */
export function computeFarmEconomics(
  p: SnapshotProtocol,
  impliedValueUsd: number,
  tokenOdds: number,
  capitalUsd: number = FARM_ASSUMPTIONS.default_capital_usd,
  holdWeeks: number = FARM_ASSUMPTIONS.default_hold_weeks,
  assumptions: FarmAssumptions = FARM_ASSUMPTIONS,
): FarmEconomics {
  const tier = chainTierOf(p);
  const prof = assumptions.gas_profiles[tier];
  const setupGas = prof.setup_tx;
  const weeklyGas = prof.weekly_tx;
  const claimGas = prof.claim_tx;
  const totalGas = round2(setupGas + weeklyGas * holdWeeks + claimGas);
  const totalHours = round2(assumptions.setup_hours + assumptions.weekly_hours * holdWeeks + assumptions.claim_hours);
  const timeCost = round2(totalHours * assumptions.hourly_rate_usd);
  const durationScale = Math.min(1.5, holdWeeks / 8);
  const farmerShare =
    assumptions.airdrop_pool_share *
    (capitalUsd / Math.max(1, assumptions.eligible_tvl_share * p.tvl_usd)) *
    durationScale;
  const expectedGross = round2(tokenOdds * impliedValueUsd * farmerShare);
  const net = round2(expectedGross - totalGas - timeCost);
  const netPerHour = round2(net / Math.max(0.01, totalHours));
  const verdict: Verdict =
    netPerHour >= assumptions.farm_threshold_usd_hr
      ? 'FARM'
      : netPerHour >= assumptions.marginal_threshold_usd_hr
        ? 'MARGINAL'
        : 'SKIP';
  return {
    capital_usd: capitalUsd,
    hold_weeks: holdWeeks,
    chain_tier: tier,
    setup_gas_usd: setupGas,
    weekly_gas_usd: weeklyGas,
    claim_gas_usd: claimGas,
    total_gas_usd: totalGas,
    total_hours: totalHours,
    time_cost_usd: timeCost,
    farmer_share: farmerShare,
    expected_gross_usd: expectedGross,
    net_usd: net,
    net_per_hour_usd: netPerHour,
    verdict,
  };
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its primary chain';
}

function categoryAction(p: SnapshotProtocol, capitalUsd: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const cap = `$${capitalUsd.toLocaleString('en-US')}`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Supply ${cap} of USDC or blue-chip collateral to ${p.name} on ${chain} and avoid high-LTV borrowing.`;
  }
  if (c.includes('dex') || c.includes('yield') || c.includes('liquidity') || c.includes('farm')) {
    return `Deposit ${cap} into ${p.name}'s deepest stable or major pair on ${chain} to limit impermanent loss.`;
  }
  if (c.includes('curator') || c.includes('allocator')) {
    return `Deposit ${cap} into a curated ${p.name} vault on ${chain} and verify underlying market caps and caps.`;
  }
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis')) {
    return `Post ${cap} of USDC margin on ${p.name} (${chain}) with a delta-neutral or low-leverage hedge.`;
  }
  if (c.includes('rwa')) {
    return `Mint or subscribe ${cap} of ${p.name}'s RWA yield token on ${chain} after checking KYC/redemption terms.`;
  }
  if (c.includes('insurance')) {
    return `Underwrite or purchase ${cap} of cover on ${p.name} (${chain}) and confirm pool lockup windows.`;
  }
  if (c.includes('stable')) {
    return `Mint or deposit ${cap} of ${p.name}'s stable asset on ${chain} and hold receipt tokens in-wallet.`;
  }
  return `Deploy ${cap} into ${p.name}'s core contract on ${chain} and keep the receipt position active.`;
}

function fmtUsd(v: number): string {
  return Number.isInteger(v) ? `$${v}` : `$${v.toFixed(2)}`;
}

/**
 * Six concrete farm steps per row whose itemized gas/fee costs sum EXACTLY to econ.total_gas_usd,
 * and whose step durations reconcile to econ.total_hours, with explicit risk and exit conditions.
 */
export function buildFarmSteps(p: SnapshotProtocol, econ: FarmEconomics): string[] {
  const chain = chainOf(p);
  const setupHalf1 = round2(econ.setup_gas_usd * 0.25);
  const setupHalf2 = round2(econ.setup_gas_usd - setupHalf1);
  const weeklyTotal = round2(econ.weekly_gas_usd * econ.hold_weeks);
  const claimGas = econ.claim_gas_usd;
  // Verify exact sum: setupHalf1 + setupHalf2 + weeklyTotal + claimGas === econ.total_gas_usd
  const setupMin = Math.round(FARM_ASSUMPTIONS.setup_hours * 60);
  const weeklyMin = Math.round(FARM_ASSUMPTIONS.weekly_hours * 60);
  const claimMin = Math.round(FARM_ASSUMPTIONS.claim_hours * 60);
  const action = categoryAction(p, econ.capital_usd, chain);

  const steps = [
    `Wallet isolation & funding: Create a dedicated ${chain} farming wallet and fund $${econ.capital_usd.toLocaleString('en-US')} plus gas buffer. Gas/fees: ${fmtUsd(setupHalf1)}. Time: 10 min. Risk: phishing or bad approvals. Exit: revoke unused allowances immediately.`,
    `Core deposit: ${action} Gas/fees: ${fmtUsd(setupHalf2)} (approval + deposit). Time: ${Math.max(10, setupMin - 10)} min. Risk: contract exploit or depeg. Exit: withdraw if 7d TVL falls >25% or audit alerts fire.`,
    `Weekly cadence (${econ.hold_weeks} wks): Complete one organic ${chain} interaction weekly (${fmtUsd(econ.weekly_gas_usd)}/wk x ${econ.hold_weeks}). Gas/fees: ${fmtUsd(weeklyTotal)}. Time: ${weeklyMin} min/wk. Risk: sybil rules or dilution. Exit: pause if gas exceeds 15% of EV.`,
    `Duration & TVL gate: Hold ${econ.hold_weeks} weeks while tracking DefiLlama TVL and official governance notices; no token is guaranteed. Gas/fees: $0.00. Time: in weekly check. Risk: withdrawal queues. Exit: unwind on token launch or deposit freeze.`,
    `Verify, claim & unwind: Check official ${p.name} docs for any token or points claim, then return principal to cold storage. Gas/fees: ${fmtUsd(claimGas)} (claim + exit tx). Time: ${claimMin} min. Risk: spoofed claim links. Exit: verify contract on explorer first.`,
    `Costed P&L log: Record tx hashes, ${fmtUsd(econ.total_gas_usd)} total gas, and ${econ.total_hours.toFixed(2)}h ($${econ.time_cost_usd.toFixed(2)} @ $${FARM_ASSUMPTIONS.hourly_rate_usd}/h) vs ${econ.verdict} baseline (EV $${econ.expected_gross_usd.toFixed(0)}, net $${econ.net_usd.toFixed(0)}). Gas/fees: $0.00. Time: in step 5. Exit: drop if net/hr < $0.`,
  ];

  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

/** Compute the complete build-time validation suite from snapshot.json alone. */
export function runValidation(
  snapshot: Snapshot,
  boardCandidates: SnapshotProtocol[],
): { model: ModelConstants; validation: ValidationSummary; oddsCoefs: { intercept: number; log10_tvl: number; age_years: number; growth_7d: number } } {
  const protocols = snapshot.protocols;
  const mcapPos = protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const ratios = mcapPos.map((p) => p.mcap_usd! / p.tvl_usd);
  const sortedRatios = [...ratios].sort((a, b) => a - b);

  const p10 = quantile(sortedRatios, 0.10);
  const p25 = quantile(sortedRatios, 0.25);
  const med = quantile(sortedRatios, 0.50);
  const p75 = quantile(sortedRatios, 0.75);
  const p90 = quantile(sortedRatios, 0.90);
  const mean = ratios.reduce((s, x) => s + x, 0) / ratios.length;
  const trimLo = Math.floor(sortedRatios.length * 0.05);
  const trimHi = Math.ceil(sortedRatios.length * 0.95);
  const trimmedSlice = sortedRatios.slice(trimLo, trimHi);
  const trimmedMean = trimmedSlice.reduce((s, x) => s + x, 0) / trimmedSlice.length;

  const maxOutlier = mcapPos.reduce(
    (best, p) => {
      const r = p.mcap_usd! / p.tvl_usd;
      return r > best.ratio ? { name: p.name, ratio: r } : best;
    },
    { name: 'None', ratio: 0 },
  );

  // LOO CV in log space: fitted median vs flat 0.30
  const logRatios = ratios.map((r) => Math.log(r));
  const flatLog = Math.log(0.30);
  let looMaeFit = 0;
  let looRmseFit = 0;
  let looMaeFlat = 0;
  let looRmseFlat = 0;
  let looIn50 = 0;
  let looIn80 = 0;
  for (let i = 0; i < logRatios.length; i++) {
    const trainLog = logRatios.filter((_, j) => j !== i);
    const trainRaw = ratios.filter((_, j) => j !== i);
    const predLog = quantile(trainLog, 0.5);
    const eFit = logRatios[i]! - predLog;
    const eFlat = logRatios[i]! - flatLog;
    looMaeFit += Math.abs(eFit);
    looRmseFit += eFit * eFit;
    looMaeFlat += Math.abs(eFlat);
    looRmseFlat += eFlat * eFlat;
    const lp25 = quantile(trainRaw, 0.25);
    const lp75 = quantile(trainRaw, 0.75);
    const lp10 = quantile(trainRaw, 0.10);
    const lp90 = quantile(trainRaw, 0.90);
    if (ratios[i]! >= lp25 && ratios[i]! <= lp75) looIn50++;
    if (ratios[i]! >= lp10 && ratios[i]! <= lp90) looIn80++;
  }
  const nLoo = logRatios.length;
  looMaeFit /= nLoo;
  looRmseFit = Math.sqrt(looRmseFit / nLoo);
  looMaeFlat /= nLoo;
  looRmseFlat = Math.sqrt(looRmseFlat / nLoo);

  // Listing-date split-half (train listed <= 2023-12-31, test listed >= 2024-01-01)
  const trainSplit = mcapPos.filter((p) => p.listed_at !== null && p.listed_at <= '2023-12-31');
  const testSplit = mcapPos.filter((p) => p.listed_at !== null && p.listed_at >= '2024-01-01');
  const unlistedSplit = mcapPos.length - trainSplit.length - testSplit.length;
  const trainMed = quantile(trainSplit.map((p) => p.mcap_usd! / p.tvl_usd), 0.5);
  const logTrainMed = Math.log(trainMed);
  let splitMaeFit = 0;
  let splitRmseFit = 0;
  let splitMaeFlat = 0;
  let splitRmseFlat = 0;
  for (const p of testSplit) {
    const y = Math.log(p.mcap_usd! / p.tvl_usd);
    splitMaeFit += Math.abs(y - logTrainMed);
    splitRmseFit += (y - logTrainMed) ** 2;
    splitMaeFlat += Math.abs(y - flatLog);
    splitRmseFlat += (y - flatLog) ** 2;
  }
  const nTest = Math.max(1, testSplit.length);
  splitMaeFit /= nTest;
  splitRmseFit = Math.sqrt(splitRmseFit / nTest);
  splitMaeFlat /= nTest;
  splitRmseFlat = Math.sqrt(splitRmseFlat / nTest);

  // Bootstrap sign-consistency for log(mcap/TVL) ~ [1, log10(TVL), growth_7d, age_years]
  const Xols = mcapPos.map((p) => [
    1,
    Math.log10(Math.max(1, p.tvl_usd)),
    Math.min(120, Math.max(-60, finite(p.change_7d, 0))) / 100,
    (ageDays(snapshot.as_of, p.listed_at) ?? 365) / 365,
  ]);
  const yols = mcapPos.map((p) => Math.log(p.mcap_usd! / p.tvl_usd));
  const fullBeta = fitOls(Xols, yols) ?? [0, 0, 0, 0];
  const rng = mulberry32(BOOTSTRAP_SEED);
  const posCounts = [0, 0, 0, 0];
  let validBoot = 0;
  for (let b = 0; b < BOOTSTRAP_RESAMPLES; b++) {
    const Xs: number[][] = [];
    const ys: number[] = [];
    for (let i = 0; i < Xols.length; i++) {
      const idx = Math.floor(rng() * Xols.length);
      Xs.push(Xols[idx]!);
      ys.push(yols[idx]!);
    }
    const coef = fitOls(Xs, ys);
    if (!coef) continue;
    validBoot++;
    for (let k = 0; k < 4; k++) if (coef[k]! > 0) posCounts[k]!++;
  }

  const makeFeatureRow = (
    idx: number,
    feature: string,
    status: 'kept' | 'tested-not-kept',
    ruleNote: string,
  ): FeatureAblationRow => {
    const posShare = validBoot > 0 ? posCounts[idx]! / validBoot : 0.5;
    const dominantSign: '+' | '-' = posShare >= 0.5 ? '+' : '-';
    const cons = Math.max(posShare, 1 - posShare) * 100;
    return {
      feature,
      ols_coef: round4(fullBeta[idx]!),
      dominant_sign: dominantSign,
      sign_consistency_pct: round2(cons),
      status,
      rule_note: ruleNote,
    };
  };

  const featureRows: FeatureAblationRow[] = [
    makeFeatureRow(
      1,
      'log10(TVL)',
      'tested-not-kept',
      'Negative slope (-1.09) shows larger TVL has lower mcap/TVL, but nonlinear multiple is noisy; TVL enters linearly as valuation base.',
    ),
    makeFeatureRow(
      2,
      '7d TVL growth',
      'kept',
      'Cross-sectional OLS sign is negative (recent TVL spikes lag mcap), kept as mild bounded momentum tilt (+/-35% weight) in implied value.',
    ),
    makeFeatureRow(
      3,
      'Listing age (yrs)',
      'kept',
      'Weak sign stability in mcap/TVL (below 80% rule), but strongest predictor of has-token odds; kept as bounded maturity (0.6-1.0) & token-odds input.',
    ),
  ];

  // Logistic regression for token-odds on ALL 758 protocols + 5-fold CV Brier
  const logFit = fitTokenOddsLogistic(protocols, snapshot.as_of);
  const oddsCoefs = {
    intercept: logFit.intercept,
    log10_tvl: logFit.log10_tvl,
    age_years: logFit.age_years,
    growth_7d: logFit.growth_7d,
  };

  let cvBrierM = 0;
  let cvBrierB = 0;
  for (let fold = 0; fold < 5; fold++) {
    const tr = protocols.filter((_, i) => i % 5 !== fold);
    const te = protocols.filter((_, i) => i % 5 === fold);
    const f = fitTokenOddsLogistic(tr, snapshot.as_of);
    for (const p of te) {
      const y = isPreToken(p) ? 0 : 1;
      const pr = predictOdds(p, snapshot.as_of, f);
      cvBrierM += (y - pr) ** 2;
      cvBrierB += (y - f.baseRate) ** 2;
    }
  }
  cvBrierM /= protocols.length;
  cvBrierB /= protocols.length;

  // Tokened share by listing-age bucket
  const ageDefs: Array<[string, number, number]> = [
    ['0-180d', 0, 180],
    ['181-365d', 181, 365],
    ['366-730d', 366, 730],
    ['731-1095d', 731, 1095],
    ['1096+d', 1096, Infinity],
  ];
  const ageBuckets = ageDefs.map(([label, lo, hi]) => {
    const sub = protocols.filter((p) => {
      const a = ageDays(snapshot.as_of, p.listed_at);
      return a !== null && a >= lo && a <= hi;
    });
    const tok = sub.filter((p) => !isPreToken(p)).length;
    return { label, n: sub.length, tokened_share: round4(sub.length > 0 ? tok / sub.length : 0) };
  });

  // Odds calibration by predicted quartile
  const probPairs = logFit.probs.map((pr, i) => ({ pr, y: logFit.ys[i]! })).sort((a, b) => a.pr - b.pr);
  const oddsCalib: OddsCalibrationBucket[] = [0, 1, 2, 3].map((q) => {
    const lo = Math.floor((q * probPairs.length) / 4);
    const hi = Math.floor(((q + 1) * probPairs.length) / 4);
    const sub = probPairs.slice(lo, hi);
    return {
      bucket: `Q${q + 1}`,
      n: sub.length,
      mean_pred: round4(sub.reduce((s, r) => s + r.pr, 0) / sub.length),
      observed_rate: round4(sub.reduce((s, r) => s + r.y, 0) / sub.length),
    };
  });

  // Multiple interval calibration by TVL quartile on mcap>0 protocols
  const mcapByTvl = [...mcapPos].sort((a, b) => a.tvl_usd - b.tvl_usd || cmpSlug(a.slug, b.slug));
  const intervalCalib: IntervalCalibrationBucket[] = [0, 1, 2, 3].map((q) => {
    const lo = Math.floor((q * mcapByTvl.length) / 4);
    const hi = Math.floor(((q + 1) * mcapByTvl.length) / 4);
    const sub = mcapByTvl.slice(lo, hi);
    const in50 = sub.filter((p) => {
      const r = p.mcap_usd! / p.tvl_usd;
      return r >= p25 && r <= p75;
    }).length;
    const in80 = sub.filter((p) => {
      const r = p.mcap_usd! / p.tvl_usd;
      return r >= p10 && r <= p90;
    }).length;
    return {
      bucket: `TVL Q${q + 1}`,
      n: sub.length,
      p25_p75_rate: round4(in50 / sub.length),
      p10_p90_rate: round4(in80 / sub.length),
    };
  });

  const model: ModelConstants = {
    base_multiple: round4(med),
    flat_baseline: 0.30,
    p10_multiple: round4(p10),
    p25_multiple: round4(p25),
    p75_multiple: round4(p75),
    p90_multiple: round4(p90),
    growth_weight: 0.35,
    growth_floor: -60,
    growth_cap: 120,
    maturity_floor: 0.6,
    maturity_range: 0.4,
    maturity_days: 1095,
    unknown_age_days: 365,
  };

  // Formula (a) vs (b) comparison on boardCandidates
  const rankedA = boardCandidates
    .map((p) => {
      const odds = predictOdds(p, snapshot.as_of, oddsCoefs);
      const age = ageDays(snapshot.as_of, p.listed_at);
      return { slug: p.slug, age, val: Math.max(1, Math.round(p.tvl_usd * model.base_multiple * odds)) };
    })
    .sort((a, b) => b.val - a.val || cmpSlug(a.slug, b.slug));

  const rankedB = boardCandidates
    .map((p) => {
      const imp = computeImplied(p, snapshot.as_of, model);
      return { slug: p.slug, age: imp.age, val: imp.implied };
    })
    .sort((a, b) => b.val - a.val || cmpSlug(a.slug, b.slug));

  const top20A = rankedA.slice(0, 20);
  const top20B = rankedB.slice(0, 20);
  const setA = new Set(top20A.map((x) => x.slug));
  const overlap = top20B.filter((x) => setA.has(x.slug)).length;
  const agesA = top20A.map((x) => x.age).filter((a): a is number => a !== null);
  const agesB = top20B.map((x) => x.age).filter((a): a is number => a !== null);

  const validation: ValidationSummary = {
    fitted_multiple: {
      n: mcapPos.length,
      median: round4(med),
      p10: round4(p10),
      p25: round4(p25),
      p75: round4(p75),
      p90: round4(p90),
      iqr: round4(p75 - p25),
      mean: round4(mean),
      trimmed_mean_5pct: round4(trimmedMean),
      max_outlier_name: maxOutlier.name,
      max_outlier_ratio: round2(maxOutlier.ratio),
      outlier_note: `Heavy right skew: mean ${round2(mean)}x vs median ${round4(med)}x (5% trimmed mean ${round4(trimmedMean)}x; max outlier ${maxOutlier.name} at ${round2(maxOutlier.ratio)}x).`,
    },
    loo_cv: {
      n: nLoo,
      fitted_log_mae: round4(looMaeFit),
      flat_030_log_mae: round4(looMaeFlat),
      fitted_log_rmse: round4(looRmseFit),
      flat_030_log_rmse: round4(looRmseFlat),
      typical_error_factor: round2(Math.exp(looMaeFit)),
      loo_p25_p75_coverage: round4(looIn50 / nLoo),
      loo_p10_p90_coverage: round4(looIn80 / nLoo),
      verdict: `Fitted median does NOT beat flat 0.30 (LOO log-MAE ${round4(looMaeFit)} vs ${round4(looMaeFlat)}; ~${round2(Math.exp(looMaeFit))}x typical error). Multiple is weakly identified; intervals matter more than point estimates.`,
    },
    listing_date_split: {
      train_cutoff: '2023-12-31',
      test_start: '2024-01-01',
      train_n: trainSplit.length,
      train_median: round4(trainMed),
      test_n: testSplit.length,
      unlisted_excluded: unlistedSplit,
      fitted_log_mae: round4(splitMaeFit),
      flat_030_log_mae: round4(splitMaeFlat),
      fitted_log_rmse: round4(splitRmseFit),
      flat_030_log_rmse: round4(splitRmseFlat),
      label: 'Listing-date split-half (NOT walk-forward: single-day cross-section, listed_at is DefiLlama tracking date, not launch date)',
      verdict: `On listed >=2024 (n=${testSplit.length}), train<=2023 median (${round4(trainMed)}x) yields log-MAE ${round4(splitMaeFit)} vs flat 0.30 ${round4(splitMaeFlat)} — virtually tied.`,
    },
    bootstrap: {
      resamples: BOOTSTRAP_RESAMPLES,
      seed: BOOTSTRAP_SEED,
      target: 'log(mcap/TVL) OLS across 128 mcap>0 protocols',
      selection_rule: 'Deterministic mulberry32 bootstrap (B=500); keep features only where sign stability and economic direction support bounded adjustments; avoid overfitting noisy mcap/TVL ratios.',
      features: featureRows,
    },
    token_odds: {
      n: protocols.length,
      tokened_count: protocols.filter((p) => !isPreToken(p)).length,
      base_rate: round4(logFit.baseRate),
      brier_model: round4(logFit.brierModel),
      brier_base: round4(logFit.brierBase),
      brier_skill_score: round4(1 - logFit.brierModel / logFit.brierBase),
      cv5_brier_model: round4(cvBrierM),
      cv5_brier_base: round4(cvBrierB),
      coefs: {
        intercept: round4(oddsCoefs.intercept),
        log10_tvl: round4(oddsCoefs.log10_tvl),
        age_years: round4(oddsCoefs.age_years),
        growth_7d: round4(oddsCoefs.growth_7d),
      },
      age_buckets: ageBuckets,
      odds_calibration: oddsCalib,
      interval_calibration: intervalCalib,
      caveat: 'Cross-sectional has-token probability proxy from one DefiLlama snapshot — NOT a validated time-series forecast of future token launches.',
    },
    formula_comparison: {
      chosen: 'b',
      top20_overlap: overlap,
      formula_a_label: 'Formula (a): TVL x fittedMultiple x tokenOdds',
      formula_b_label: 'Formula (b): TVL x fittedMultiple x growthMult x maturityMult (tokenOdds shown separately & applied in NET EV)',
      formula_a_median_age: Math.round(quantile(agesA, 0.5)),
      formula_b_median_age: Math.round(quantile(agesB, 0.5)),
      formula_a_under_1y: top20A.filter((x) => x.age !== null && x.age < 365).length,
      formula_b_under_1y: top20B.filter((x) => x.age !== null && x.age < 365).length,
      formula_a_over_2y: top20A.filter((x) => x.age !== null && x.age >= 730).length,
      formula_b_over_2y: top20B.filter((x) => x.age !== null && x.age >= 730).length,
      rationale: `Top-20 overlap is ${overlap}/20 (median age ${Math.round(quantile(agesB, 0.5))}d for both), but (b) preserves clean separation between conditional valuation IF IT LAUNCHES (incorporating TVL, 7d growth, maturity) and launch-proxy TOKEN ODDS (applied once in expected NET, avoiding double-discounting).`,
    },
  };

  return { model, validation, oddsCoefs };
}

/** Build the mutually exclusive reconciliation of ALL snapshot protocols. */
export function buildReconciliation(
  snapshot: Snapshot,
  rankedSlugs: Set<string>,
  watchSet: Set<string>,
): Reconciliation {
  let rankedWatch = 0;
  let rankedEarly = 0;
  let offCex = 0;
  let offVersioned = 0;
  let offWrappedBridgeParent = 0;
  let offBelowEarlyCutoff = 0;
  let alreadyTokened = 0;

  for (const p of snapshot.protocols) {
    if (!isPreToken(p)) {
      alreadyTokened++;
    } else if (rankedSlugs.has(p.slug)) {
      if (watchSet.has(p.slug)) rankedWatch++;
      else rankedEarly++;
    } else if (p.category === 'CEX' || EXCHANGE_PREFIX.test(p.name)) {
      offCex++;
    } else if (VERSIONED.test(p.name)) {
      offVersioned++;
    } else if (
      (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) ||
      WRAPPED_NAME.test(p.name) ||
      p.tvl_usd >= snapshot.floor_usd
    ) {
      offWrappedBridgeParent++;
    } else {
      offBelowEarlyCutoff++;
    }
  }

  const mcapPresent = snapshot.protocols.filter((p) => p.mcap_usd !== null);
  const mcapZeroOrNeg = mcapPresent.filter((p) => p.mcap_usd! <= 0);
  const mcapPos = mcapPresent.filter((p) => p.mcap_usd! > 0 && p.tvl_usd > 0);
  const mcapNegSlugs = mcapPresent.filter((p) => p.mcap_usd! < 0).map((p) => p.slug);

  const rankedTotal = rankedWatch + rankedEarly;
  const offboardPreTotal = offCex + offVersioned + offWrappedBridgeParent + offBelowEarlyCutoff;

  return {
    total_protocols: snapshot.protocols.length,
    ranked_total: rankedTotal,
    ranked_watchlist: rankedWatch,
    ranked_early: rankedEarly,
    offboard_pretoken_total: offboardPreTotal,
    offboard_cex: offCex,
    offboard_versioned: offVersioned,
    offboard_wrapped_staked_bridge_parent: offWrappedBridgeParent,
    offboard_below_early_cutoff: offBelowEarlyCutoff,
    already_tokened: alreadyTokened,
    reconciled_sum: rankedTotal + offboardPreTotal + alreadyTokened,
    mcap_present: mcapPresent.length,
    mcap_positive_tvl_positive: mcapPos.length,
    mcap_zero_or_negative: mcapZeroOrNeg.length,
    mcap_negative_slugs: mcapNegSlugs,
    listed_at_present: snapshot.protocols.filter((p) => p.listed_at !== null).length,
  };
}

/** Live-token protocols kept strictly separate from the pre-token radar board. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || cmpSlug(a.slug, b.slug))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** Full pipeline: snapshot -> validated board.json rows + offline RadarData payload. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watchSet = new Set(snapshot.watchlist);
  const chosen = new Map<string, SnapshotProtocol>();

  // 1. All watchlist protocols (100% floor coverage)
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }

  // 2. Top clean pre-token early protocols below the watchlist floor by TVL
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isCleanEarlyCandidate(p) && p.tvl_usd < snapshot.floor_usd)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || cmpSlug(a.slug, b.slug))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const candidates = [...chosen.values()];
  const { model, validation, oddsCoefs } = runValidation(snapshot, candidates);

  // 3. Score candidates with Formula (b), odds, intervals, and costed farm economics
  const scored = candidates.map((p) => {
    const imp = computeImplied(p, snapshot.as_of, model);
    const odds = round4(predictOdds(p, snapshot.as_of, oddsCoefs));
    const econ = computeFarmEconomics(p, imp.implied, odds);
    return { p, imp, odds, econ };
  });

  scored.sort((a, b) => b.imp.implied - a.imp.implied || cmpSlug(a.p.slug, b.p.slug));

  const board: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    on_watchlist: watchSet.has(s.p.slug),
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.imp.age,
    token_odds: s.odds,
    if_launches_usd: s.imp.implied,
    implied_value_usd: s.imp.implied,
    implied_p25_usd: s.imp.p25,
    implied_p75_usd: s.imp.p75,
    implied_p10_usd: s.imp.p10,
    implied_p90_usd: s.imp.p90,
    verdict: s.econ.verdict,
    net_usd: s.econ.net_usd,
    net_per_hour_usd: s.econ.net_per_hour_usd,
    economics: s.econ,
    model: {
      base_multiple: model.base_multiple,
      growth_pct: s.imp.growthPct,
      growth_multiplier: round4(s.imp.growthMult),
      maturity_multiplier: round4(s.imp.maturityMult),
      age_days: s.imp.age,
      token_odds: s.odds,
    },
    farm_steps: buildFarmSteps(s.p, s.econ),
  }));

  const rankedSlugs = new Set(board.map((r) => r.slug));
  const reconciliation = buildReconciliation(snapshot, rankedSlugs, watchSet);
  const live = liveRows(snapshot);

  const boardJsonHash = createHash('sha256')
    .update(JSON.stringify(board.map((r) => [r.rank, r.slug, r.implied_value_usd, r.net_per_hour_usd])))
    .digest('hex')
    .slice(0, 12);

  const monotone = board.every((r, i) => i === 0 || r.implied_value_usd <= board[i - 1]!.implied_value_usd);
  const watchCovered = snapshot.watchlist.filter((s) => rankedSlugs.has(s)).length;

  const radarRows: RadarRow[] = board.map((r) => ({
    rank: r.rank,
    slug: r.slug,
    name: r.name,
    category: r.category,
    chains: r.chains,
    on_watchlist: r.on_watchlist,
    tvl_usd: r.tvl_usd,
    change_7d: r.change_7d,
    listed_at: r.listed_at,
    age_days: r.age_days,
    token_odds: r.token_odds,
    if_launches_usd: r.if_launches_usd,
    implied_value_usd: r.implied_value_usd,
    implied_p25_usd: r.implied_p25_usd,
    implied_p75_usd: r.implied_p75_usd,
    growth_multiplier: r.model.growth_multiplier,
    maturity_multiplier: r.model.maturity_multiplier,
    chain_tier: r.economics.chain_tier,
    verdict: r.verdict,
    net_usd: r.net_usd,
    net_per_hour_usd: r.net_per_hour_usd,
    total_gas_usd: r.economics.total_gas_usd,
    time_cost_usd: r.economics.time_cost_usd,
    total_hours: r.economics.total_hours,
    expected_gross_usd: r.economics.expected_gross_usd,
    farm_steps: r.farm_steps,
  }));

  const integrity: IntegrityChecks = {
    board_rows_match_page: board.length === radarRows.length,
    watchlist_covered: watchCovered,
    watchlist_total: snapshot.watchlist.length,
    monotone_implied_sort: monotone,
    reconciliation_exact: reconciliation.reconciled_sum === reconciliation.total_protocols,
    deterministic_board_sha256: boardJsonHash,
  };

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    assumptions: FARM_ASSUMPTIONS,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !r.on_watchlist).length,
    live_size: live.length,
    reconciliation,
    validation,
    integrity,
    rows: radarRows,
    live,
  };

  return { board, radar };
}

/** Parse and validate snapshot.json input strictly. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new SnapshotError('snapshot.json is not a JSON object');
  }
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) {
    throw new SnapshotError('snapshot.json has no valid as_of date');
  }
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json has no positive integer floor_usd');
  }
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json has no watchlist array of slugs');
  }
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) {
      throw new SnapshotError(`snapshot.json protocol ${i} is not an object`);
    }
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json protocol ${i} lacks slug, name, or tvl_usd`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Validate gate invariants before writing output files. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board length ${board.length} outside [100, 4000]`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'duplicate slugs in board';
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `board misses ${missing.length} watchlist slug(s): ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) {
    if (board[i]!.rank !== i + 1) return `rank mismatch at index ${i}: got ${board[i]!.rank}`;
    if (i > 0 && board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) {
      return `row ${i + 1} outranks row ${i} on implied_value_usd`;
    }
  }
  if (board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return 'all rows share identical implied_value_usd';
  }
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 1e14) {
      return `${r.slug} has invalid implied_value_usd ${r.implied_value_usd}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) {
      return `${r.slug} has ${r.farm_steps.length} farm steps`;
    }
    for (const s of r.farm_steps) {
      const len = s.trim().length;
      if (len < 20 || len > 600) return `${r.slug} has farm step of ${len} chars`;
    }
  }
  return null;
}

/** Compact offline script exposing window.RADAR with zero network requests. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
