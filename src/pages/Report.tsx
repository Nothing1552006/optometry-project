// src/pages/Report.tsx
// Per-patient report: Day 0 vs Day 14 diagnostic comparison, training progress,
// clinical measurements (axial length, refraction) and CSV export.
// This page shows changes. It does not show that training caused them.

import { useState } from "react";
import type { FormEvent } from "react";
import { FOLLOW_UP, MAX_LEVEL, MIN_LEVEL, PILOT_MODE } from "../config";
import {
  downloadText,
  getCurrentPatient,
  listSessions,
  listTrials,
  listVisits,
  saveVisit,
  sessionsCsv,
  trialsCsv,
  visitsCsv,
  type SessionEye,
  type SessionRecord,
  type TrialRecord,
} from "../lib/store";
import { Field, Stat } from "../ui";

interface ReportProps {
  onBack: () => void;
}

interface DiagResult {
  baselineLevel: number;
  threshold: number;
  bestLevel: number;
  accuracy: number;
  medianRtMs: number;
  trials: number;
}

interface MetricRow {
  label: string;
  a: number;
  b: number;
  digits: number;
  scale: number;
  unit: string;
  changeUnit: string;
  higherBetter: boolean;
}

const EYES: readonly { value: SessionEye; label: string }[] = [
  { value: "OD", label: "Right eye (OD)" },
  { value: "OS", label: "Left eye (OS)" },
  { value: "binocular", label: "Both eyes (binocular)" },
];

const th = {
  textAlign: "left" as const,
  padding: "0.4rem 0.5rem",
  borderBottom: "2px solid #dbe3ee",
  whiteSpace: "nowrap" as const,
};
const td = { padding: "0.4rem 0.5rem", borderBottom: "1px solid #eef2f7" };
const scroll = { overflowX: "auto" as const };

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function median(values: number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function todayLocal(): string {
  return new Date().toLocaleDateString("en-CA");
}

function readResult(s: SessionRecord): DiagResult | null {
  const raw = s.config_snapshot?.["result"];
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const num = (key: string): number | null =>
    typeof r[key] === "number" ? (r[key] as number) : null;
  const baselineLevel = num("baselineLevel");
  const threshold = num("threshold");
  const bestLevel = num("bestLevel");
  const accuracy = num("accuracy");
  const medianRtMs = num("medianRtMs");
  const trials = num("trials");
  if (
    baselineLevel === null || threshold === null || bestLevel === null ||
    accuracy === null || medianRtMs === null || trials === null
  ) {
    return null;
  }
  return { baselineLevel, threshold, bestLevel, accuracy, medianRtMs, trials };
}

function latestDiagnostic(
  sessions: SessionRecord[],
  phase: string,
  eye: SessionEye,
): { session: SessionRecord; result: DiagResult } | null {
  const rows = sessions
    .filter(
      (s) =>
        s.training_type === "diagnostic" &&
        s.phase === phase &&
        s.eye === eye &&
        s.stop_reason === "completed",
    )
    .sort((x, y) => y.started_at.localeCompare(x.started_at));
  for (const s of rows) {
    const result = readResult(s);
    if (result !== null) return { session: s, result };
  }
  return null;
}

function sessionStats(trials: TrialRecord[]): {
  trials: number;
  accuracy: number | null;
  medianRt: number | null;
} {
  const scored = trials.filter((t) => !t.is_practice);
  const n = scored.length;
  if (n === 0) return { trials: 0, accuracy: null, medianRt: null };
  return {
    trials: n,
    accuracy: scored.filter((t) => t.correct).length / n,
    medianRt: median(scored.map((t) => t.response_time_ms)),
  };
}

function signed(n: number, digits: number): string {
  const text = n.toFixed(digits);
  return n > 0 ? `+${text}` : text;
}

function verdict(diff: number, higherBetter: boolean): string {
  if (Math.abs(diff) < 1e-9) return "no change";
  return diff > 0 === higherBetter ? "better" : "worse";
}

function parseOptional(text: string, label: string, min: number, max: number): number | null {
  if (text.trim() === "") return null;
  const n = Number(text);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new Error(`${label} must be a number from ${min} to ${max}.`);
  }
  return n;
}

function CompareTable(props: { a: DiagResult; b: DiagResult }) {
  const { a, b } = props;
  const rows: MetricRow[] = [
    { label: "Baseline level", a: a.baselineLevel, b: b.baselineLevel, digits: 0, scale: 1, unit: "", changeUnit: "", higherBetter: true },
    { label: "Threshold", a: a.threshold, b: b.threshold, digits: 2, scale: 1, unit: "", changeUnit: "", higherBetter: true },
    { label: "Best level", a: a.bestLevel, b: b.bestLevel, digits: 0, scale: 1, unit: "", changeUnit: "", higherBetter: true },
    { label: "Accuracy", a: a.accuracy, b: b.accuracy, digits: 0, scale: 100, unit: "%", changeUnit: " points", higherBetter: true },
    { label: "Median response time", a: a.medianRtMs, b: b.medianRtMs, digits: 0, scale: 1, unit: " ms", changeUnit: " ms", higherBetter: false },
  ];
  return (
    <div style={scroll}>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr>
            <th style={th}>Measure</th>
            <th style={th}>Day 0</th>
            <th style={th}>Day 14</th>
            <th style={th}>Change</th>
            <th style={th}></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const diff = (r.b - r.a) * r.scale;
            return (
              <tr key={r.label}>
                <td style={td}>{r.label}</td>
                <td style={td}>{(r.a * r.scale).toFixed(r.digits)}{r.unit}</td>
                <td style={td}>{(r.b * r.scale).toFixed(r.digits)}{r.unit}</td>
                <td style={td}>{signed(diff, r.digits)}{r.changeUnit}</td>
                <td style={td}>{verdict(diff, r.higherBetter)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function LevelChart(props: { points: { label: string; level: number }[] }) {
  const w = 640;
  const h = 190;
  const padL = 36;
  const padR = 16;
  const padT = 12;
  const padB = 30;
  const n = props.points.length;
  const x = (i: number): number =>
    n === 1 ? padL + (w - padL - padR) / 2 : padL + (i * (w - padL - padR)) / (n - 1);
  const y = (level: number): number =>
    padT + ((MAX_LEVEL - level) * (h - padT - padB)) / (MAX_LEVEL - MIN_LEVEL);
  const levels: number[] = [];
  for (let l = MIN_LEVEL; l <= MAX_LEVEL; l++) levels.push(l);
  const line = props.points.map((p, i) => `${x(i)},${y(p.level)}`).join(" ");
  return (
    <div style={scroll}>
      <svg viewBox={`0 0 ${w} ${h}`} style={{ width: "100%", maxWidth: w, height: "auto" }} role="img" aria-label="End level for each training session">
        {levels.map((l) => (
          <g key={l}>
            <line x1={padL} x2={w - padR} y1={y(l)} y2={y(l)} stroke="#e2e8f0" />
            <text x={padL - 8} y={y(l) + 4} fontSize="11" textAnchor="end" fill="#64748b">{l}</text>
          </g>
        ))}
        {n > 1 && <polyline points={line} fill="none" stroke="#2563eb" strokeWidth="2" />}
        {props.points.map((p, i) => (
          <g key={`${p.label}-${i}`}>
            <circle cx={x(i)} cy={y(p.level)} r="4" fill="#2563eb" />
            <text x={x(i)} y={h - 10} fontSize="11" textAnchor="middle" fill="#64748b">{p.label}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}

export default function Report({ onBack }: ReportProps) {
  const patient = getCurrentPatient();
  const [, setTick] = useState(0);
  const [day, setDay] = useState(String(FOLLOW_UP.visitDays[0]));
  const [date, setDate] = useState(todayLocal());
  const [alOd, setAlOd] = useState("");
  const [alOs, setAlOs] = useState("");
  const [seOd, setSeOd] = useState("");
  const [seOs, setSeOs] = useState("");
  const [notes, setNotes] = useState("");
  const [formError, setFormError] = useState("");
  const [formOk, setFormOk] = useState("");

  if (patient === null) {
    return (
      <div className="page">
        <div className="topbar">
          <button onClick={onBack}>Back to home</button>
          <h2>Report</h2>
        </div>
        <div className="card">
          <p>No patient selected. Choose a patient on the home screen.</p>
        </div>
      </div>
    );
  }

  const sessions = listSessions(patient.id);
  const trials = listTrials(patient.id);
  const visits = listVisits(patient.id);

  const trialsBySession = new Map<string, TrialRecord[]>();
  for (const t of trials) {
    const list = trialsBySession.get(t.session_id) ?? [];
    list.push(t);
    trialsBySession.set(t.session_id, list);
  }

  const diagnostics = sessions
    .filter((s) => s.training_type === "diagnostic")
    .sort((x, y) => x.started_at.localeCompare(y.started_at));
  const trainings = sessions
    .filter((s) => s.training_type === "training1" || s.training_type === "training2")
    .sort((x, y) => x.started_at.localeCompare(y.started_at));
  const chartPoints = trainings.map((s) => ({
    label: `#${s.session_number}`,
    level: s.end_level ?? s.start_level ?? MIN_LEVEL,
  }));
  const day0 = visits.find((v) => v.visit_day === 0);
  const eyeLabel = (e: string): string => EYES.find((o) => o.value === e)?.label ?? e;

  function changeText(now: number | null, base: number | null | undefined, digits: number): string {
    if (now === null || base === null || base === undefined) return "-";
    return signed(now - base, digits);
  }

  function loadDay(value: string): void {
    setDay(value);
    setFormError("");
    setFormOk("");
    const v = listVisits(patient!.id).find((x) => x.visit_day === Number(value));
    setDate(v?.visit_date ?? todayLocal());
    setAlOd(v?.axial_length_od_mm === null || v === undefined ? "" : String(v.axial_length_od_mm));
    setAlOs(v?.axial_length_os_mm === null || v === undefined ? "" : String(v.axial_length_os_mm));
    setSeOd(v?.se_od_d === null || v === undefined ? "" : String(v.se_od_d));
    setSeOs(v?.se_os_d === null || v === undefined ? "" : String(v.se_os_d));
    setNotes(v?.notes ?? "");
  }

  function submitVisit(ev: FormEvent<HTMLFormElement>): void {
    ev.preventDefault();
    setFormError("");
    setFormOk("");
    try {
      if (date === "") throw new Error("Choose the visit date.");
      const od = parseOptional(alOd, "Axial length OD", 15, 40);
      const os = parseOptional(alOs, "Axial length OS", 15, 40);
      const sod = parseOptional(seOd, "Refraction OD", -30, 30);
      const sos = parseOptional(seOs, "Refraction OS", -30, 30);
      if (od === null && os === null && sod === null && sos === null) {
        throw new Error("Enter at least one measurement.");
      }
      saveVisit({
        participant_id: patient!.id,
        visit_day: Number(day),
        visit_date: date,
        axial_length_od_mm: od,
        axial_length_os_mm: os,
        se_od_d: sod,
        se_os_d: sos,
        notes: notes.trim() === "" ? null : notes.trim(),
        is_test: PILOT_MODE,
      });
      setFormOk(`Day ${day} visit saved.`);
      setTick((t) => t + 1);
    } catch (e: unknown) {
      setFormError(errorMessage(e));
    }
  }

  const compared = EYES.map((eye) => ({
    eye,
    a: latestDiagnostic(sessions, "baseline", eye.value),
    b: latestDiagnostic(sessions, "post_training", eye.value),
  })).filter((x) => x.a !== null || x.b !== null);

  return (
    <div className="page">
      <div className="topbar">
        <button onClick={onBack}>Back to home</button>
        <h2>Report</h2>
        <span className="muted">Patient {patient.participant_code}</span>
      </div>

      <div className="card">
        <div className="stats" style={{ marginTop: 0 }}>
          <Stat label="Age (years)" value={String(patient.age_years)} />
          <Stat label="Sex" value={patient.sex} />
          <Stat label="Refractive error" value={patient.refractive_error} />
          <Stat label="Diagnostic sessions" value={String(diagnostics.length)} />
          <Stat label="Training sessions" value={String(trainings.length)} />
        </div>
        {PILOT_MODE && <div className="alert alert-warn">TEST data only</div>}
        <div className="actions" style={{ marginTop: 0 }}>
          <button onClick={() => downloadText(`trials_${patient.participant_code}.csv`, trialsCsv(patient.id))}>
            Trials CSV
          </button>
          <button onClick={() => downloadText(`sessions_${patient.participant_code}.csv`, sessionsCsv(patient.id))}>
            Sessions CSV
          </button>
          <button onClick={() => downloadText(`clinical_${patient.participant_code}.csv`, visitsCsv(patient.id))}>
            Clinical visits CSV
          </button>
        </div>
      </div>

      <div className="card">
        <h3>1. Perceptual change: Day 0 vs Day 14 diagnostic</h3>
        {compared.length === 0 ? (
          <p>No completed diagnostic yet.</p>
        ) : (
          compared.map(({ eye, a, b }) => (
            <div key={eye.value} style={{ marginBottom: "1rem" }}>
              <h4 style={{ margin: "0 0 0.5rem" }}>{eye.label}</h4>
              {a !== null && b !== null ? (
                <>
                  <p className="muted">
                    Day 0: {new Date(a.session.started_at).toLocaleDateString()} | Day 14:{" "}
                    {new Date(b.session.started_at).toLocaleDateString()}
                  </p>
                  <CompareTable a={a.result} b={b.result} />
                </>
              ) : (
                <div className="alert alert-warn">
                  Needs a completed Day 0 and a completed Day 14 diagnostic for this eye. Found: Day 0{" "}
                  {a !== null ? "yes" : "no"}, Day 14 {b !== null ? "yes" : "no"}.
                </div>
              )}
            </div>
          ))
        )}
        <div className="alert alert-warn">
          Change is not proof of treatment effect: children improve with practice and growth, and one
          diagnostic is a noisy estimate.
        </div>
      </div>

      <div className="card">
        <h3>2. All diagnostic sessions</h3>
        {diagnostics.length === 0 ? (
          <p>None yet.</p>
        ) : (
          <div style={scroll}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th style={th}>#</th>
                  <th style={th}>Date</th>
                  <th style={th}>Assessment</th>
                  <th style={th}>Eye</th>
                  <th style={th}>Baseline</th>
                  <th style={th}>Threshold</th>
                  <th style={th}>Best</th>
                  <th style={th}>Accuracy</th>
                  <th style={th}>Median RT</th>
                  <th style={th}>Status</th>
                </tr>
              </thead>
              <tbody>
                {diagnostics.map((s) => {
                  const r = readResult(s);
                  return (
                    <tr key={s.id}>
                      <td style={td}>{s.session_number}</td>
                      <td style={td}>{new Date(s.started_at).toLocaleString()}</td>
                      <td style={td}>{s.phase === "baseline" ? "Day 0" : s.phase === "post_training" ? "Day 14" : s.phase}</td>
                      <td style={td}>{s.eye}</td>
                      <td style={td}>{r === null ? "-" : r.baselineLevel}</td>
                      <td style={td}>{r === null ? "-" : r.threshold.toFixed(2)}</td>
                      <td style={td}>{r === null ? "-" : r.bestLevel}</td>
                      <td style={td}>{r === null ? "-" : `${(r.accuracy * 100).toFixed(0)}%`}</td>
                      <td style={td}>{r === null ? "-" : `${r.medianRtMs.toFixed(0)} ms`}</td>
                      <td style={td}>{s.stop_reason ?? "unfinished"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card">
        <h3>3. Training progress</h3>
        {trainings.length === 0 ? (
          <p>No training sessions yet.</p>
        ) : (
          <>
            <p className="muted">End level of each training session</p>
            <LevelChart points={chartPoints} />
            <div style={scroll}>
              <table style={{ width: "100%", borderCollapse: "collapse", marginTop: "0.75rem" }}>
                <thead>
                  <tr>
                    <th style={th}>#</th>
                    <th style={th}>Date</th>
                    <th style={th}>Type</th>
                    <th style={th}>Eye</th>
                    <th style={th}>Trials</th>
                    <th style={th}>Accuracy</th>
                    <th style={th}>Median RT</th>
                    <th style={th}>Start level</th>
                    <th style={th}>End level</th>
                    <th style={th}>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {trainings.map((s) => {
                    const st = sessionStats(trialsBySession.get(s.id) ?? []);
                    return (
                      <tr key={s.id}>
                        <td style={td}>{s.session_number}</td>
                        <td style={td}>{new Date(s.started_at).toLocaleString()}</td>
                        <td style={td}>{s.training_type === "training1" ? "Training 1" : "Training 2"}</td>
                        <td style={td}>{s.eye}</td>
                        <td style={td}>{st.trials}</td>
                        <td style={td}>{st.accuracy === null ? "-" : `${(st.accuracy * 100).toFixed(0)}%`}</td>
                        <td style={td}>{st.medianRt === null ? "-" : `${st.medianRt.toFixed(0)} ms`}</td>
                        <td style={td}>{s.start_level ?? "-"}</td>
                        <td style={td}>{s.end_level ?? "-"}</td>
                        <td style={td}>{s.stop_reason ?? "unfinished"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      <div className="card">
        <h3>4. Clinical measurements</h3>
        {visits.length === 0 ? (
          <p>No visits entered yet.</p>
        ) : (
          <div style={scroll}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  <th style={th}>Visit</th>
                  <th style={th}>Date</th>
                  <th style={th}>AL OD (mm)</th>
                  <th style={th}>Change</th>
                  <th style={th}>AL OS (mm)</th>
                  <th style={th}>Change</th>
                  <th style={th}>SE OD (D)</th>
                  <th style={th}>Change</th>
                  <th style={th}>SE OS (D)</th>
                  <th style={th}>Change</th>
                </tr>
              </thead>
              <tbody>
                {visits.map((v) => {
                  const base = v.visit_day === 0 ? undefined : day0;
                  return (
                    <tr key={v.id}>
                      <td style={td}>Day {v.visit_day}</td>
                      <td style={td}>{v.visit_date}</td>
                      <td style={td}>{v.axial_length_od_mm === null ? "-" : v.axial_length_od_mm.toFixed(2)}</td>
                      <td style={td}>{changeText(v.axial_length_od_mm, base?.axial_length_od_mm, 2)}</td>
                      <td style={td}>{v.axial_length_os_mm === null ? "-" : v.axial_length_os_mm.toFixed(2)}</td>
                      <td style={td}>{changeText(v.axial_length_os_mm, base?.axial_length_os_mm, 2)}</td>
                      <td style={td}>{v.se_od_d === null ? "-" : v.se_od_d.toFixed(2)}</td>
                      <td style={td}>{changeText(v.se_od_d, base?.se_od_d, 2)}</td>
                      <td style={td}>{v.se_os_d === null ? "-" : v.se_os_d.toFixed(2)}</td>
                      <td style={td}>{changeText(v.se_os_d, base?.se_os_d, 2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="hint">Change is measured from the Day 0 visit. Axial length changes slowly and measurements vary, so judge them with the optometrist.</p>

        <h3 style={{ marginTop: "1.25rem" }}>Enter or edit a visit</h3>
        <form onSubmit={submitVisit}>
          <div className="row">
            <Field label="Visit">
              <select value={day} onChange={(e) => loadDay(e.target.value)}>
                {FOLLOW_UP.visitDays.map((d) => (
                  <option key={d} value={String(d)}>
                    Day {d}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Visit date">
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
          </div>
          <div className="row">
            <Field label="Axial length OD (mm)" hint="15 to 40">
              <input type="number" step="0.01" value={alOd} onChange={(e) => setAlOd(e.target.value)} />
            </Field>
            <Field label="Axial length OS (mm)" hint="15 to 40">
              <input type="number" step="0.01" value={alOs} onChange={(e) => setAlOs(e.target.value)} />
            </Field>
            <Field label="Cycloplegic SE OD (D)" hint="-30 to 30">
              <input type="number" step="0.25" value={seOd} onChange={(e) => setSeOd(e.target.value)} />
            </Field>
            <Field label="Cycloplegic SE OS (D)" hint="-30 to 30">
              <input type="number" step="0.25" value={seOs} onChange={(e) => setSeOs(e.target.value)} />
            </Field>
          </div>
          <Field label="Notes (optional)">
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          {formError !== "" && <div className="alert alert-bad">{formError}</div>}
          {formOk !== "" && <div className="alert alert-ok">{formOk}</div>}
          <button type="submit" className="btn-primary btn-lg">
            Save visit
          </button>
        </form>
      </div>
    </div>
  );
}