// src/engine/adaptive.ts
// Block-based adaptive engine for the therapeutic module (Training 2 and
// Level 8 maintenance). Pure logic: no UI, no timers, no randomness.
//
// Training 1 (controlled exposure, Levels 1 -> 8) is NOT adaptive and does
// not use this engine.

/** All tunable numbers. The caller fills these from TRAINING.rules in src/config.ts. */
export interface AdaptiveRules {
  /** Lowest level (chart: 1). */
  minLevel: number;
  /** Highest level (chart: 8). */
  maxLevel: number;
  /** Trials per block. Accuracy is judged per block, never per trial. */
  blockSize: number;
  /** Accuracy (0..1) at or above which the child may advance. */
  advanceAccuracy: number;
  /** Accuracy (0..1) at or above which the child stays. Below this: go back. */
  maintainAccuracy: number;
  /**
   * Maximum acceptable median response time (ms) for advancing.
   * Use null to ignore response time.
   */
  maxMedianRtMs: number | null;
  /** Hard cap on trials in one session, so a session always ends. */
  sessionTrialCap: number;
  /** Cap on trials spent at maxLevel in one session (maintenance cap). */
  maxLevelTrialCap: number;
}

export type BlockAction =
  | "advance" // moved up one level
  | "maintain" // stayed (accuracy in the middle band)
  | "maintain_slow" // accuracy was high enough but response time too slow
  | "maintain_max" // at max level and performing well: keep repeating it
  | "regress"; // moved down one level

export interface BlockDecision {
  /** 0-based block number within this session. */
  blockIndex: number;
  levelPlayed: number;
  nextLevel: number;
  action: BlockAction;
  accuracy: number;
  medianRtMs: number;
  trials: number;
}

export type StopReason = "session_cap" | "max_level_cap";

interface TrialRecord {
  correct: boolean;
  responseTimeMs: number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function validateRules(r: AdaptiveRules): void {
  const fail = (msg: string): never => {
    throw new Error(`Invalid AdaptiveRules: ${msg}`);
  };
  if (!Number.isInteger(r.minLevel) || !Number.isInteger(r.maxLevel)) {
    fail("minLevel and maxLevel must be integers");
  }
  if (r.minLevel >= r.maxLevel) fail("minLevel must be below maxLevel");
  if (!Number.isInteger(r.blockSize) || r.blockSize < 1) {
    fail("blockSize must be a positive integer");
  }
  if (r.advanceAccuracy < 0 || r.advanceAccuracy > 1) {
    fail("advanceAccuracy must be between 0 and 1");
  }
  if (r.maintainAccuracy < 0 || r.maintainAccuracy > 1) {
    fail("maintainAccuracy must be between 0 and 1");
  }
  if (r.maintainAccuracy > r.advanceAccuracy) {
    fail("maintainAccuracy must not exceed advanceAccuracy");
  }
  if (r.maxMedianRtMs !== null && r.maxMedianRtMs <= 0) {
    fail("maxMedianRtMs must be positive or null");
  }
  if (!Number.isInteger(r.sessionTrialCap) || r.sessionTrialCap < 1) {
    fail("sessionTrialCap must be a positive integer");
  }
  if (!Number.isInteger(r.maxLevelTrialCap) || r.maxLevelTrialCap < 1) {
    fail("maxLevelTrialCap must be a positive integer");
  }
}

export class AdaptiveEngine {
  private readonly rules: AdaptiveRules;
  private level: number;
  private block: TrialRecord[] = [];
  private decisions: BlockDecision[] = [];
  private sessionTrials = 0;
  private maxLevelTrials = 0;
  private stopReason: StopReason | null = null;

  /**
   * @param rules      TRAINING.rules from src/config.ts
   * @param startLevel level to start at (the child's diagnostic baseline)
   */
  constructor(rules: AdaptiveRules, startLevel: number) {
    validateRules(rules);
    if (
      !Number.isInteger(startLevel) ||
      startLevel < rules.minLevel ||
      startLevel > rules.maxLevel
    ) {
      throw new Error(
        `startLevel ${startLevel} is outside ${rules.minLevel}..${rules.maxLevel}`,
      );
    }
    this.rules = { ...rules };
    this.level = startLevel;
  }

  /** Level to present for the next trial. */
  get currentLevel(): number {
    return this.level;
  }

  /** True once a session cap has been reached. No more trials allowed. */
  get isComplete(): boolean {
    return this.stopReason !== null;
  }

  get reasonStopped(): StopReason | null {
    return this.stopReason;
  }

  get totalTrials(): number {
    return this.sessionTrials;
  }

  /** Trials answered in the current, unfinished block. */
  get trialsInCurrentBlock(): number {
    return this.block.length;
  }

  /** Copy of all block decisions so far. */
  get history(): BlockDecision[] {
    return this.decisions.map((d) => ({ ...d }));
  }

  /**
   * Record one answered trial.
   * Returns a BlockDecision when this trial completes a block, otherwise null.
   * Throws if called after the session is complete.
   */
  record(correct: boolean, responseTimeMs: number): BlockDecision | null {
    if (this.isComplete) {
      throw new Error("AdaptiveEngine: session is complete, cannot record");
    }
    if (!Number.isFinite(responseTimeMs) || responseTimeMs < 0) {
      throw new Error("AdaptiveEngine: responseTimeMs must be a number >= 0");
    }

    this.block.push({ correct, responseTimeMs });
    this.sessionTrials += 1;
    if (this.level === this.rules.maxLevel) this.maxLevelTrials += 1;

    let decision: BlockDecision | null = null;
    if (this.block.length === this.rules.blockSize) {
      decision = this.closeBlock();
    }

    this.checkCaps();
    return decision;
  }

  private closeBlock(): BlockDecision {
    const trials = this.block.length;
    const correctCount = this.block.filter((t) => t.correct).length;
    const accuracy = correctCount / trials;
    const medianRtMs = median(this.block.map((t) => t.responseTimeMs));
    const levelPlayed = this.level;
    const { minLevel, maxLevel } = this.rules;

    const rtOk =
      this.rules.maxMedianRtMs === null ||
      medianRtMs <= this.rules.maxMedianRtMs;

    let action: BlockAction;
    let nextLevel = levelPlayed;

    if (accuracy >= this.rules.advanceAccuracy) {
      if (!rtOk) {
        action = "maintain_slow";
      } else if (levelPlayed >= maxLevel) {
        action = "maintain_max";
      } else {
        action = "advance";
        nextLevel = levelPlayed + 1;
      }
    } else if (accuracy >= this.rules.maintainAccuracy) {
      action = "maintain";
    } else if (levelPlayed > minLevel) {
      action = "regress";
      nextLevel = levelPlayed - 1;
    } else {
      // Already at the lowest level: nowhere lower to go.
      action = "maintain";
    }

    const decision: BlockDecision = {
      blockIndex: this.decisions.length,
      levelPlayed,
      nextLevel,
      action,
      accuracy,
      medianRtMs,
      trials,
    };

    this.decisions.push(decision);
    this.level = nextLevel;
    this.block = [];
    return decision;
  }

  private checkCaps(): void {
    if (this.sessionTrials >= this.rules.sessionTrialCap) {
      this.stopReason = "session_cap";
    } else if (this.maxLevelTrials >= this.rules.maxLevelTrialCap) {
      this.stopReason = "max_level_cap";
    }
  }
}