// src/pages/Training.tsx
// Therapeutic module.
//  Training 1: controlled exposure, Levels 1 -> 8, fixed trials per level,
//              patch positions circulate (top, right, bottom, left).
//  Training 2: neuroadaptive, starts at the diagnostic baseline level and
//              uses the block rules in AdaptiveEngine (80% / 60%).
// Saves each session and trial locally (src/lib/store.ts).

import { useEffect, useRef, useState } from "react";
import { AdaptiveEngine } from "../engine/adaptive";
import {
  GaborCanvas,
  type GaborCanvasHandle,
  type PresentSpec,
  type PresentationResult,
  type RefreshEstimate,
} from "../gabor/GaborCanvas";
import {
  pixelsPerCycle,
  pixelsPerDegree,
  validateCalibration,
  type Calibration,
} from "../gabor/calibration";
import {
  APP_VERSION,
  DISPLAY,
  LEVELS,
  MAX_LEVEL,
  MIN_LEVEL,
  PILOT_MODE,
  POSITION_TASK,
  PRESENTATION,
  RESPONSE_KEYS,
  STIMULUS,
  TRAINING,
  TRAINING_RUN,
} from "../config";
import {
  addTrial,
  createSession,
  downloadText,
  finishSession,
  getCurrentPatient,
  getSettings,
  listSessions,
  saveSettings,
  trialsCsv,
  type NewTrial,
  type SessionEye,
} from "../lib/store";
import { Field, Stat } from "../ui";

type Mode = "training1" | "training2";
type Stage = "setup" | "measuring" | "running" | "break" | "done";

interface Press {
  value: string;
  ts: number;
}
interface Answer {
  result: PresentationResult;
  press: Press;
}
interface TrialOutcome {
  correct: boolean;
  responseTimeMs: number;
}
interface Choice {
  value: string;
  label: string;
  key: string;
}
interface BreakInfo {
  title: string;
  stars: number;
  note: string;
}
interface BlockLine {
  level: number;
  accuracy: number;
  action: string;
  nextLevel: number | null;
}
interface RunResult {
  mode: Mode;
  reason: string;
  trials: number;
  correct: number;
  startLevel: number;
  endLevel: number;
  medianRtMs: number;
  blocks: BlockLine[];
}

interface TrainingProps {
  onBack: () => void;
}

const EYE_OPTIONS: readonly { value: SessionEye; label: string }[] = [
  { value: "OD", label: "Right eye (OD)" },
  { value: "OS", label: "Left eye (OS)" },
  { value: "binocular", label: "Both eyes (binocular)" },
];

const MODE_OPTIONS: readonly { value: Mode; label: string }[] = [
  { value: "training2", label: "Training 2: adaptive (starts at baseline level)" },
  { value: "training1", label: "Training 1: controlled exposure (Levels 1 to 8)" },
];

const ARROW: Readonly<Record<string, string>> = {
  ArrowUp: "↑",
  ArrowRight: "→",
  ArrowDown: "↓",
  ArrowLeft: "←",
};

const IS_POSITION_TASK = POSITION_TASK.answerTask === "position";
const CHOICES: readonly Choice[] = IS_POSITION_TASK
  ? POSITION_TASK.positions.map((p) => ({ value: p.name, label: p.name, key: p.key }))
  : STIMULUS.orientationsDeg.map((o) => ({
      value: String(o),
      label: `${o} deg`,
      key: RESPONSE_KEYS[o],
    }));

const INSTRUCTION = IS_POSITION_TASK
  ? "Look at the + in the middle. Press the arrow key for where the patch appears."
  : "Look at the + in the middle. Press the arrow key for the stripe direction.";

const TRAINING1_TOTAL = (MAX_LEVEL - MIN_LEVEL + 1) * TRAINING.training1TrialsPerLevel;
const TIME_CAP_MS = TRAINING.maxSessionMinutes * 60_000;

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function starText(n: number): string {
  const full = Math.max(0, Math.min(5, n));
  return "★".repeat(full) + "☆".repeat(5 - full);
}

/** cycleIndex given: positions circulate in order. Otherwise random. */
function buildTrial(level: number, cycleIndex?: number): { spec: PresentSpec; shown: string } {
  const lvl = LEVELS.find((l) => l.level === level);
  if (lvl === undefined) throw new Error(`Unknown level ${level}`);
  if (IS_POSITION_TASK) {
    const positions = POSITION_TASK.positions;
    const pos =
      cycleIndex === undefined ? pick(positions) : positions[cycleIndex % positions.length];
    const d = POSITION_TASK.distanceDeg;
    return {
      spec: {
        orientationDeg: pick(STIMULUS.orientationsDeg),
        spatialFrequencyCpd: lvl.spatialFrequencyCpd,
        contrast: lvl.contrast,
        eccentricityDeg: pos.xSign * d,
        eccentricityYDeg: pos.ySign * d,
      },
      shown: pos.name,
    };
  }
  const orientations = STIMULUS.orientationsDeg;
  const orientation =
    cycleIndex === undefined ? pick(orientations) : orientations[cycleIndex % orientations.length];
  return {
    spec: {
      orientationDeg: orientation,
      spatialFrequencyCpd: lvl.spatialFrequencyCpd,
      contrast: lvl.contrast,
      eccentricityDeg: STIMULUS.eccentricityDeg,
      eccentricityYDeg: 0,
    },
    shown: String(orientation),
  };
}

/** Latest completed baseline diagnostic for this patient, if any. */
function latestBaseline(patientId: string): { level: number; eye: SessionEye } | null {
  const done = listSessions(patientId)
    .filter(
      (s) =>
        s.training_type === "diagnostic" &&
        s.phase === "baseline" &&
        s.stop_reason === "completed",
    )
    .sort((a, b) => b.started_at.localeCompare(a.started_at));
  const last = done[0];
  if (last === undefined) return null;
  const raw = last.config_snapshot?.["result"];
  if (typeof raw !== "object" || raw === null) return null;
  const level = (raw as Record<string, unknown>)["baselineLevel"];
  if (typeof level !== "number") return null;
  return { level, eye: last.eye };
}

function KeyHints() {
  return (
    <div className="keys">
      {CHOICES.map((c) => (
        <div className="key" key={c.value}>
          <span>{ARROW[c.key] ?? c.key}</span>
          {c.label}
        </div>
      ))}
    </div>
  );
}

export default function Training({ onBack }: TrainingProps) {
  const canvasRef = useRef<GaborCanvasHandle>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const collectRef = useRef<((value: string, ts: number) => void) | null>(null);
  const cancelWaitRef = useRef<(() => void) | null>(null);
  const breakResolveRef = useRef<((go: boolean) => void) | null>(null);
  const stopRef = useRef(false);

  const [participant] = useState(() => getCurrentPatient());
  const [baseline] = useState(() =>
    participant === null ? null : latestBaseline(participant.id),
  );
  const sessionsDone =
    participant === null
      ? 0
      : listSessions(participant.id).filter(
          (s) => s.training_type === "training1" || s.training_type === "training2",
        ).length;

  const [mode, setMode] = useState<Mode>("training2");
  const [startLevel, setStartLevel] = useState(String(baseline?.level ?? MIN_LEVEL));
  const [eye, setEye] = useState<SessionEye | "">(baseline?.eye ?? "");
  const [widthCm, setWidthCm] = useState(
    () => getSettings()?.widthCm ?? String(DISPLAY.defaultScreenWidthCm),
  );
  const [distanceCm, setDistanceCm] = useState(
    () => getSettings()?.distanceCm ?? String(DISPLAY.defaultViewingDistanceCm),
  );
  const [stage, setStage] = useState<Stage>("setup");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [completed, setCompleted] = useState(0);
  const [total, setTotal] = useState(1);
  const [stars, setStars] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [refresh, setRefresh] = useState<RefreshEstimate | null>(null);
  const [breakInfo, setBreakInfo] = useState<BreakInfo | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const [warnTrials, setWarnTrials] = useState(0);

  // Arrow keys answer a trial, but only while one is waiting.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.repeat || collectRef.current === null) return;
      const choice = CHOICES.find((c) => c.key === e.key);
      if (choice === undefined) return;
      e.preventDefault();
      collectRef.current(choice.value, e.timeStamp);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const calibration: Calibration = {
    screenWidthCm: Number(widthCm),
    screenWidthPx: window.screen.width,
    viewingDistanceCm: Number(distanceCm),
  };
  let calError = "";
  let calInfo = "";
  let calWarning = "";
  try {
    validateCalibration(calibration);
    const ppd = pixelsPerDegree(calibration);
    const finest = Math.max(...LEVELS.map((l) => l.spatialFrequencyCpd));
    const ppc = pixelsPerCycle(finest, calibration) * (window.devicePixelRatio || 1);
    calInfo = `${ppd.toFixed(1)} pixels per degree (screen is ${window.screen.width} px wide)`;
    if (ppc < DISPLAY.minPixelsPerCycle) {
      calWarning =
        `The finest grating has only ${ppc.toFixed(1)} pixels per cycle ` +
        `(minimum ${DISPLAY.minPixelsPerCycle}), so it will look coarse.`;
    }
  } catch (e: unknown) {
    calError = errorMessage(e);
  }

  // Show one patch and wait for the answer. Returns null if stopped.
  async function presentAndAnswer(spec: PresentSpec): Promise<Answer | null> {
    const h = canvasRef.current;
    if (h === null) throw new Error("Canvas is not ready");

    const presses: Press[] = [];
    let waiter: ((p: Press | null) => void) | null = null;
    collectRef.current = (value, ts) => {
      const p: Press = { value, ts };
      presses.push(p);
      if (waiter !== null) {
        const w = waiter;
        waiter = null;
        w(p);
      }
    };
    cancelWaitRef.current = () => {
      if (waiter !== null) {
        const w = waiter;
        waiter = null;
        w(null);
      }
    };

    try {
      const res = await h.present(spec);
      let press: Press | null | undefined = presses.find((p) => p.ts >= res.onsetTimeMs);
      if (press === undefined) {
        if (stopRef.current) return null;
        press = await new Promise<Press | null>((resolve) => {
          waiter = resolve;
        });
        if (press === null) return null;
      }
      return { result: res, press };
    } finally {
      collectRef.current = null;
      cancelWaitRef.current = null;
    }
  }

  async function startSession(): Promise<void> {
    setError("");
    const h = canvasRef.current;
    const panel = panelRef.current;
    if (h === null || panel === null) {
      setError("Canvas is not ready yet");
      return;
    }
    if (participant === null) return;
    if (eye === "") {
      setError("Choose which eye is being trained.");
      return;
    }
    if (calError !== "") {
      setError(calError);
      return;
    }
    const startLevelNumber = Number(startLevel);
    if (
      !Number.isInteger(startLevelNumber) ||
      startLevelNumber < MIN_LEVEL ||
      startLevelNumber > MAX_LEVEL
    ) {
      setError(`Start level must be a whole number from ${MIN_LEVEL} to ${MAX_LEVEL}.`);
      return;
    }
    if (IS_POSITION_TASK) {
      const needed =
        (POSITION_TASK.distanceDeg + STIMULUS.sizeDeg / 2) * pixelsPerDegree(calibration);
      if (needed > Math.min(panel.clientWidth, panel.clientHeight) / 2) {
        setError(
          "The patch would be cut off at this screen size and distance. " +
            "Reduce the viewing distance or enlarge the browser window.",
        );
        return;
      }
    }

    const sessionStart = mode === "training1" ? MIN_LEVEL : startLevelNumber;
    const engine =
      mode === "training2" ? new AdaptiveEngine(TRAINING.rules, startLevelNumber) : null;
    const snapshot = {
      levels: LEVELS,
      stimulus: STIMULUS,
      training: TRAINING,
      trainingRun: TRAINING_RUN,
      presentation: PRESENTATION,
      positionTask: {
        answerTask: POSITION_TASK.answerTask,
        distanceDeg: POSITION_TASK.distanceDeg,
      },
    };

    let sessionId: string | null = null;
    let reason = "completed";
    let index = 0;
    let correctCount = 0;
    let warned = 0;
    let endLevel = sessionStart;
    const rts: number[] = [];
    const blocks: BlockLine[] = [];
    let clockStart = performance.now();

    stopRef.current = false;
    setResult(null);
    setWarnTrials(0);
    setCompleted(0);
    setStars(0);
    setFeedback("");
    setTotal(mode === "training1" ? TRAINING1_TOTAL : TRAINING.rules.sessionTrialCap);
    setStage("measuring");

    // Wait for the Continue button. Returns false if the operator stops.
    const takeBreak = async (info: BreakInfo): Promise<boolean> => {
      setBreakInfo(info);
      setStage("break");
      const t0 = performance.now();
      const go = await new Promise<boolean>((resolve) => {
        breakResolveRef.current = resolve;
      });
      breakResolveRef.current = null;
      clockStart += performance.now() - t0; // breaks do not count toward the time cap
      if (go) setStage("running");
      return go;
    };

    try {
      saveSettings({ widthCm, distanceCm });
      const est = await h.measureRefreshRate();
      setRefresh(est);

      const session = createSession({
        participant_id: participant.id,
        training_type: mode,
        phase: "training",
        eye,
        start_level: sessionStart,
        answer_task: POSITION_TASK.answerTask,
        screen_width_cm: calibration.screenWidthCm,
        screen_width_px: calibration.screenWidthPx,
        viewing_distance_cm: calibration.viewingDistanceCm,
        refresh_hz: est.hz,
        device_pixel_ratio: window.devicePixelRatio || 1,
        app_version: APP_VERSION,
        config_snapshot: snapshot,
        is_test: PILOT_MODE,
      });
      sessionId = session.id;
      setStage("running");

      const doTrial = async (
        level: number,
        cycleIndex?: number,
      ): Promise<TrialOutcome | null> => {
        const { spec, shown } = buildTrial(level, cycleIndex);
        const answer = await presentAndAnswer(spec);
        if (answer === null) return null;
        const { result: res, press } = answer;
        const correct = press.value === shown;
        const responseTimeMs = press.ts - res.onsetTimeMs;
        if (res.warnings.length > 0) {
          warned += 1;
          setWarnTrials(warned);
        }
        const row: NewTrial = {
          session_id: session.id,
          participant_id: participant.id,
          trial_index: index,
          is_practice: false,
          trial_time: new Date().toISOString(),
          training_type: mode,
          level,
          spatial_frequency_cpd: res.spatialFrequencyCpd,
          contrast: res.contrast,
          orientation_deg: res.orientationDeg,
          eccentricity_x_deg: res.eccentricityDeg,
          eccentricity_y_deg: res.eccentricityYDeg,
          size_deg: res.sizeDeg,
          requested_duration_ms: res.requestedDurationMs,
          measured_duration_ms: res.measuredDurationMs,
          shown,
          response: press.value,
          correct,
          response_time_ms: responseTimeMs,
          warnings: res.warnings,
          is_test: PILOT_MODE,
        };
        addTrial(row);
        index += 1;
        rts.push(responseTimeMs);
        if (correct) {
          correctCount += 1;
          setStars(correctCount);
        }
        setCompleted(index);
        setFeedback(correct ? "★ Great!" : "Keep going!");
        return { correct, responseTimeMs };
      };

      if (mode === "training1") {
        // Controlled exposure: fixed trials per level, Levels 1 -> 8.
        outer: for (let level = MIN_LEVEL; level <= MAX_LEVEL; level++) {
          endLevel = level;
          let levelCorrect = 0;
          for (let k = 0; k < TRAINING.training1TrialsPerLevel; k++) {
            if (performance.now() - clockStart > TIME_CAP_MS) {
              reason = "time_cap";
              break outer;
            }
            setProgress(`Level ${level}: trial ${k + 1} of ${TRAINING.training1TrialsPerLevel}`);
            const out = await doTrial(level, k);
            if (out === null) {
              reason = "stopped_by_operator";
              break outer;
            }
            if (out.correct) levelCorrect += 1;
            await sleep(TRAINING_RUN.gapBetweenTrialsMs);
          }
          const accuracy = levelCorrect / TRAINING.training1TrialsPerLevel;
          blocks.push({
            level,
            accuracy,
            action: "exposure",
            nextLevel: level < MAX_LEVEL ? level + 1 : null,
          });
          if (level < MAX_LEVEL) {
            const go = await takeBreak({
              title: "Level finished!",
              stars: Math.round(accuracy * 5),
              note: "Take a short rest, then continue.",
            });
            if (!go) {
              reason = "stopped_by_operator";
              break outer;
            }
          }
        }
      } else if (engine !== null) {
        // Neuroadaptive: AdaptiveEngine decides the level after each block.
        while (!engine.isComplete && reason === "completed") {
          if (performance.now() - clockStart > TIME_CAP_MS) {
            reason = "time_cap";
            break;
          }
          const level = engine.currentLevel;
          setProgress(
            `Block ${engine.history.length + 1}: trial ${engine.trialsInCurrentBlock + 1} of ${TRAINING.rules.blockSize}`,
          );
          const out = await doTrial(level);
          if (out === null) {
            reason = "stopped_by_operator";
            break;
          }
          const decision = engine.record(out.correct, out.responseTimeMs);
          endLevel = engine.currentLevel;
          if (decision !== null) {
            blocks.push({
              level: decision.levelPlayed,
              accuracy: decision.accuracy,
              action: decision.action,
              nextLevel: decision.nextLevel,
            });
            if (!engine.isComplete) {
              const note =
                decision.action === "advance"
                  ? "Level up!"
                  : decision.action === "regress"
                    ? "Keep practising, you are getting better."
                    : decision.action === "maintain_max"
                      ? "Top level! Amazing."
                      : "Good work. Take a short rest.";
              const go = await takeBreak({
                title: "Block finished!",
                stars: Math.round(decision.accuracy * 5),
                note,
              });
              if (!go) {
                reason = "stopped_by_operator";
                break;
              }
            }
          }
          await sleep(TRAINING_RUN.gapBetweenTrialsMs);
        }
        if (reason === "completed" && engine.reasonStopped !== null) {
          reason = engine.reasonStopped;
        }
      }
    } catch (e: unknown) {
      reason = `error: ${errorMessage(e)}`;
      setError(errorMessage(e));
    }

    if (sessionId === null) {
      setStage("setup");
      return;
    }

    const summary: RunResult = {
      mode,
      reason,
      trials: index,
      correct: correctCount,
      startLevel: sessionStart,
      endLevel,
      medianRtMs: median(rts),
      blocks,
    };
    try {
      finishSession(sessionId, {
        ended_at: new Date().toISOString(),
        end_level: endLevel,
        stop_reason: reason,
        config_snapshot: { ...snapshot, result: summary },
      });
    } catch (e: unknown) {
      setError(`Trials were saved, but the result could not be saved: ${errorMessage(e)}`);
    }
    setResult(summary);
    setStage("done");
  }

  function stopSession(): void {
    stopRef.current = true;
    cancelWaitRef.current?.();
    breakResolveRef.current?.(false);
  }

  function again(): void {
    setStage("setup");
    setResult(null);
    setBreakInfo(null);
    setWarnTrials(0);
    setError("");
  }

  if (participant === null) {
    return (
      <div className="page">
        <div className="topbar">
          <button onClick={onBack}>Back to home</button>
          <h2>Training</h2>
        </div>
        <div className="card">
          <p>No patient selected. Save the patient details first.</p>
        </div>
      </div>
    );
  }

  const busy = stage === "running" || stage === "measuring" || stage === "break";
  const reasonText: Record<string, string> = {
    completed: "Session complete",
    session_cap: "Session complete (trial limit reached)",
    max_level_cap: "Session complete (top level practised)",
    time_cap: "Session complete (time limit reached)",
    stopped_by_operator: "Session stopped early",
  };

  return (
    <div className="page">
      <div className="topbar">
        {!busy && <button onClick={onBack}>Back to home</button>}
        <h2>Training</h2>
        <span className="muted">
          Patient {participant.participant_code} | training sessions so far: {sessionsDone} (plan: {TRAINING.durationDays} days)
        </span>
      </div>

      <div className="panel" ref={panelRef}>
        <GaborCanvas ref={canvasRef} calibration={calibration} />
      </div>

      {stage === "setup" && (
        <div className="card">
          <h3>Setup</h3>
          {baseline === null ? (
            <div className="alert alert-warn">
              No completed baseline diagnostic found for this patient. Run the diagnostic first, or
              choose the start level by hand.
            </div>
          ) : (
            <div className="alert alert-ok">
              Baseline level from the diagnostic: {baseline.level}
            </div>
          )}
          <div className="row">
            <Field label="Training">
              <select value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
                {MODE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Start level"
              hint={mode === "training1" ? "Training 1 always runs Levels 1 to 8" : "Defaults to the baseline level"}
            >
              <select
                value={startLevel}
                disabled={mode === "training1"}
                onChange={(e) => setStartLevel(e.target.value)}
              >
                {LEVELS.map((l) => (
                  <option key={l.level} value={String(l.level)}>
                    Level {l.level} ({l.spatialFrequencyCpd} cpd, {Math.round(l.contrast * 100)}%)
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Eye trained">
              <select value={eye} onChange={(e) => setEye(e.target.value as SessionEye | "")}>
                <option value="">Choose...</option>
                {EYE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Screen width (cm)" hint="Visible picture only">
              <input type="number" step="0.1" value={widthCm} onChange={(e) => setWidthCm(e.target.value)} />
            </Field>
            <Field label="Viewing distance (cm)" hint="Eyes to screen">
              <input type="number" value={distanceCm} onChange={(e) => setDistanceCm(e.target.value)} />
            </Field>
          </div>
          {calInfo !== "" && <p className="muted">{calInfo}</p>}
          {calWarning !== "" && <div className="alert alert-warn">{calWarning}</div>}
          {calError !== "" && <div className="alert alert-bad">{calError}</div>}
          {error !== "" && <div className="alert alert-bad">{error}</div>}
          <p>{INSTRUCTION}</p>
          <KeyHints />
          <p className="muted">
            Session ends after {TRAINING.maxSessionMinutes} minutes of play
            {mode === "training2"
              ? `, ${TRAINING.rules.sessionTrialCap} trials, or ${TRAINING.rules.maxLevelTrialCap} trials at Level ${MAX_LEVEL}.`
              : ` or ${TRAINING1_TOTAL} trials.`}{" "}
            Keep this tab in front.
          </p>
          <button className="btn-primary btn-lg" disabled={calError !== ""} onClick={() => void startSession()}>
            Measure screen and start
          </button>
        </div>
      )}

      {stage === "measuring" && (
        <div className="card">
          <p className="status">Measuring the screen refresh rate...</p>
        </div>
      )}

      {stage === "running" && (
        <div className="card">
          <div className="status">{progress}</div>
          <div className="progress">
            <div style={{ width: `${Math.min(100, (completed / total) * 100)}%` }} />
          </div>
          <p>{INSTRUCTION}</p>
          <KeyHints />
          <p className="status" style={{ minHeight: "2rem" }}>
            {feedback} <span style={{ color: "#ca8a04" }}>{starText(0) === "" ? "" : `★ ${stars}`}</span>
          </p>
          {refresh !== null && <p className="muted">Screen: {refresh.hz.toFixed(1)} Hz</p>}
          <button className="btn-danger" onClick={stopSession}>
            Stop session
          </button>
        </div>
      )}

      {stage === "break" && breakInfo !== null && (
        <div className="card" style={{ textAlign: "center" }}>
          <h3>{breakInfo.title}</h3>
          <div className="big" style={{ color: "#ca8a04", fontSize: "3rem" }}>
            {starText(breakInfo.stars)}
          </div>
          <p className="status">{breakInfo.note}</p>
          <div className="actions" style={{ justifyContent: "center" }}>
            <button className="btn-primary btn-lg" autoFocus onClick={() => breakResolveRef.current?.(true)}>
              Continue
            </button>
            <button className="btn-danger" onClick={stopSession}>
              Stop session
            </button>
          </div>
        </div>
      )}

      {stage === "done" && result !== null && (
        <div className="card">
          <h3>{reasonText[result.reason] ?? `Session ended: ${result.reason}`}</h3>
          {result.reason.startsWith("error") && <div className="alert alert-bad">{result.reason}</div>}
          {error !== "" && <div className="alert alert-bad">{error}</div>}
          <div style={{ textAlign: "center", color: "#ca8a04", fontSize: "2.4rem" }}>
            {starText(result.trials === 0 ? 0 : Math.round((result.correct / result.trials) * 5))}
          </div>
          <div className="stats">
            <Stat label="Trials" value={String(result.trials)} />
            <Stat
              label="Accuracy"
              value={result.trials === 0 ? "-" : `${((result.correct / result.trials) * 100).toFixed(0)}%`}
            />
            <Stat label="Median response time" value={`${result.medianRtMs.toFixed(0)} ms`} />
            <Stat label="Start level" value={String(result.startLevel)} />
            <Stat label="End level" value={String(result.endLevel)} />
          </div>
          {result.blocks.length > 0 && (
            <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: "1rem" }}>
              <thead>
                <tr>
                  <th style={{ textAlign: "left", padding: "0.3rem" }}>Block</th>
                  <th style={{ textAlign: "left", padding: "0.3rem" }}>Level</th>
                  <th style={{ textAlign: "left", padding: "0.3rem" }}>Accuracy</th>
                  <th style={{ textAlign: "left", padding: "0.3rem" }}>Decision</th>
                </tr>
              </thead>
              <tbody>
                {result.blocks.map((b, i) => (
                  <tr key={i} style={{ borderTop: "1px solid #dbe3ee" }}>
                    <td style={{ padding: "0.3rem" }}>{i + 1}</td>
                    <td style={{ padding: "0.3rem" }}>{b.level}</td>
                    <td style={{ padding: "0.3rem" }}>{(b.accuracy * 100).toFixed(0)}%</td>
                    <td style={{ padding: "0.3rem" }}>
                      {b.action}
                      {b.nextLevel !== null && b.nextLevel !== b.level ? ` (next: ${b.nextLevel})` : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {warnTrials > 0 && (
            <div className="alert alert-warn">
              Presentation warnings on {warnTrials} trial(s). They are saved with each trial.
            </div>
          )}
          {PILOT_MODE && <div className="alert alert-warn">Saved as TEST data</div>}
          <div className="actions">
            <button
              onClick={() => downloadText(`trials_${participant.participant_code}.csv`, trialsCsv(participant.id))}
            >
              Download trials CSV
            </button>
            <button className="btn-primary" onClick={again}>
              New session
            </button>
            <button onClick={onBack}>Back to home</button>
          </div>
        </div>
      )}
    </div>
  );
}