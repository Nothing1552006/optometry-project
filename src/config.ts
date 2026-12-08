// src/config.ts
// Every tunable number in the app lives here. Nothing else hardcodes settings.
// Contrast values are fractions (0.80 = 80%).
//
// Items marked "NOT CONFIRMED" are my defaults. The optometrist has not
// signed these off. Change them here and nothing else needs editing.

// ---------------------------------------------------------------------------
// Pilot / test mode
// ---------------------------------------------------------------------------
// No participant data may be collected before ethics approval.
// While true, the app must show a "TEST MODE" banner and mark all saved data
// as test data. Set to false ONLY after ethics approval.
export const PILOT_MODE = true;

// ---------------------------------------------------------------------------
// Levels (from the chart: "Level-wise Stimulus Design")
// ---------------------------------------------------------------------------
// NOT CONFIRMED: Level 8 contrast. The chart says 10-15%, default is 12%.
export const LEVEL_8_CONTRAST = 0.12;

export interface LevelSpec {
  level: number;
  /** Spatial frequency in cycles per degree. */
  spatialFrequencyCpd: number;
  /** Michelson contrast, 0..1. */
  contrast: number;
}

export const LEVELS: readonly LevelSpec[] = [
  { level: 1, spatialFrequencyCpd: 1, contrast: 0.8 },
  { level: 2, spatialFrequencyCpd: 1, contrast: 0.6 },
  { level: 3, spatialFrequencyCpd: 2, contrast: 0.6 },
  { level: 4, spatialFrequencyCpd: 2, contrast: 0.4 },
  { level: 5, spatialFrequencyCpd: 4, contrast: 0.4 },
  { level: 6, spatialFrequencyCpd: 4, contrast: 0.25 },
  { level: 7, spatialFrequencyCpd: 8, contrast: 0.25 },
  { level: 8, spatialFrequencyCpd: 8, contrast: LEVEL_8_CONTRAST },
];

export const MIN_LEVEL = LEVELS[0].level;
export const MAX_LEVEL = LEVELS[LEVELS.length - 1].level;

// ---------------------------------------------------------------------------
// Stimulus (from the chart: "Gabor Stimulus Parameters")
// ---------------------------------------------------------------------------
export const STIMULUS = {
  /** The four orientations (degrees). One answer button per orientation. */
  orientationsDeg: [0, 45, 90, 135] as readonly number[],
  /** Patch diameter in degrees of visual angle. Chart range: 1 to 5. */
  sizeDeg: 3,
  /** Distance from fixation in degrees. 0 = central. */
  eccentricityDeg: 0,
  /** Gaussian envelope sigma as a fraction of sizeDeg. */
  envelopeSigmaFraction: 0.2,
  /** Grating phase in degrees. */
  phaseDeg: 0,
  /** Presentation time in ms. Chart range: 100 to 500. */
  durationMs: 300,
  /** Background luminance, 0..1. 0.5 = mid-grey. */
  backgroundLuminance: 0.5,
  /** Gamma used for gamma-correct rendering in the shader. */
  gamma: 2.2,
} as const;

// NOT CONFIRMED: which arrow key means which orientation. Turn on the
// on-screen buttons with the same order. Clockwise from "up".
// Used when POSITION_TASK.answerTask is "orientation".
export const RESPONSE_KEYS: Readonly<Record<number, string>> = {
  0: "ArrowUp",
  45: "ArrowRight",
  90: "ArrowDown",
  135: "ArrowLeft",
};

// ---------------------------------------------------------------------------
// Position task (NEW): patch appears at top, right, bottom or left
// ---------------------------------------------------------------------------
export type AnswerTask = "orientation" | "position";

export interface PatchPosition {
  name: "top" | "right" | "bottom" | "left";
  /** Horizontal direction: +1 right, -1 left, 0 none. */
  xSign: -1 | 0 | 1;
  /** Vertical direction: +1 up, -1 down, 0 none. */
  ySign: -1 | 0 | 1;
  /** Arrow key that answers this position. */
  key: string;
}

export const POSITION_TASK = {
  /** NOT CONFIRMED: what the child reports.
   *  "position"    = where the patch appeared (top / right / bottom / left).
   *  "orientation" = which way the stripes tilt (the chart's task).
   *  Ask the optometrist: these are different tests. */
  answerTask: "position" as AnswerTask,
  /** NOT CONFIRMED: distance of the patch centre from the fixation cross,
   *  in degrees. With sizeDeg 3 the patch then spans 1.5 to 4.5 degrees from
   *  the cross. Chart eccentricity is "Central / Peripheral". */
  distanceDeg: 3,
  /** The four positions and their arrow keys. */
  positions: [
    { name: "top", xSign: 0, ySign: 1, key: "ArrowUp" },
    { name: "right", xSign: 1, ySign: 0, key: "ArrowRight" },
    { name: "bottom", xSign: 0, ySign: -1, key: "ArrowDown" },
    { name: "left", xSign: -1, ySign: 0, key: "ArrowLeft" },
  ] as readonly PatchPosition[],
} as const;

// ---------------------------------------------------------------------------
// Diagnostic module (Level 1 to 8, 40 adaptive trials)
// ---------------------------------------------------------------------------
export const DIAGNOSTIC = {
  startLevel: 1,
  totalTrials: 40,
  staircase: {
    // NOT CONFIRMED: the chart shows 1-up/1-down (settles near 50% correct).
    // With 4 choices, chance is 25%, so the default is 2-down/1-up
    // (settles near 71% correct).
    //   2-down/1-up : correctsToMakeHarder 2, incorrectsToMakeEasier 1
    //   1-up/1-down : correctsToMakeHarder 1, incorrectsToMakeEasier 1
    correctsToMakeHarder: 2,
    incorrectsToMakeEasier: 1,
  },
  /** Threshold = mean level of the last N reversals (fewer if fewer exist). */
  thresholdLastReversals: 6,
} as const;

// ---------------------------------------------------------------------------
// Therapeutic module (2 weeks)
// ---------------------------------------------------------------------------
export const TRAINING = {
  /** Length of the therapeutic module in days. */
  durationDays: 14,
  /** Child-friendly cap: sessions should stay under this many minutes. */
  maxSessionMinutes: 10,

  /** Training 1 (controlled exposure): trials shown at each level 1 -> 8.
   *  NOT CONFIRMED. 8 levels x 10 = 80, which fits inside the session cap. */
  training1TrialsPerLevel: 10,

  /** Training 2 (neuroadaptive) rules. These are exactly the fields of
   *  AdaptiveRules in src/engine/adaptive.ts. */
  rules: {
    minLevel: MIN_LEVEL,
    maxLevel: MAX_LEVEL,
    /** NOT CONFIRMED: trials per block. Accuracy is judged per block. */
    blockSize: 20,
    /** At or above this accuracy: next level (chart: 80%). */
    advanceAccuracy: 0.8,
    /** At or above this: stay. Below: previous level (chart: 60%). */
    maintainAccuracy: 0.6,
    /** "Acceptable response time" is not defined in the chart.
     *  null = ignore response time until the optometrist gives a number. */
    maxMedianRtMs: null as number | null,
    /** Max trials in one session, so a session always ends. */
    sessionTrialCap: 100,
    /** Max trials at Level 8 in one session (maintenance cap).
     *  NOT CONFIRMED. Keep it a multiple of blockSize. */
    maxLevelTrialCap: 40,
  },
} as const;

// ---------------------------------------------------------------------------
// Display and calibration
// ---------------------------------------------------------------------------
// Defaults for the calibration step. The researcher overwrites these with the
// real screen measurements. Pixels per degree is computed from them.
export const DISPLAY = {
  defaultScreenWidthCm: 34,
  defaultScreenWidthPx: 1920,
  defaultViewingDistanceCm: 57,
  /** Sanity limits for calibration input. */
  minViewingDistanceCm: 30,
  maxViewingDistanceCm: 150,
  /** Timing check: warn if measured presentation differs from requested by
   *  more than this many ms. */
  maxDurationErrorMs: 20,
  /** Warn at calibration if the finest grating (Level 8) has fewer
   *  pixels per cycle than this: the grating would render coarsely.
   *  NOT CONFIRMED. */
  minPixelsPerCycle: 4,
  /** Number of animation frames used to measure the screen's refresh
   *  rate before a session. Presentation is counted in frames, so the
   *  requested duration is converted using this measured rate. */
  refreshEstimateFrames: 30,
} as const;

// ---------------------------------------------------------------------------
// Presentation sequence
// ---------------------------------------------------------------------------
export const PRESENTATION = {
  /** Fixation cross shown before each patch, in ms. NOT CONFIRMED. */
  fixationDurationMs: 500,
  /** Fixation cross size in degrees of visual angle. NOT CONFIRMED. */
  fixationSizeDeg: 0.4,
} as const;

// ---------------------------------------------------------------------------
// Follow-up schedule (days from baseline)
// ---------------------------------------------------------------------------
export const FOLLOW_UP = {
  /** Clinical visits: Day 0, Day 14 (post-training), 1 month, 2 months. */
  visitDays: [0, 14, 30, 60] as readonly number[],
} as const;
// ---------------------------------------------------------------------------
// Diagnostic run (practice trials, pacing, version)
// ---------------------------------------------------------------------------
export const APP_VERSION = "0.1.0-pilot";

export const DIAGNOSTIC_RUN = {
  /** Warm-up trials before the scored staircase. Saved but not scored.
   *  NOT CONFIRMED (the reference app uses 4). */
  practiceTrials: 4,
  /** Level used for practice trials (the easiest). */
  practiceLevel: MIN_LEVEL,
  /** Pause between an answer and the next trial, in ms. */
  gapBetweenTrialsMs: 600,
} as const;

// ---------------------------------------------------------------------------
// Training run pacing
// ---------------------------------------------------------------------------
export const TRAINING_RUN = {
  /** Pause between an answer and the next trial, in ms. */
  gapBetweenTrialsMs: 600,
} as const;
