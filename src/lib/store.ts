// src/lib/store.ts
// Local storage backend for the pilot. Same fields as supabase/schema.sql so
// the data can be moved to Supabase later.

export interface PatientRecord {
  id: string;
  participant_code: string;
  age_years: number;
  sex: string;
  refractive_error: string;
  prescription: string | null;
  previous_myopia_history: string | null;
  consent_version: string;
  consent_given_at: string;
  is_test: boolean;
  created_at: string;
}

export type TrainingType = "diagnostic" | "training1" | "training2";
export type SessionPhase = "baseline" | "training" | "post_training";
export type SessionEye = "OD" | "OS" | "binocular";

export interface SessionRecord {
  id: string;
  participant_id: string;
  session_number: number;
  training_type: TrainingType;
  phase: SessionPhase;
  eye: SessionEye;
  started_at: string;
  ended_at: string | null;
  start_level: number | null;
  end_level: number | null;
  stop_reason: string | null;
  answer_task: "position" | "orientation";
  screen_width_cm: number;
  screen_width_px: number;
  viewing_distance_cm: number;
  refresh_hz: number;
  device_pixel_ratio: number;
  app_version: string;
  config_snapshot: Record<string, unknown> | null;
  is_test: boolean;
}

export interface TrialRecord {
  id: string;
  session_id: string;
  participant_id: string;
  trial_index: number;
  is_practice: boolean;
  trial_time: string;
  training_type: TrainingType;
  level: number;
  spatial_frequency_cpd: number;
  contrast: number;
  orientation_deg: number;
  eccentricity_x_deg: number;
  eccentricity_y_deg: number;
  size_deg: number;
  requested_duration_ms: number;
  measured_duration_ms: number;
  shown: string;
  response: string;
  correct: boolean;
  response_time_ms: number;
  warnings: string[];
  is_test: boolean;
}

export interface StoredSettings {
  widthCm: string;
  distanceCm: string;
}

export type NewPatient = Omit<PatientRecord, "id" | "participant_code" | "created_at">;
export type NewSession = Omit<
  SessionRecord,
  "id" | "session_number" | "started_at" | "ended_at" | "end_level" | "stop_reason"
>;
export type NewTrial = Omit<TrialRecord, "id">;

const KEYS = {
  patients: "gabor.patients",
  current: "gabor.currentPatient",
  sessions: "gabor.sessions",
  trials: "gabor.trials",
  settings: "gabor.settings",
} as const;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    throw new Error(
      "Could not save data in this browser (storage full or blocked). " +
        "Download the CSV files and clear old data.",
    );
  }
}

function newId(): string {
  return crypto.randomUUID();
}

// Patients ------------------------------------------------------------------

export function listPatients(): PatientRecord[] {
  return read<PatientRecord[]>(KEYS.patients, []);
}

export function getCurrentPatient(): PatientRecord | null {
  const id = localStorage.getItem(KEYS.current);
  if (id === null) return null;
  return listPatients().find((p) => p.id === id) ?? null;
}

export function setCurrentPatient(id: string | null): void {
  try {
    if (id === null) localStorage.removeItem(KEYS.current);
    else localStorage.setItem(KEYS.current, id);
  } catch {
    throw new Error("Could not switch patient (browser storage blocked)");
  }
}

export function createPatient(input: NewPatient): PatientRecord {
  const patients = listPatients();
  const highest = patients.reduce((m, p) => {
    const n = Number(p.participant_code.slice(1));
    return Number.isFinite(n) && n > m ? n : m;
  }, 0);
  const patient: PatientRecord = {
    ...input,
    id: newId(),
    participant_code: `P${String(highest + 1).padStart(4, "0")}`,
    created_at: new Date().toISOString(),
  };
  write(KEYS.patients, [...patients, patient]);
  setCurrentPatient(patient.id);
  return patient;
}

// Sessions and trials ---------------------------------------------------------

export function listSessions(participantId?: string): SessionRecord[] {
  const all = read<SessionRecord[]>(KEYS.sessions, []);
  return participantId === undefined
    ? all
    : all.filter((s) => s.participant_id === participantId);
}

export function listTrials(participantId?: string): TrialRecord[] {
  const all = read<TrialRecord[]>(KEYS.trials, []);
  return participantId === undefined
    ? all
    : all.filter((t) => t.participant_id === participantId);
}

export function createSession(input: NewSession): SessionRecord {
  const all = read<SessionRecord[]>(KEYS.sessions, []);
  const highest = all
    .filter((s) => s.participant_id === input.participant_id)
    .reduce((m, s) => Math.max(m, s.session_number), 0);
  const session: SessionRecord = {
    ...input,
    id: newId(),
    session_number: highest + 1,
    started_at: new Date().toISOString(),
    ended_at: null,
    end_level: null,
    stop_reason: null,
  };
  write(KEYS.sessions, [...all, session]);
  return session;
}

export function finishSession(id: string, patch: Partial<SessionRecord>): void {
  const all = read<SessionRecord[]>(KEYS.sessions, []);
  const next = all.map((s) => (s.id === id ? { ...s, ...patch } : s));
  write(KEYS.sessions, next);
}

export function addTrial(input: NewTrial): TrialRecord {
  const all = read<TrialRecord[]>(KEYS.trials, []);
  const trial: TrialRecord = { ...input, id: newId() };
  write(KEYS.trials, [...all, trial]);
  return trial;
}

// Settings ----------------------------------------------------------------------

export function getSettings(): StoredSettings | null {
  return read<StoredSettings | null>(KEYS.settings, null);
}

export function saveSettings(settings: StoredSettings): void {
  write(KEYS.settings, settings);
}

export function clearAllData(): void {
  for (const key of Object.values(KEYS)) localStorage.removeItem(key);
  localStorage.removeItem(CLINICAL_KEY);
}

// CSV -----------------------------------------------------------------------------

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = Array.isArray(value)
    ? value.join(" | ")
    : typeof value === "object"
      ? JSON.stringify(value)
      : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(
  rows: readonly Record<string, unknown>[],
  columns: readonly string[],
): string {
  const lines = [columns.join(",")];
  for (const row of rows) {
    lines.push(columns.map((c) => csvCell(row[c])).join(","));
  }
  return lines.join("\r\n");
}

const TRIAL_COLUMNS = [
  "participant_code", "session_number", "trial_index", "is_practice",
  "trial_time", "training_type", "level", "spatial_frequency_cpd", "contrast",
  "orientation_deg", "eccentricity_x_deg", "eccentricity_y_deg", "size_deg",
  "requested_duration_ms", "measured_duration_ms", "shown", "response",
  "correct", "response_time_ms", "warnings", "is_test",
] as const;

const SESSION_COLUMNS = [
  "participant_code", "session_number", "training_type", "phase", "eye",
  "started_at", "ended_at", "start_level", "end_level", "stop_reason",
  "answer_task", "baseline_level", "threshold", "best_level", "accuracy",
  "median_rt_ms", "screen_width_cm", "screen_width_px", "viewing_distance_cm",
  "refresh_hz", "device_pixel_ratio", "app_version", "is_test",
] as const;

function codeMap(): Map<string, string> {
  return new Map(listPatients().map((p) => [p.id, p.participant_code]));
}

export function trialsCsv(participantId?: string): string {
  const codes = codeMap();
  const sessions = new Map(listSessions().map((s) => [s.id, s.session_number]));
  const rows = listTrials(participantId).map((t) => ({
    ...t,
    participant_code: codes.get(t.participant_id) ?? "",
    session_number: sessions.get(t.session_id) ?? "",
  }));
  return toCsv(rows, TRIAL_COLUMNS);
}

export function sessionsCsv(participantId?: string): string {
  const codes = codeMap();
  const rows = listSessions(participantId).map((s) => {
    const raw = s.config_snapshot?.["result"];
    const r: Record<string, unknown> =
      typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
    return {
      ...s,
      participant_code: codes.get(s.participant_id) ?? "",
      baseline_level: r["baselineLevel"],
      threshold: r["threshold"],
      best_level: r["bestLevel"],
      accuracy: r["accuracy"],
      median_rt_ms: r["medianRtMs"],
    };
  });
  return toCsv(rows, SESSION_COLUMNS);
}

export function downloadText(filename: string, text: string): void {
  const blob = new Blob(["\ufeff", text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
// Clinical visits (Day 0, 14, 30, 60; entered by the researcher) ------------------

export interface ClinicalVisitRecord {
  id: string;
  participant_id: string;
  visit_day: number;
  visit_date: string;
  axial_length_od_mm: number | null;
  axial_length_os_mm: number | null;
  se_od_d: number | null;
  se_os_d: number | null;
  notes: string | null;
  is_test: boolean;
  created_at: string;
}

export type NewVisit = Omit<ClinicalVisitRecord, "id" | "created_at">;

const CLINICAL_KEY = "gabor.clinical";

export function listVisits(participantId?: string): ClinicalVisitRecord[] {
  const all = read<ClinicalVisitRecord[]>(CLINICAL_KEY, []);
  const rows =
    participantId === undefined
      ? all
      : all.filter((v) => v.participant_id === participantId);
  return [...rows].sort((a, b) => a.visit_day - b.visit_day);
}

/** One record per patient and visit day: saving again replaces it. */
export function saveVisit(input: NewVisit): ClinicalVisitRecord {
  const all = read<ClinicalVisitRecord[]>(CLINICAL_KEY, []);
  const existing = all.find(
    (v) => v.participant_id === input.participant_id && v.visit_day === input.visit_day,
  );
  const record: ClinicalVisitRecord = {
    ...input,
    id: existing?.id ?? newId(),
    created_at: existing?.created_at ?? new Date().toISOString(),
  };
  const next =
    existing === undefined
      ? [...all, record]
      : all.map((v) => (v.id === existing.id ? record : v));
  write(CLINICAL_KEY, next);
  return record;
}

const VISIT_COLUMNS = [
  "participant_code", "visit_day", "visit_date", "axial_length_od_mm",
  "axial_length_os_mm", "se_od_d", "se_os_d", "notes", "is_test",
] as const;

export function visitsCsv(participantId?: string): string {
  const codes = codeMap();
  const rows = listVisits(participantId).map((v) => ({
    ...v,
    participant_code: codes.get(v.participant_id) ?? "",
  }));
  return toCsv(rows, VISIT_COLUMNS);
}