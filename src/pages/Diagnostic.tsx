// src/pages/Diagnostic.tsx
// Diagnostic module: setup, practice trials, then the scored staircase.
// Saves the session and every trial locally (src/lib/store.ts).
// The result, including baselineLevel, is saved in config_snapshot.result.

import { useEffect, useRef, useState } from "react";
import { Staircase, type StaircaseSummary } from "../engine/staircase";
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
  DIAGNOSTIC,
  DIAGNOSTIC_RUN,
  DISPLAY,
  LEVELS,
  MAX_LEVEL,
  MIN_LEVEL,
  PILOT_MODE,
  POSITION_TASK,
  PRESENTATION,
  RESPONSE_KEYS,
  STIMULUS,
} from "../config";
import {
  addTrial,
  createSession,
  downloadText,
  finishSession,
  getCurrentPatient,
  getSettings,
  saveSettings,
  trialsCsv,
  type NewTrial,
  type SessionEye,
} from "../lib/store";
import { Field, Stat } from "../ui";

type Phase = "baseline" | "post_training";
type Stage = "setup" | "measuring" | "running" | "done";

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

interface DiagnosticProps {
  onBack: () => void;
}

const EYE_OPTIONS: readonly { value: SessionEye; label: string }[] = [
  { value: "OD", label: "Right eye (OD)" },
  { value: "OS", label: "Left eye (OS)" },
  { value: "binocular", label: "Both eyes (binocular)" },
];

const PHASE_OPTIONS: readonly { value: Phase; label: string }[] = [
  { value: "baseline", label: "Baseline (Day 0)" },
  { value: "post_training", label: "Post-training (Day 14)" },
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

const TOTAL_STEPS = DIAGNOSTIC_RUN.practiceTrials + DIAGNOSTIC.totalTrials;

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function buildTrial(level: number): { spec: PresentSpec; shown: string } {
  const lvl = LEVELS.find((l) => l.level === level);
  if (lvl === undefined) throw new Error(`Unknown level ${level}`);
  const orientation = pick(STIMULUS.orientationsDeg);
  if (IS_POSITION_TASK) {
    const pos = pick(POSITION_TASK.positions);
    const d = POSITION_TASK.distanceDeg;
    return {
      spec: {
        orientationDeg: orientation,
        spatialFrequencyCpd: lvl.spatialFrequencyCpd,
        contrast: lvl.contrast,
        eccentricityDeg: pos.xSign * d,
        eccentricityYDeg: pos.ySign * d,
      },
      shown: pos.name,
    };
  }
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

export default function Diagnostic({ onBack }: DiagnosticProps) {
  const canvasRef = useRef<GaborCanvasHandle>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const collectRef = useRef<((value: string, ts: number) => void) | null>(null);
  const cancelWaitRef = useRef<(() => void) | null>(null);
  const stopRef = useRef(false);

  const [participant] = useState(() => getCurrentPatient());
  const [stage, setStage] = useState<Stage>("setup");
  const [widthCm, setWidthCm] = useState(
    () => getSettings()?.widthCm ?? String(DISPLAY.defaultScreenWidthCm),
  );
  const [distanceCm, setDistanceCm] = useState(
    () => getSettings()?.distanceCm ?? String(DISPLAY.defaultViewingDistanceCm),
  );
  const [eye, setEye] = useState<SessionEye | "">("");
  const [phase, setPhase] = useState<Phase>("baseline");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [completed, setCompleted] = useState(0);
  const [feedback, setFeedback] = useState("");
  const [refresh, setRefresh] = useState<RefreshEstimate | null>(null);
  const [summary, setSummary] = useState<StaircaseSummary | null>(null);
  const [stopReason, setStopReason] = useState("");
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
      const result = await h.present(spec);
      let press: Press | null | undefined = presses.find(
        (p) => p.ts >= result.onsetTimeMs,
      );
      if (press === undefined) {
        if (stopRef.current) return null;
        press = await new Promise<Press | null>((resolve) => {
          waiter = resolve;
        });
        if (press === null) return null;
      }
      return { result, press };
    } finally {
      collectRef.current = null;
      cancelWaitRef.current = null;
    }
  }

  async function startTest(): Promise<void> {
    setError("");
    const h = canvasRef.current;
    const panel = panelRef.current;
    if (h === null || panel === null) {
      setError("Canvas is not ready yet");
      return;
    }
    if (participant === null) return;
    if (eye === "") {
      setError("Choose which eye is being tested.");
      return;
    }
    if (calError !== "") {
      setError(calError);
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

    const stair = new Staircase({
      minLevel: MIN_LEVEL,
      maxLevel: MAX_LEVEL,
      startLevel: DIAGNOSTIC.startLevel,
      totalTrials: DIAGNOSTIC.totalTrials,
      correctsToMakeHarder: DIAGNOSTIC.staircase.correctsToMakeHarder,
      incorrectsToMakeEasier: DIAGNOSTIC.staircase.incorrectsToMakeEasier,
      thresholdLastReversals: DIAGNOSTIC.thresholdLastReversals,
    });
    const snapshot = {
      levels: LEVELS,
      stimulus: STIMULUS,
      diagnostic: DIAGNOSTIC,
      diagnosticRun: DIAGNOSTIC_RUN,
      presentation: PRESENTATION,
      positionTask: {
        answerTask: POSITION_TASK.answerTask,
        distanceDeg: POSITION_TASK.distanceDeg,
      },
    };

    let sessionId: string | null = null;
    let reason = "completed";
    let index = 0;
    let warned = 0;
    stopRef.current = false;
    setSummary(null);
    setWarnTrials(0);
    setCompleted(0);
    setFeedback("");
    setStage("measuring");

    try {
      saveSettings({ widthCm, distanceCm });
      const est = await h.measureRefreshRate();
      setRefresh(est);

      const session = createSession({
        participant_id: participant.id,
        training_type: "diagnostic",
        phase,
        eye,
        start_level: DIAGNOSTIC.startLevel,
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
        isPractice: boolean,
      ): Promise<TrialOutcome | null> => {
        const { spec, shown } = buildTrial(level);
        const answer = await presentAndAnswer(spec);
        if (answer === null) return null;
        const { result, press } = answer;
        const correct = press.value === shown;
        const responseTimeMs = press.ts - result.onsetTimeMs;
        if (result.warnings.length > 0) {
          warned += 1;
          setWarnTrials(warned);
        }
        const row: NewTrial = {
          session_id: session.id,
          participant_id: participant.id,
          trial_index: index,
          is_practice: isPractice,
          trial_time: new Date().toISOString(),
          training_type: "diagnostic",
          level,
          spatial_frequency_cpd: result.spatialFrequencyCpd,
          contrast: result.contrast,
          orientation_deg: result.orientationDeg,
          eccentricity_x_deg: result.eccentricityDeg,
          eccentricity_y_deg: result.eccentricityYDeg,
          size_deg: result.sizeDeg,
          requested_duration_ms: result.requestedDurationMs,
          measured_duration_ms: result.measuredDurationMs,
          shown,
          response: press.value,
          correct,
          response_time_ms: responseTimeMs,
          warnings: result.warnings,
          is_test: PILOT_MODE,
        };
        addTrial(row);
        index += 1;
        setCompleted(index);
        setFeedback(isPractice ? (correct ? "Correct!" : "Not quite, keep going") : "Answer recorded");
        return { correct, responseTimeMs };
      };

      // Practice trials: saved, never scored.
      for (let i = 0; i < DIAGNOSTIC_RUN.practiceTrials && reason === "completed"; i++) {
        setProgress(`Practice ${i + 1} of ${DIAGNOSTIC_RUN.practiceTrials}`);
        const out = await doTrial(DIAGNOSTIC_RUN.practiceLevel, true);
        if (out === null) {
          reason = "stopped_by_operator";
          break;
        }
        await sleep(DIAGNOSTIC_RUN.gapBetweenTrialsMs);
      }

      // Scored staircase.
      while (reason === "completed" && !stair.isComplete) {
        setProgress(`Test trial ${stair.trialCount + 1} of ${DIAGNOSTIC.totalTrials}`);
        const out = await doTrial(stair.currentLevel, false);
        if (out === null) {
          reason = "stopped_by_operator";
          break;
        }
        stair.record(out.correct, out.responseTimeMs);
        await sleep(DIAGNOSTIC_RUN.gapBetweenTrialsMs);
      }
    } catch (e: unknown) {
      reason = `error: ${errorMessage(e)}`;
      setError(errorMessage(e));
    }

    if (sessionId === null) {
      setStage("setup");
      return;
    }

    const finalSummary = stair.trialCount > 0 ? stair.summary() : null;
    try {
      finishSession(sessionId, {
        ended_at: new Date().toISOString(),
        end_level: finalSummary?.finalLevel ?? null,
        stop_reason: reason,
        config_snapshot: { ...snapshot, result: finalSummary },
      });
    } catch (e: unknown) {
      setError(`Trials were saved, but the result could not be saved: ${errorMessage(e)}`);
    }
    setSummary(finalSummary);
    setStopReason(reason);
    setStage("done");
  }

  function stopTest(): void {
    stopRef.current = true;
    cancelWaitRef.current?.();
  }

  function runAgain(): void {
    setStage("setup");
    setSummary(null);
    setStopReason("");
    setWarnTrials(0);
    setError("");
  }

  if (participant === null) {
    return (
      <div className="page">
        <div className="topbar">
          <button onClick={onBack}>Back to home</button>
          <h2>Diagnostic test</h2>
        </div>
        <div className="card">
          <p>No patient selected. Save the patient details first.</p>
        </div>
      </div>
    );
  }

  const busy = stage === "running" || stage === "measuring";

  return (
    <div className="page">
      <div className="topbar">
        {!busy && <button onClick={onBack}>Back to home</button>}
        <h2>Diagnostic test</h2>
        <span className="muted">Patient {participant.participant_code}</span>
      </div>

      <div className="panel" ref={panelRef}>
        <GaborCanvas ref={canvasRef} calibration={calibration} />
      </div>

      {stage === "setup" && (
        <div className="card">
          <h3>Setup</h3>
          <div className="row">
            <Field label="Screen width (cm)" hint="Visible picture only, measured with a ruler">
              <input type="number" step="0.1" value={widthCm} onChange={(e) => setWidthCm(e.target.value)} />
            </Field>
            <Field label="Viewing distance (cm)" hint="Eyes to screen">
              <input type="number" value={distanceCm} onChange={(e) => setDistanceCm(e.target.value)} />
            </Field>
            <Field label="Eye tested">
              <select value={eye} onChange={(e) => setEye(e.target.value as SessionEye | "")}>
                <option value="">Choose...</option>
                {EYE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Assessment">
              <select value={phase} onChange={(e) => setPhase(e.target.value as Phase)}>
                {PHASE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {calInfo !== "" && <p className="muted">{calInfo}</p>}
          {calWarning !== "" && <div className="alert alert-warn">{calWarning}</div>}
          {calError !== "" && <div className="alert alert-bad">{calError}</div>}
          {error !== "" && <div className="alert alert-bad">{error}</div>}
          <p>{INSTRUCTION}</p>
          <KeyHints />
          <p className="muted">
            {DIAGNOSTIC_RUN.practiceTrials} practice trials, then {DIAGNOSTIC.totalTrials} scored
            trials. Keep this tab in front.
          </p>
          <button className="btn-primary btn-lg" disabled={calError !== ""} onClick={() => void startTest()}>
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
            <div style={{ width: `${(completed / TOTAL_STEPS) * 100}%` }} />
          </div>
          <p>{INSTRUCTION}</p>
          <KeyHints />
          <p className="status" style={{ minHeight: "2rem" }}>{feedback}</p>
          {refresh !== null && <p className="muted">Screen: {refresh.hz.toFixed(1)} Hz</p>}
          <button className="btn-danger" onClick={stopTest}>
            Stop test
          </button>
        </div>
      )}

      {stage === "done" && (
        <div className="card">
          <h3>{stopReason === "completed" ? "Diagnostic complete" : "Diagnostic ended early"}</h3>
          {stopReason !== "completed" && <div className="alert alert-warn">Reason: {stopReason}</div>}
          {error !== "" && <div className="alert alert-bad">{error}</div>}
          {summary === null ? (
            <p>No scored trials were recorded.</p>
          ) : (
            <>
              <div className="muted">Baseline level</div>
              <div className="big">{summary.baselineLevel}</div>
              <div className="stats">
                <Stat label="Threshold" value={summary.threshold.toFixed(2)} />
                <Stat label="Best level" value={String(summary.bestLevel)} />
                <Stat label="Accuracy" value={`${(summary.accuracy * 100).toFixed(0)}%`} />
                <Stat label="Median response time" value={`${summary.medianRtMs.toFixed(0)} ms`} />
                <Stat label="Scored trials" value={String(summary.trials)} />
                <Stat label="Reversals" value={String(summary.reversalCount)} />
              </div>
              {summary.thresholdSource === "mean_level_fallback" && (
                <div className="alert alert-warn">
                  No reversals occurred, so the threshold is the average level over all trials.
                  Review this result.
                </div>
              )}
            </>
          )}
          {warnTrials > 0 && (
            <div className="alert alert-warn">
              Presentation warnings on {warnTrials} trial(s). They are saved with each trial.
            </div>
          )}
          {PILOT_MODE && <div className="alert alert-warn">Saved as TEST data</div>}
          <div className="actions">
            <button
              onClick={() =>
                downloadText(`trials_${participant.participant_code}.csv`, trialsCsv(participant.id))
              }
            >
              Download trials CSV
            </button>
            <button className="btn-primary" onClick={runAgain}>
              Run again
            </button>
            <button onClick={onBack}>Back to home</button>
          </div>
        </div>
      )}
    </div>
  );
}