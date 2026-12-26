import type { AiPolicyName } from '../ai/policies.js';
import type { BalanceConfig } from '../core/config/balance.js';
import type {
  AbilityId,
  BossId,
  DeepPartial,
  EndingType,
  RelicId,
  RoomId,
  ShortcutId,
} from '../core/types/common.js';
import type { CoreStats } from '../core/types/snapshot.js';

export type VariantName =
  | 'default'
  | 'enemy_hp_plus_15'
  | 'enemy_dmg_plus_15'
  | 'stamina_tight'
  | 'boss_fast_telegraph'
  | 'low_heal_2'
  | 'stress_extreme'
  | 'stress_boss_rush';

export interface ProgressionEventMarker {
  tick: number;
  type: string;
  detail: string;
}

export interface SimulationRunRecord {
  runIndex: number;
  policy: AiPolicyName;
  masterSeed: number;
  paramVariantId: string;
  isStressScenario: boolean;
  completed: boolean;
  timedOut: boolean;
  softlocked: boolean;
  endingType: EndingType | null;
  totalTicks: number;
  durationSeconds: number;
  deaths: number;
  roomsDiscovered: number;
  roomsDiscoveredPct: number;
  discoveredRoomIds: RoomId[];
  abilitiesUnlocked: AbilityId[];
  defeatedBosses: BossId[];
  collectedRelics: RelicId[];
  loreReadCount: number;
  unlockedShortcuts: ShortcutId[];
  bossTtkSeconds: {
    crimson_paladin: number | null;
    ashen_king: number | null;
  };
  abilityUnlockSeconds: {
    shadow_dash: number | null;
    ashen_leap: number | null;
  };
  backtrackEfficiency: number;
  stats: CoreStats;
  mctsInvocations: number;
  initialStateHash: string;
  finalStateHash: string;
  gateViolations: string[];
  bossBypassViolations: string[];
  softlockReasons: string[];
  progressionMarkers: ProgressionEventMarker[];
}

export interface MetricSummary {
  n: number;
  mean: number;
  median: number;
  p10: number;
  p90: number;
  min: number;
  max: number;
  stdDev: number;
  ci95Low: number;
  ci95High: number;
}

export interface PolicyMetricsBreakdown {
  policy: AiPolicyName;
  runs: number;
  completionRatePct: number;
  softlockRatePct: number;
  timeoutRatePct: number;
  durationSecondsCompleted: MetricSummary;
  durationSecondsAll: MetricSummary;
  deathsPerRun: MetricSummary;
  roomsDiscovered: MetricSummary;
  damageTaken: MetricSummary;
  healsUsed: MetricSummary;
  staminaDepletions: MetricSummary;
  guardBreaks: MetricSummary;
  crimsonPaladinTtkSeconds: MetricSummary;
  ashenKingTtkSeconds: MetricSummary;
  shadowDashUnlockSeconds: MetricSummary;
  ashenLeapUnlockSeconds: MetricSummary;
  backtrackEfficiency: MetricSummary;
}

export interface VariantMetricsBreakdown {
  variant: string;
  isStressScenario: boolean;
  runs: number;
  completionRatePct: number;
  softlockRatePct: number;
  avgDurationSecondsCompleted: number;
  avgDeaths: number;
  avgDamageTaken: number;
  avgHealsUsed: number;
}

export interface DesignIssue {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  category: string;
  title: string;
  description: string;
  evidence: Record<string, unknown>;
}

export interface DesignOracleReport {
  generatedAtIso: string;
  totalRuns: number;
  defaultVariantRuns: number;
  stressRuns: number;
  metrics: {
    completionRatePct: MetricSummary;
    playthroughDurationSeconds: MetricSummary;
    playthroughDurationAllSeconds: MetricSummary;
    deathsPerRun: MetricSummary;
    roomsDiscoveredCount: MetricSummary;
    roomsDiscoveredPct: MetricSummary;
    totalDamageTaken: MetricSummary;
    healChargesUsed: MetricSummary;
    staminaDepletions: MetricSummary;
    guardBreaks: MetricSummary;
    crimsonPaladinTtkSeconds: MetricSummary;
    ashenKingTtkSeconds: MetricSummary;
    shadowDashUnlockSeconds: MetricSummary;
    ashenLeapUnlockSeconds: MetricSummary;
    backtrackEfficiencyRatio: MetricSummary;
    softlockRatePct: MetricSummary;
    timeoutRatePct: MetricSummary;
    softlockOrTimeoutRatePct: MetricSummary;
  };
  perPolicy: Record<AiPolicyName, PolicyMetricsBreakdown>;
  perVariant: Record<string, VariantMetricsBreakdown>;
  extremes: {
    fastestWin: { policy: AiPolicyName; seed: number; variant: string; durationSeconds: number } | null;
    slowestWin: { policy: AiPolicyName; seed: number; variant: string; durationSeconds: number } | null;
    highestDeaths: { policy: AiPolicyName; seed: number; variant: string; deaths: number; completed: boolean } | null;
    highestDamageTaken: { policy: AiPolicyName; seed: number; variant: string; damageTaken: number } | null;
    sampleFailedRuns: Array<{ policy: AiPolicyName; seed: number; variant: string; durationSeconds: number; deaths: number; roomsDiscovered: number }>;
  };
  uncertaintyNotes: string[];
  flaggedIssues: DesignIssue[];
}

export type HardInvariantId =
  | 'NO_CRITICAL_SOFTLOCK'
  | 'NO_ABILITY_GATE_SKIP'
  | 'NO_BOSS_BYPASS'
  | 'NO_WALL_CLIP_OOB'
  | 'NO_UNBEATABLE_BOSS'
  | 'REPLAY_DETERMINISM_100';

export interface InvariantViolation {
  invariantId: HardInvariantId;
  runIndex: number;
  policy: AiPolicyName;
  masterSeed: number;
  paramVariantId: string;
  details: string;
}

export interface SoftConstraintCheck {
  id: string;
  description: string;
  targetBand: string;
  observedValue: number | null;
  passed: boolean;
  sampleSize: number;
  note?: string;
}

export interface InvariantCheckReport {
  generatedAtIso: string;
  totalRunsChecked: number;
  hardInvariantsPassed: boolean;
  hardInvariantSummary: Record<
    HardInvariantId,
    { passed: boolean; violationCount: number; description: string }
  >;
  hardViolations: InvariantViolation[];
  softConstraintsPassed: boolean;
  softConstraints: SoftConstraintCheck[];
}

export interface MonteCarloConfig {
  runs: number;
  workers: number;
  baseSeed: number;
  maxTicks?: number;
  includeStressScenarios?: boolean;
  variants?: readonly VariantName[];
  policies?: readonly AiPolicyName[];
}

export interface MonteCarloTask {
  runIndex: number;
  policy: AiPolicyName;
  masterSeed: number;
  paramVariantId: VariantName;
  balanceOverrides?: DeepPartial<BalanceConfig>;
  isStressScenario: boolean;
  maxTicks: number;
}

export interface MonteCarloReport {
  generatedAtIso: string;
  config: {
    runs: number;
    workers: number;
    baseSeed: number;
    maxTicks: number;
    policies: readonly AiPolicyName[];
    variants: readonly VariantName[];
  };
  elapsedMs: number;
  summary: {
    totalRuns: number;
    completedRuns: number;
    completionRatePct: number;
    softlockedRuns: number;
    timedOutRuns: number;
    trueEmberEndings: number;
    normalEndings: number;
    hardInvariantsPassed: boolean;
    softConstraintsPassed: boolean;
  };
  invariants: InvariantCheckReport;
  runs: SimulationRunRecord[];
}

export interface AdversarialProbeResult {
  probe: string;
  category:
    | 'boss_safespot'
    | 'wall_clip_oob'
    | 'resource_loop'
    | 'gate_skip_bypass'
    | 'fuzz_input';
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  passed: boolean;
  seed: number;
  roomId: RoomId;
  tick: number;
  details: string;
  minimalInputs?: Array<{ mask: number; count: number }>;
  evidence?: Record<string, unknown>;
}

export interface AdversarialReport {
  generatedAtIso: string;
  totalProbes: number;
  passedProbes: number;
  failedProbes: number;
  criticalFailures: number;
  overallPassed: boolean;
  results: AdversarialProbeResult[];
}

export interface BalanceCandidate {
  id: string;
  rank: number;
  targetIssue: string;
  rationale: string;
  proposedOverrides: DeepPartial<BalanceConfig>;
  expectedEffect: string;
  evidenceMetrics: Record<string, number | string | null>;
}

export interface BalanceCandidatesReport {
  generatedAtIso: string;
  readOnlyNotice: string;
  baselineCompletionRatePct: number;
  candidates: BalanceCandidate[];
}

export interface AutoRepairCluster {
  clusterId: string;
  category: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  count: number;
  representative: {
    policy?: AiPolicyName;
    seed: number;
    variant?: string;
    roomId?: RoomId;
    details: string;
  };
  rootCauseVerified: string;
  reproducedDeterministically: boolean;
}

export interface AutoRepairRound {
  round: number;
  mode: 'baseline_audit' | 'adversarial_and_mc_check' | 'new_seed_regression';
  runsExecuted: number;
  adversarialProbesExecuted: number;
  hardInvariantViolations: number;
  criticalAdversarialFailures: number;
  softConstraintFailures: number;
  clusters: AutoRepairCluster[];
  actionsTaken: string[];
  passedGate: boolean;
}

export interface AutoRepairLog {
  generatedAtIso: string;
  maxRounds: number;
  roundsExecuted: number;
  finalStatus: 'ALL_CLEAR' | 'REQUIRES_CORE_OR_AI_FIX';
  rounds: AutoRepairRound[];
}
