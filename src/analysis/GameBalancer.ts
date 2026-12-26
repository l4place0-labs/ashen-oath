import type {
  BalanceCandidate,
  BalanceCandidatesReport,
  DesignOracleReport,
  InvariantCheckReport,
} from './types.js';

export class GameBalancer {
  static proposeCandidates(
    oracle: DesignOracleReport,
    invariants: InvariantCheckReport,
  ): BalanceCandidatesReport {
    const candidates: BalanceCandidate[] = [];

    const noviceWinRate = oracle.perPolicy.Novice.completionRatePct;
    const noviceAvgDeaths = oracle.perPolicy.Novice.deathsPerRun.mean;
    const paladinTtk = oracle.metrics.crimsonPaladinTtkSeconds.mean;
    const kingTtk = oracle.metrics.ashenKingTtkSeconds.mean;
    const staminaDepletions = oracle.metrics.staminaDepletions.mean;
    const guardBreaks = oracle.metrics.guardBreaks.mean;
    const conservativeWin = oracle.perPolicy.Conservative.completionRatePct;
    const aggressiveWin = oracle.perPolicy.Aggressive.completionRatePct;
    const speedrunnerDur = oracle.perPolicy.Speedrunner.durationSecondsCompleted.mean;

    // Candidate 1: Novice survivability / healing window vs difficulty curve
    if (noviceWinRate < 15) {
      candidates.push({
        id: 'cand_novice_heal_and_hit_invuln',
        rank: 0,
        targetIssue: 'Novice win rate below 15% target band',
        rationale:
          'Slightly widening hit invulnerability and faster heal application helps reactive/Novice players recover without altering skilled frame discipline.',
        proposedOverrides: {
          player: {
            hitInvulnTicks: 30,
            healApplyTick: 18,
            baseHealCharges: 4,
          },
        },
        expectedEffect: 'Raises Novice completion rate into 15%..65% band while preserving boss threat.',
        evidenceMetrics: {
          noviceWinRatePct: noviceWinRate,
          noviceAvgDeaths,
        },
      });
    } else if (noviceWinRate > 65) {
      candidates.push({
        id: 'cand_boss_telegraph_and_punish_tighten',
        rank: 0,
        targetIssue: 'Novice win rate above 65% ceiling',
        rationale:
          'Tightening boss telegraph scaling by 8% and raising Phase 2 damage slightly increases skill differentiation for mistimed dodges.',
        proposedOverrides: {
          bosses: {
            crimson_paladin: { telegraphScale: 0.92, lungeDamage: 29 },
            ashen_king: { telegraphScale: 0.92, novaDamage: 34 },
          },
        },
        expectedEffect: 'Nudges Novice completion rate downward toward 35%..60% while keeping skilled policies >= 80%.',
        evidenceMetrics: {
          noviceWinRatePct: noviceWinRate,
          conservativeWinRatePct: conservativeWin,
        },
      });
    } else {
      candidates.push({
        id: 'cand_novice_fine_tuning',
        rank: 0,
        targetIssue: 'Novice difficulty curve verification',
        rationale:
          'Novice win rate is currently within [15%, 65%]; this candidate tests a mild heal-speed quality-of-life tuning (+2 frames faster heal apply) for smoother feel.',
        proposedOverrides: {
          player: {
            healApplyTick: 20,
          },
        },
        expectedEffect: 'Minor reduction in interrupted heals for mid-tier players without inflating Novice win rate past 65%.',
        evidenceMetrics: {
          noviceWinRatePct: noviceWinRate,
          noviceAvgDeaths,
        },
      });
    }

    // Candidate 2: Boss TTK pacing (target 20s..120s)
    if (paladinTtk < 20 || kingTtk < 20) {
      candidates.push({
        id: 'cand_boss_hp_pacing_boost',
        rank: 0,
        targetIssue: 'Boss TTK faster than 20s lower bound',
        rationale:
          'Increasing boss HP by ~18-25% extends multi-phase encounters so Phase 2 mechanics and stamina management shine across all policies.',
        proposedOverrides: {
          bosses: {
            crimson_paladin: { maxHp: 520 },
            ashen_king: { maxHp: 780 },
          },
        },
        expectedEffect: 'Shifts average boss TTK comfortably into 25s..65s range.',
        evidenceMetrics: {
          crimsonPaladinTtkMeanSec: paladinTtk,
          ashenKingTtkMeanSec: kingTtk,
        },
      });
    } else if (paladinTtk > 120 || kingTtk > 120) {
      candidates.push({
        id: 'cand_boss_hp_trim_and_recovery_window',
        rank: 0,
        targetIssue: 'Boss TTK exceeds 120s upper bound',
        rationale:
          'Trimming boss HP by ~12% reduces attrition fatigue on Conservative and Explorer runs.',
        proposedOverrides: {
          bosses: {
            crimson_paladin: { maxHp: 370 },
            ashen_king: { maxHp: 560 },
          },
        },
        expectedEffect: 'Brings average boss TTK below 100s.',
        evidenceMetrics: {
          crimsonPaladinTtkMeanSec: paladinTtk,
          ashenKingTtkMeanSec: kingTtk,
        },
      });
    } else {
      candidates.push({
        id: 'cand_boss_phase2_telegraph_clarity',
        rank: 0,
        targetIssue: 'Boss Phase 2 telegraph & counterplay pacing',
        rationale:
          'Testing +5% boss HP alongside 1.05x telegraph clarity gives players cleaner visual/audio reads in Phase 2.',
        proposedOverrides: {
          bosses: {
            crimson_paladin: { maxHp: 445, telegraphScale: 1.05 },
            ashen_king: { maxHp: 675, telegraphScale: 1.05 },
          },
        },
        expectedEffect: 'Preserves TTK within 20s..120s while rewarding deliberate parry/dodge timing.',
        evidenceMetrics: {
          crimsonPaladinTtkMeanSec: paladinTtk,
          ashenKingTtkMeanSec: kingTtk,
        },
      });
    }

    // Candidate 3: Stamina & Guard Break economy
    if (staminaDepletions > 12 || guardBreaks > 1.5) {
      candidates.push({
        id: 'cand_stamina_economy_relief',
        rank: 0,
        targetIssue: 'Elevated stamina depletion / guard break rate',
        rationale:
          'Reducing stamina regen delay by 4 ticks (24 -> 20) and block stamina cost (18 -> 15) rewards active shield defense.',
        proposedOverrides: {
          player: {
            staminaRegenDelayTicks: 20,
            staminaRegenPerSec: 42,
          },
          combat: {
            block: {
              blockStaminaPerHit: 15,
            },
          },
        },
        expectedEffect: 'Lowers guard break rate while maintaining punishment for reckless combo spam.',
        evidenceMetrics: {
          avgStaminaDepletions: staminaDepletions,
          avgGuardBreaks: guardBreaks,
        },
      });
    } else {
      candidates.push({
        id: 'cand_stamina_pressure_experiment',
        rank: 0,
        targetIssue: 'Stamina discipline differentiation',
        rationale:
          'Moderately increasing heavy attack stamina cost (28 -> 32) tests whether stamina reserve management separates Aggressive from Conservative builds.',
        proposedOverrides: {
          combat: {
            heavyAttack: { stamina: 32 },
          },
        },
        expectedEffect: 'Encourages deliberate light/heavy weave without penalizing traversal.',
        evidenceMetrics: {
          avgStaminaDepletions: staminaDepletions,
          avgGuardBreaks: guardBreaks,
          aggressiveWinRatePct: aggressiveWin,
        },
      });
    }

    // Candidate 4: Speedrunner / Traversal pacing if close to boundary
    if (speedrunnerDur > 210 || speedrunnerDur < 60) {
      candidates.push({
        id: 'cand_traversal_pace_tuning',
        rank: 0,
        targetIssue: 'Speedrunner completion duration pacing',
        rationale:
          'Adjusting Shadow Dash cooldown (36 -> 30) or base run speed slightly tunes traversal cadence toward the 60s..240s target band.',
        proposedOverrides: {
          combat: {
            shadowDash: { cooldown: 30 },
          },
        },
        expectedEffect: 'Improves backtrack & bridge traversal flow.',
        evidenceMetrics: {
          speedrunnerAvgDurationSec: speedrunnerDur,
        },
      });
    }

    // Sort priority: soft constraint failures first, then remaining candidates
    const failedSoftIds = new Set(
      invariants.softConstraints.filter((c) => !c.passed).map((c) => c.id),
    );
    candidates.sort((a, b) => {
      const aUrgent =
        (a.targetIssue.includes('Novice') && failedSoftIds.has('novice_win_rate_15_65')) ||
        (a.targetIssue.includes('Boss TTK') && failedSoftIds.has('avg_boss_ttk_20_120s')) ||
        (a.targetIssue.includes('Speedrunner') &&
          failedSoftIds.has('speedrunner_clear_time_60_240s'))
          ? 0
          : 1;
      const bUrgent =
        (b.targetIssue.includes('Novice') && failedSoftIds.has('novice_win_rate_15_65')) ||
        (b.targetIssue.includes('Boss TTK') && failedSoftIds.has('avg_boss_ttk_20_120s')) ||
        (b.targetIssue.includes('Speedrunner') &&
          failedSoftIds.has('speedrunner_clear_time_60_240s'))
          ? 0
          : 1;
      return aUrgent - bUrgent;
    });

    candidates.forEach((c, idx) => {
      c.rank = idx + 1;
    });

    return {
      generatedAtIso: new Date().toISOString(),
      readOnlyNotice:
        'AI Game Balancer is strictly read-only. Candidates are proposed for offline evaluation and NEVER overwrite src/core/config/balance.ts automatically.',
      baselineCompletionRatePct: oracle.metrics.completionRatePct.mean,
      candidates,
    };
  }
}
