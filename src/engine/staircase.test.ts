// src/engine/staircase.test.ts
import { describe, expect, it } from "vitest";
import { Staircase, type StaircaseRules } from "./staircase";

const baseRules: StaircaseRules = {
  minLevel: 1,
  maxLevel: 8,
  startLevel: 1,
  totalTrials: 40,
  correctsToMakeHarder: 2, // 2-down/1-up
  incorrectsToMakeEasier: 1,
  thresholdLastReversals: 6,
};

function make(overrides: Partial<StaircaseRules> = {}): Staircase {
  return new Staircase({ ...baseRules, ...overrides });
}

describe("Staircase movement", () => {
  it("starts at the start level", () => {
    expect(make({ startLevel: 3 }).currentLevel).toBe(3);
  });

  it("2-down/1-up: one correct stays, two correct in a row go up", () => {
    const s = make({ startLevel: 1 });
    s.record(true, 500);
    expect(s.currentLevel).toBe(1);
    s.record(true, 500);
    expect(s.currentLevel).toBe(2);
  });

  it("one wrong answer goes down a level", () => {
    const s = make({ startLevel: 4 });
    s.record(false, 500);
    expect(s.currentLevel).toBe(3);
  });

  it("a wrong answer resets the correct streak", () => {
    const s = make({ startLevel: 4 });
    s.record(true, 500); // streak 1
    s.record(false, 500); // down to 3, streak reset
    s.record(true, 500); // streak 1 again
    expect(s.currentLevel).toBe(3);
    s.record(true, 500); // streak 2 -> up
    expect(s.currentLevel).toBe(4);
  });

  it("1-up/1-down: one correct goes up when configured", () => {
    const s = make({ startLevel: 1, correctsToMakeHarder: 1 });
    s.record(true, 500);
    expect(s.currentLevel).toBe(2);
  });

  it("never goes below the minimum level", () => {
    const s = make({ startLevel: 1 });
    s.record(false, 500);
    expect(s.currentLevel).toBe(1);
    expect(s.summary().reversalCount).toBe(0);
  });

  it("never goes above the maximum level", () => {
    const s = make({ startLevel: 8 });
    s.record(true, 500);
    s.record(true, 500);
    expect(s.currentLevel).toBe(8);
    expect(s.summary().reversalCount).toBe(0);
  });
});

describe("Staircase completion and input checks", () => {
  it("is complete after totalTrials and then refuses more answers", () => {
    const s = make({ totalTrials: 3, startLevel: 4 });
    expect(s.isComplete).toBe(false);
    s.record(true, 500);
    s.record(true, 500);
    s.record(true, 500);
    expect(s.isComplete).toBe(true);
    expect(s.trialCount).toBe(3);
    expect(() => s.record(true, 500)).toThrow();
  });

  it("rejects an invalid response time", () => {
    const s = make();
    expect(() => s.record(true, -1)).toThrow();
    expect(() => s.record(true, Number.NaN)).toThrow();
  });

  it("history records the level that was played, as copies", () => {
    const s = make({ startLevel: 1 });
    s.record(true, 100);
    s.record(true, 200);
    const h = s.history;
    expect(h[0].level).toBe(1);
    expect(h[1].level).toBe(1); // level shown for trial 2, before the move
    expect(h[0].trialIndex).toBe(0);
    expect(h[1].trialIndex).toBe(1);
    expect(s.currentLevel).toBe(2);
    h[0].level = 99;
    expect(s.history[0].level).toBe(1);
  });
});

describe("Staircase reversals and threshold", () => {
  it("counts a reversal each time the direction flips", () => {
    const s = make({ correctsToMakeHarder: 1, startLevel: 4, totalTrials: 10 });
    s.record(true, 500); // 4 -> 5 (first move, no reversal)
    s.record(false, 500); // 5 -> 4 (reversal at 5)
    s.record(true, 500); // 4 -> 5 (reversal at 4)
    s.record(false, 500); // 5 -> 4 (reversal at 5)
    const sum = s.summary();
    expect(sum.reversalCount).toBe(3);
    expect(sum.reversalLevels).toEqual([5, 4, 5]);
  });

  it("threshold is the mean of the last N reversals", () => {
    const s = make({
      correctsToMakeHarder: 1,
      startLevel: 4,
      totalTrials: 10,
      thresholdLastReversals: 2,
    });
    s.record(true, 500);
    s.record(false, 500);
    s.record(true, 500);
    s.record(false, 500);
    const sum = s.summary();
    expect(sum.thresholdSource).toBe("reversals");
    expect(sum.threshold).toBeCloseTo(4.5, 10); // mean of [4, 5]
    expect(sum.baselineLevel).toBe(5);
  });

  it("falls back to the mean level when there are no reversals", () => {
    const s = make({ startLevel: 1, totalTrials: 10 });
    s.record(true, 500); // played 1
    s.record(true, 500); // played 1 -> up
    s.record(true, 500); // played 2
    s.record(true, 500); // played 2 -> up
    const sum = s.summary();
    expect(sum.reversalCount).toBe(0);
    expect(sum.thresholdSource).toBe("mean_level_fallback");
    expect(sum.threshold).toBeCloseTo(1.5, 10);
    expect(sum.baselineLevel).toBe(2);
    expect(sum.bestLevel).toBe(2);
    expect(sum.finalLevel).toBe(3);
  });

  it("handles a child who never answers correctly", () => {
    const s = make({ startLevel: 1, totalTrials: 10 });
    for (let i = 0; i < 5; i++) s.record(false, 500);
    const sum = s.summary();
    expect(sum.bestLevel).toBe(0);
    expect(sum.accuracy).toBe(0);
    expect(sum.finalLevel).toBe(1);
    expect(sum.thresholdSource).toBe("mean_level_fallback");
    expect(sum.threshold).toBe(1);
    expect(sum.baselineLevel).toBe(1);
  });
});

describe("Staircase summary", () => {
  it("computes accuracy and response time statistics", () => {
    const s = make({ startLevel: 1, totalTrials: 10 });
    s.record(true, 100);
    s.record(false, 200);
    s.record(true, 300);
    s.record(true, 400);
    const sum = s.summary();
    expect(sum.trials).toBe(4);
    expect(sum.accuracy).toBeCloseTo(0.75, 10);
    expect(sum.medianRtMs).toBeCloseTo(250, 10);
    expect(sum.meanRtMs).toBeCloseTo(250, 10);
  });

  it("throws if there are no trials to summarise", () => {
    expect(() => make().summary()).toThrow();
  });

  it("settles around the child's true limit over 40 trials", () => {
    // Simulated child: always correct up to level 4, always wrong above it.
    const s = make({ startLevel: 1, totalTrials: 40 });
    while (!s.isComplete) {
      s.record(s.currentLevel <= 4, 600);
    }
    const sum = s.summary();
    expect(sum.trials).toBe(40);
    expect(sum.bestLevel).toBe(4);
    expect(sum.thresholdSource).toBe("reversals");
    expect(sum.reversalCount).toBeGreaterThan(0);
    expect(sum.threshold).toBeGreaterThanOrEqual(4);
    expect(sum.threshold).toBeLessThanOrEqual(5);
    expect(sum.finalLevel).toBeGreaterThanOrEqual(4);
    expect(sum.finalLevel).toBeLessThanOrEqual(5);
  });
});

describe("Staircase rule validation", () => {
  it("rejects bad rules", () => {
    expect(() => make({ startLevel: 9 })).toThrow();
    expect(() => make({ correctsToMakeHarder: 0 })).toThrow();
    expect(() => make({ minLevel: 8, maxLevel: 8, startLevel: 8 })).toThrow();
  });
});