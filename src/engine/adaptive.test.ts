// src/engine/adaptive.test.ts
import { describe, expect, it } from "vitest";
import {
  AdaptiveEngine,
  type AdaptiveRules,
  type BlockDecision,
} from "./adaptive";
import { TRAINING } from "../config";

// Small block size keeps the tests short. The real value lives in config.ts.
const baseRules: AdaptiveRules = {
  minLevel: 1,
  maxLevel: 8,
  blockSize: 10,
  advanceAccuracy: 0.8,
  maintainAccuracy: 0.6,
  maxMedianRtMs: null,
  sessionTrialCap: 100,
  maxLevelTrialCap: 30,
};

function make(
  overrides: Partial<AdaptiveRules> = {},
  startLevel = 4,
): AdaptiveEngine {
  return new AdaptiveEngine({ ...baseRules, ...overrides }, startLevel);
}

/**
 * Record n trials: the first `correct` are right, the rest are wrong.
 * Returns the last block decision produced, or null if no block closed.
 */
function feed(
  engine: AdaptiveEngine,
  n: number,
  correct: number,
  rtMs = 500,
): BlockDecision | null {
  let last: BlockDecision | null = null;
  for (let i = 0; i < n; i++) {
    const d = engine.record(i < correct, rtMs);
    if (d !== null) last = d;
  }
  return last;
}

describe("AdaptiveEngine block decisions", () => {
  it("returns null until the block is full, then a decision", () => {
    const e = make();
    expect(feed(e, 9, 9)).toBeNull();
    const d = e.record(true, 500);
    expect(d).not.toBeNull();
    expect(d?.blockIndex).toBe(0);
    expect(d?.trials).toBe(10);
  });

  it("advances at exactly 80% correct", () => {
    const e = make();
    const d = feed(e, 10, 8);
    expect(d?.action).toBe("advance");
    expect(d?.levelPlayed).toBe(4);
    expect(d?.nextLevel).toBe(5);
    expect(d?.accuracy).toBeCloseTo(0.8, 10);
    expect(e.currentLevel).toBe(5);
  });

  it("maintains at 70% correct", () => {
    const e = make();
    const d = feed(e, 10, 7);
    expect(d?.action).toBe("maintain");
    expect(e.currentLevel).toBe(4);
  });

  it("maintains at exactly 60% correct", () => {
    const e = make();
    const d = feed(e, 10, 6);
    expect(d?.action).toBe("maintain");
    expect(e.currentLevel).toBe(4);
  });

  it("goes back a level below 60% correct", () => {
    const e = make();
    const d = feed(e, 10, 5);
    expect(d?.action).toBe("regress");
    expect(d?.nextLevel).toBe(3);
    expect(e.currentLevel).toBe(3);
  });

  it("cannot go below the lowest level", () => {
    const e = make({}, 1);
    const d = feed(e, 10, 0);
    expect(d?.action).toBe("maintain");
    expect(d?.nextLevel).toBe(1);
    expect(e.currentLevel).toBe(1);
  });

  it("stays at the top level when performing well", () => {
    const e = make({}, 8);
    const d = feed(e, 10, 10);
    expect(d?.action).toBe("maintain_max");
    expect(e.currentLevel).toBe(8);
  });

  it("never changes level in the middle of a block", () => {
    const e = make();
    feed(e, 5, 5);
    expect(e.currentLevel).toBe(4);
    expect(e.trialsInCurrentBlock).toBe(5);
  });
});

describe("AdaptiveEngine response time rule", () => {
  it("holds the child back when accuracy is high but median RT is too slow", () => {
    const e = make({ maxMedianRtMs: 1000 });
    const d = feed(e, 10, 10, 1500);
    expect(d?.action).toBe("maintain_slow");
    expect(d?.nextLevel).toBe(4);
    expect(d?.medianRtMs).toBe(1500);
  });

  it("advances when accuracy is high and median RT is fast enough", () => {
    const e = make({ maxMedianRtMs: 1000 });
    const d = feed(e, 10, 10, 800);
    expect(d?.action).toBe("advance");
  });

  it("ignores response time when maxMedianRtMs is null", () => {
    const e = make({ maxMedianRtMs: null });
    const d = feed(e, 10, 10, 5000);
    expect(d?.action).toBe("advance");
  });
});

describe("AdaptiveEngine caps", () => {
  it("stops at the session trial cap and refuses more answers", () => {
    const e = make({ sessionTrialCap: 20 }, 1);
    feed(e, 10, 10);
    expect(e.isComplete).toBe(false);
    feed(e, 10, 10);
    expect(e.isComplete).toBe(true);
    expect(e.reasonStopped).toBe("session_cap");
    expect(e.totalTrials).toBe(20);
    expect(() => e.record(true, 500)).toThrow();
  });

  it("stops at the Level 8 trial cap", () => {
    const e = make({ maxLevelTrialCap: 20 }, 8);
    feed(e, 10, 10);
    expect(e.isComplete).toBe(false);
    feed(e, 10, 10);
    expect(e.isComplete).toBe(true);
    expect(e.reasonStopped).toBe("max_level_cap");
    expect(e.totalTrials).toBe(20);
  });

  it("reports the session cap when both caps are reached together", () => {
    const e = make({ sessionTrialCap: 20, maxLevelTrialCap: 20 }, 8);
    feed(e, 20, 20);
    expect(e.reasonStopped).toBe("session_cap");
  });

  it("gives no decision for a block cut short by a cap", () => {
    const e = make({ sessionTrialCap: 15 }, 4);
    feed(e, 15, 15);
    expect(e.isComplete).toBe(true);
    expect(e.history).toHaveLength(1);
    expect(e.totalTrials).toBe(15);
    expect(e.trialsInCurrentBlock).toBe(5);
  });

  it("climbs from level 3 to 8, then stops at the Level 8 cap", () => {
    const e = make({ maxLevelTrialCap: 30, sessionTrialCap: 100 }, 3);
    while (!e.isComplete) {
      e.record(true, 500);
    }
    // 5 blocks to climb (levels 3..7) = 50 trials, then 30 trials at level 8.
    expect(e.totalTrials).toBe(80);
    expect(e.reasonStopped).toBe("max_level_cap");
    expect(e.currentLevel).toBe(8);
    const actions = e.history.map((d) => d.action);
    expect(actions).toEqual([
      "advance",
      "advance",
      "advance",
      "advance",
      "advance",
      "maintain_max",
      "maintain_max",
      "maintain_max",
    ]);
  });
});

describe("AdaptiveEngine input checks and validation", () => {
  it("rejects an invalid response time", () => {
    const e = make();
    expect(() => e.record(true, -1)).toThrow();
    expect(() => e.record(true, Number.NaN)).toThrow();
  });

  it("history returns copies that cannot change the engine", () => {
    const e = make();
    feed(e, 10, 10);
    const h = e.history;
    h[0].nextLevel = 99;
    expect(e.history[0].nextLevel).toBe(5);
  });

  it("rejects bad rules and a bad start level", () => {
    expect(() => make({ blockSize: 0 })).toThrow();
    expect(() => make({ maintainAccuracy: 0.9 })).toThrow();
    expect(() => make({ maxMedianRtMs: 0 })).toThrow();
    expect(() => make({}, 9)).toThrow();
    expect(() => make({}, 0)).toThrow();
  });

  it("accepts TRAINING.rules from config.ts as it is", () => {
    const e = new AdaptiveEngine(TRAINING.rules, 1);
    expect(e.currentLevel).toBe(1);
    expect(e.isComplete).toBe(false);
  });
});