// src/engine/staircase.ts
// Adaptive staircase for the diagnostic module. Pure logic: no UI, no timers,
// no randomness.
//
// Higher level = harder. "Make harder" means level + 1, "make easier" means
// level - 1. The staircase never leaves minLevel..maxLevel.

/** All tunable numbers. The caller fills these from src/config.ts. */
export interface StaircaseRules {
  minLevel: number;
  maxLevel: number;
  startLevel: number;
  /** Total trials in the diagnostic (chart: 40). */
  totalTrials: number;
  /** Consecutive correct answers needed to go up a level.
   *  2 = 2-down/1-up, 1 = 1-up/1-down. */
  correctsToMakeHarder: number;
  /** Consecutive wrong answers needed to go down a level (normally 1). */
  incorrectsToMakeEasier: number;
  /** Threshold = mean level of the last N reversals (fewer if fewer exist). */
  thresholdLastReversals: number;
}

export interface StaircaseTrial {
  /** 0-based trial number. */
  trialIndex: number;
  level: number;
  correct: boolean;
  responseTimeMs: number;
}

export interface StaircaseSummary {
  trials: number;
  /** Fraction correct, 0..1. */
  accuracy: number;
  medianRtMs: number;
  meanRtMs: number;
  /** Highest level at which the child answered at least once correctly.
   *  0 if the child never answered correctly. */
  bestLevel: number;
  /** Mean level of the last N reversals. If there were no reversals, the
   *  mean level over all trials (see thresholdSource). */
  threshold: number;
  thresholdSource: "reversals" | "mean_level_fallback";
  reversalCount: number;
  /** Levels at which reversals happened, in order. */
  reversalLevels: number[];
  /** Level the staircase would present next (where it ended up). */
  finalLevel: number;
  /** threshold rounded and clamped to a whole level. Use this as the
   *  starting level for Training 2. */
  baselineLevel: number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function mean(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function validateRules(r: StaircaseRules): void {
  const fail = (msg: string): never => {
    throw new Error(`Invalid StaircaseRules: ${msg}`);
  };
  if (!Number.isInteger(r.minLevel) || !Number.isInteger(r.maxLevel)) {
    fail("minLevel and maxLevel must be integers");
  }
  if (r.minLevel >= r.maxLevel) fail("minLevel must be below maxLevel");
  if (
    !Number.isInteger(r.startLevel) ||
    r.startLevel < r.minLevel ||
    r.startLevel > r.maxLevel
  ) {
    fail("startLevel must be an integer within minLevel..maxLevel");
  }
  if (!Number.isInteger(r.totalTrials) || r.totalTrials < 1) {
    fail("totalTrials must be a positive integer");
  }
  if (!Number.isInteger(r.correctsToMakeHarder) || r.correctsToMakeHarder < 1) {
    fail("correctsToMakeHarder must be a positive integer");
  }
  if (
    !Number.isInteger(r.incorrectsToMakeEasier) ||
    r.incorrectsToMakeEasier < 1
  ) {
    fail("incorrectsToMakeEasier must be a positive integer");
  }
  if (
    !Number.isInteger(r.thresholdLastReversals) ||
    r.thresholdLastReversals < 1
  ) {
    fail("thresholdLastReversals must be a positive integer");
  }
}

export class Staircase {
  private readonly rules: StaircaseRules;
  private level: number;
  private trials: StaircaseTrial[] = [];
  private correctRun = 0;
  private incorrectRun = 0;
  /** Direction of the last actual level change: +1 harder, -1 easier. */
  private lastDirection: 1 | -1 | null = null;
  private reversals: number[] = [];

  constructor(rules: StaircaseRules) {
    validateRules(rules);
    this.rules = { ...rules };
    this.level = rules.startLevel;
  }

  /** Level to present for the next trial. */
  get currentLevel(): number {
    return this.level;
  }

  /** True once totalTrials answers have been recorded. */
  get isComplete(): boolean {
    return this.trials.length >= this.rules.totalTrials;
  }

  get trialCount(): number {
    return this.trials.length;
  }

  /** Copy of every trial recorded so far. */
  get history(): StaircaseTrial[] {
    return this.trials.map((t) => ({ ...t }));
  }

  /**
   * Record one answered trial and update the level for the next one.
   * Throws if called after the staircase is complete.
   */
  record(correct: boolean, responseTimeMs: number): void {
    if (this.isComplete) {
      throw new Error("Staircase: already complete, cannot record");
    }
    if (!Number.isFinite(responseTimeMs) || responseTimeMs < 0) {
      throw new Error("Staircase: responseTimeMs must be a number >= 0");
    }

    const levelPlayed = this.level;
    this.trials.push({
      trialIndex: this.trials.length,
      level: levelPlayed,
      correct,
      responseTimeMs,
    });

    if (correct) {
      this.correctRun += 1;
      this.incorrectRun = 0;
      if (this.correctRun >= this.rules.correctsToMakeHarder) {
        this.correctRun = 0;
        this.move(1, levelPlayed);
      }
    } else {
      this.incorrectRun += 1;
      this.correctRun = 0;
      if (this.incorrectRun >= this.rules.incorrectsToMakeEasier) {
        this.incorrectRun = 0;
        this.move(-1, levelPlayed);
      }
    }
  }

  /**
   * Change level by one step in the given direction. A reversal is counted
   * when the direction differs from the previous actual move; it is recorded
   * at the level where the child was when the direction flipped.
   * At a boundary the level cannot move, so nothing changes and no reversal
   * is counted.
   */
  private move(direction: 1 | -1, levelPlayed: number): void {
    const target = levelPlayed + direction;
    if (target < this.rules.minLevel || target > this.rules.maxLevel) {
      return;
    }
    if (this.lastDirection !== null && this.lastDirection !== direction) {
      this.reversals.push(levelPlayed);
    }
    this.lastDirection = direction;
    this.level = target;
  }

  /** Results of the diagnostic. Throws if no trial has been recorded. */
  summary(): StaircaseSummary {
    if (this.trials.length === 0) {
      throw new Error("Staircase: no trials recorded, nothing to summarise");
    }

    const n = this.trials.length;
    const rts = this.trials.map((t) => t.responseTimeMs);
    const correctTrials = this.trials.filter((t) => t.correct);
    const bestLevel =
      correctTrials.length === 0
        ? 0
        : Math.max(...correctTrials.map((t) => t.level));

    let threshold: number;
    let thresholdSource: StaircaseSummary["thresholdSource"];
    if (this.reversals.length > 0) {
      const lastN = this.reversals.slice(-this.rules.thresholdLastReversals);
      threshold = mean(lastN);
      thresholdSource = "reversals";
    } else {
      threshold = mean(this.trials.map((t) => t.level));
      thresholdSource = "mean_level_fallback";
    }

    const baselineLevel = Math.min(
      this.rules.maxLevel,
      Math.max(this.rules.minLevel, Math.round(threshold)),
    );

    return {
      trials: n,
      accuracy: correctTrials.length / n,
      medianRtMs: median(rts),
      meanRtMs: mean(rts),
      bestLevel,
      threshold,
      thresholdSource,
      reversalCount: this.reversals.length,
      reversalLevels: [...this.reversals],
      finalLevel: this.level,
      baselineLevel,
    };
  }
}