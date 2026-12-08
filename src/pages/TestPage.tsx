// src/App.tsx
// TEMPORARY test page for the Gabor renderer. Replaced when the real pages
// (login, profile, diagnostic, training) are built.

import { useEffect, useRef, useState } from "react";
import {
  GaborCanvas,
  type GaborCanvasHandle,
  type PresentSpec,
  type PresentationResult,
  type RefreshEstimate,
} from "../gabor/GaborCanvas";
import { validateCalibration, type Calibration } from "../gabor/calibration";
import {
  DISPLAY,
  LEVELS,
  POSITION_TASK,
  RESPONSE_KEYS,
  STIMULUS,
} from "../config";

const BATCH_TRIALS = 10;
const RUN_TRIALS = 10;
const GAP_BETWEEN_TRIALS_MS = 500;
const PANEL_HEIGHT_PX = 560;

interface Choice {
  value: string;
  label: string;
  key: string;
}

interface Press {
  value: string;
  ts: number;
}

interface TrialOutcome {
  shown: string;
  answered: string;
  correct: boolean;
  responseTimeMs: number;
}

// The answer choices depend on which task the study uses (config.ts).
const IS_POSITION_TASK = POSITION_TASK.answerTask === "position";
const CHOICES: readonly Choice[] = IS_POSITION_TASK
  ? POSITION_TASK.positions.map((p) => ({
      value: p.name,
      label: p.name,
      key: p.key,
    }))
  : STIMULUS.orientationsDeg.map((o) => ({
      value: String(o),
      label: `${o}°`,
      key: RESPONSE_KEYS[o],
    }));

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

export default function App() {
  const canvasRef = useRef<GaborCanvasHandle>(null);
  // While a trial waits for an answer, this receives each answer press.
  const collectRef = useRef<((value: string, ts: number) => void) | null>(null);

  const [widthCm, setWidthCm] = useState<number>(DISPLAY.defaultScreenWidthCm);
  const [distanceCm, setDistanceCm] = useState<number>(
    DISPLAY.defaultViewingDistanceCm,
  );
  const [level, setLevel] = useState<number>(1);
  const [orientationChoice, setOrientationChoice] = useState<string>("0");
  const [positionChoice, setPositionChoice] = useState<string>("random");
  const [durationMs, setDurationMs] = useState<number>(STIMULUS.durationMs);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [refresh, setRefresh] = useState<RefreshEstimate | null>(null);
  const [last, setLast] = useState<PresentationResult | null>(null);
  const [batch, setBatch] = useState<PresentationResult[]>([]);
  const [outcome, setOutcome] = useState<TrialOutcome | null>(null);
  const [tally, setTally] = useState({ trials: 0, correct: 0 });
  const [run, setRun] = useState<{ outcomes: TrialOutcome[]; total: number } | null>(null);

  // screen.width is in CSS pixels, which is what GaborCanvas expects.
  const calibration: Calibration = {
    screenWidthCm: widthCm,
    screenWidthPx: window.screen.width,
    viewingDistanceCm: distanceCm,
  };
  let calibrationError: string | null = null;
  try {
    validateCalibration(calibration);
  } catch (error) {
    calibrationError = errorText(error);
  }

  // Arrow keys answer a trial, but only while a trial is waiting.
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

  async function guarded(action: () => Promise<void>): Promise<void> {
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      setMessage(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  function handle(): GaborCanvasHandle {
    const h = canvasRef.current;
    if (h === null) throw new Error("Canvas is not ready yet");
    return h;
  }

  function buildTrial(): { spec: PresentSpec; shown: string } {
    const lvl = LEVELS.find((l) => l.level === level);
    if (lvl === undefined) throw new Error(`Unknown level ${level}`);

    const pos =
      positionChoice === "random"
        ? pick(POSITION_TASK.positions)
        : (POSITION_TASK.positions.find((p) => p.name === positionChoice) ??
          POSITION_TASK.positions[0]);
    const orientation =
      orientationChoice === "random"
        ? pick(STIMULUS.orientationsDeg)
        : Number(orientationChoice);

    const d = POSITION_TASK.distanceDeg;
    const spec: PresentSpec = {
      orientationDeg: orientation,
      spatialFrequencyCpd: lvl.spatialFrequencyCpd,
      contrast: lvl.contrast,
      durationMs,
      eccentricityDeg: IS_POSITION_TASK ? pos.xSign * d : STIMULUS.eccentricityDeg,
      eccentricityYDeg: IS_POSITION_TASK ? pos.ySign * d : 0,
    };
    return { spec, shown: IS_POSITION_TASK ? pos.name : String(orientation) };
  }

  const measure = () =>
    guarded(async () => {
      setRefresh(await handle().measureRefreshRate());
    });

  const presentOne = () =>
    guarded(async () => {
      setLast(await handle().present(buildTrial().spec));
    });

  // One trial: show the patch, wait for an arrow key, return the outcome.
  async function answerTrial(): Promise<TrialOutcome> {
    const { spec, shown } = buildTrial();

    // Presses made before the patch appeared are ignored once the onset
    // time is known.
    const presses: Press[] = [];
    let waiter: ((p: Press) => void) | null = null;
    collectRef.current = (value, ts) => {
      const p: Press = { value, ts };
      presses.push(p);
      if (waiter !== null) {
        const w = waiter;
        waiter = null;
        w(p);
      }
    };

    try {
      const result = await handle().present(spec);
      setLast(result);

      let press = presses.find((p) => p.ts >= result.onsetTimeMs);
      if (press === undefined) {
        setMessage("Waiting for your answer (use the arrow keys)...");
        press = await new Promise<Press>((resolve) => {
          waiter = resolve;
        });
        setMessage("");
      }

      return {
        shown,
        answered: press.value,
        correct: press.value === shown,
        responseTimeMs: press.ts - result.onsetTimeMs,
      };
    } finally {
      collectRef.current = null;
    }
  }

  const runTrial = () =>
    guarded(async () => {
      setOutcome(null);
      const o = await answerTrial();
      setOutcome(o);
      setTally((t) => ({
        trials: t.trials + 1,
        correct: t.correct + (o.correct ? 1 : 0),
      }));
    });

  const runTen = () =>
    guarded(async () => {
      const outcomes: TrialOutcome[] = [];
      setOutcome(null);
      setRun({ outcomes: [], total: RUN_TRIALS });
      for (let i = 0; i < RUN_TRIALS; i++) {
        const o = await answerTrial();
        outcomes.push(o);
        setOutcome(o);
        setTally((t) => ({
          trials: t.trials + 1,
          correct: t.correct + (o.correct ? 1 : 0),
        }));
        setRun({ outcomes: [...outcomes], total: RUN_TRIALS });
        await sleep(GAP_BETWEEN_TRIALS_MS);
      }
    });
  const runBatch = () =>
    guarded(async () => {
      const results: PresentationResult[] = [];
      setBatch([]);
      for (let i = 0; i < BATCH_TRIALS; i++) {
        results.push(await handle().present(buildTrial().spec));
        await sleep(GAP_BETWEEN_TRIALS_MS);
      }
      setBatch(results);
      setLast(results[results.length - 1]);
    });

  const durations = batch.map((r) => r.measuredDurationMs);
  const mean =
    durations.length > 0
      ? durations.reduce((a, b) => a + b, 0) / durations.length
      : 0;
  const warningCount = batch.filter((r) => r.warnings.length > 0).length;
  const maxError = batch.reduce(
    (m, r) => Math.max(m, Math.abs(r.durationErrorMs)),
    0,
  );

  const ready = !busy && refresh !== null && calibrationError === null;
  const box = {
    padding: "0.75rem",
    fontFamily: "sans-serif",
    textAlign: "left" as const,
  };

  return (
    <div style={{ width: "min(900px, 95vw)", margin: "0 auto", ...box }}>
      <h2 style={{ margin: "0 0 0.5rem" }}>Gabor test page (temporary)</h2>

      <div style={{ width: "100%", height: PANEL_HEIGHT_PX, border: "1px solid #888" }}>
        <GaborCanvas ref={canvasRef} calibration={calibration} />
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", margin: "0.75rem 0" }}>
        <label>
          Screen width (cm){" "}
          <input
            type="number"
            value={widthCm}
            step="0.1"
            style={{ width: 80 }}
            onChange={(e) => setWidthCm(Number(e.target.value))}
          />
        </label>
        <label>
          Viewing distance (cm){" "}
          <input
            type="number"
            value={distanceCm}
            style={{ width: 80 }}
            onChange={(e) => setDistanceCm(Number(e.target.value))}
          />
        </label>
        <label>
          Duration (ms){" "}
          <input
            type="number"
            value={durationMs}
            step="50"
            style={{ width: 80 }}
            onChange={(e) => setDurationMs(Number(e.target.value))}
          />
        </label>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", marginBottom: "0.75rem" }}>
        <label>
          Level{" "}
          <select value={level} onChange={(e) => setLevel(Number(e.target.value))}>
            {LEVELS.map((l) => (
              <option key={l.level} value={l.level}>
                {l.level} ({l.spatialFrequencyCpd} cpd, {Math.round(l.contrast * 100)}%)
              </option>
            ))}
          </select>
        </label>
        <label>
          Orientation{" "}
          <select
            value={orientationChoice}
            onChange={(e) => setOrientationChoice(e.target.value)}
          >
            {STIMULUS.orientationsDeg.map((o) => (
              <option key={o} value={String(o)}>
                {o}°
              </option>
            ))}
            <option value="random">random</option>
          </select>
        </label>
        <label>
          Position{" "}
          <select
            value={positionChoice}
            onChange={(e) => setPositionChoice(e.target.value)}
            disabled={!IS_POSITION_TASK}
          >
            {POSITION_TASK.positions.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
            <option value="random">random</option>
          </select>
        </label>
      </div>

      <p style={{ margin: "0 0 0.5rem" }}>
        Answer task: <b>{POSITION_TASK.answerTask}</b>
        {IS_POSITION_TASK
          ? ` (patch ${POSITION_TASK.distanceDeg}° from the centre)`
          : " (patch in the centre)"}
      </p>

      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.75rem" }}>
        <button disabled={busy || calibrationError !== null} onClick={measure}>
          1. Measure refresh rate
        </button>
        <button disabled={!ready} onClick={presentOne}>
          2. Present one patch
        </button>
        <button disabled={!ready} onClick={runBatch}>
          3. Run {BATCH_TRIALS} timing trials
        </button>
        <button disabled={!ready} onClick={runTrial}>
          4. Try a trial
        </button>
        <button disabled={!ready} onClick={runTen}>
          5. Run {RUN_TRIALS} trials (arrow keys)
        </button>
      </div>

      <p style={{ margin: "0 0 0.75rem", fontSize: "1.1rem" }}>
        <b>Use the arrow keys on the keyboard to answer:</b>{" "}
        {CHOICES.map((c) => `${c.key.replace("Arrow", "")} arrow = ${c.label}`).join(" | ")}
      </p>

      {calibrationError !== null && (
        <p style={{ color: "crimson" }}>{calibrationError}</p>
      )}
      {message !== "" && <p style={{ color: "crimson" }}>{message}</p>}

      {outcome !== null && (
        <p>
          Shown: <b>{outcome.shown}</b> | You answered: <b>{outcome.answered}</b>{" "}
          | <b>{outcome.correct ? "CORRECT" : "wrong"}</b> | Response time:{" "}
          <b>{outcome.responseTimeMs.toFixed(0)} ms</b>
        </p>
      )}
      {run !== null && (
        <p>
          <b>
            {RUN_TRIALS}-trial run: {run.outcomes.length} / {run.total} answered
          </b>
          {" | "}correct {run.outcomes.filter((o) => o.correct).length}
          {run.outcomes.length > 0 &&
            ` | mean response time ${Math.round(
              run.outcomes.reduce((s, o) => s + o.responseTimeMs, 0) /
                run.outcomes.length,
            )} ms`}
        </p>
      )}
      {tally.trials > 0 && (
        <p>
          Score: {tally.correct} / {tally.trials} correct
        </p>
      )}

      <p>
        Screen width in CSS pixels: <b>{window.screen.width}</b> | Device pixel
        ratio: <b>{window.devicePixelRatio}</b>
      </p>

      {refresh !== null && (
        <p>
          Refresh rate: <b>{refresh.hz.toFixed(1)} Hz</b> (frame{" "}
          {refresh.frameMs.toFixed(2)} ms, median of {refresh.framesMeasured}{" "}
          frames)
        </p>
      )}

      {last !== null && (
        <div>
          <b>Last presentation</b>
          <ul style={{ margin: "0.25rem 0" }}>
            <li>
              Requested {last.requestedDurationMs} ms, planned{" "}
              {last.stimulusFrames} frames, measured{" "}
              <b>{last.measuredDurationMs.toFixed(1)} ms</b> (error{" "}
              {last.durationErrorMs.toFixed(1)} ms)
            </li>
            <li>
              Orientation {last.orientationDeg}° | offset x{" "}
              {last.eccentricityDeg}°, y {last.eccentricityYDeg}°
            </li>
            <li>
              Fixation: {last.fixationFrames} frames,{" "}
              {last.measuredFixationMs.toFixed(1)} ms
            </li>
            <li>
              Pixels per degree: {last.pixelsPerDegree.toFixed(2)} | pixels per
              cycle: {last.pixelsPerCycleBuffer.toFixed(1)}
            </li>
            <li>
              Warnings:{" "}
              {last.warnings.length === 0 ? "none" : last.warnings.join(" | ")}
            </li>
          </ul>
        </div>
      )}

      {batch.length > 0 && (
        <div>
          <b>Timing run ({batch.length} trials)</b>
          <ul style={{ margin: "0.25rem 0" }}>
            <li>
              Measured duration: mean {mean.toFixed(1)} ms, min{" "}
              {Math.min(...durations).toFixed(1)} ms, max{" "}
              {Math.max(...durations).toFixed(1)} ms
            </li>
            <li>Largest error: {maxError.toFixed(1)} ms</li>
            <li>Trials with warnings: {warningCount}</li>
          </ul>
        </div>
      )}
    </div>
  );
}