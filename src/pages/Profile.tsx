// src/pages/Profile.tsx
import { useState } from "react";
import type { FormEvent } from "react";
import { PILOT_MODE } from "../config";
import { createPatient, getCurrentPatient } from "../lib/store";
import { Field, Stat } from "../ui";

// DRAFT consent wording. Replace with the ethics-committee text before real
// use, and change CONSENT_VERSION so each record shows which text was agreed.
const CONSENT_VERSION = "draft-0.1";
const CONSENT_LINES: readonly string[] = [
  "This is a vision training study using on-screen patterns (Gabor patches).",
  "The tasks are short and can be stopped at any time.",
  "Only a participant code is stored with the results. Name and contact details are kept separately.",
  "Taking part is voluntary and does not affect eye care.",
];

const MIN_AGE = 3;
const MAX_AGE = 25;

const SEX_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
  { value: "other", label: "Other" },
  { value: "not_stated", label: "Prefer not to say" },
];

const REFRACTIVE_OPTIONS: readonly string[] = [
  "Emmetropia (no refractive error)",
  "Myopia",
  "Hyperopia",
  "Astigmatism",
  "Myopic astigmatism",
  "Hyperopic astigmatism",
  "Anisometropia",
  "Other",
];

interface ProfileProps {
  onBack: () => void;
  onNext: () => void;
  onChange: () => void;
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export default function Profile({ onBack, onNext, onChange }: ProfileProps) {
  const [saved, setSaved] = useState(() => getCurrentPatient());
  const [error, setError] = useState("");

  const [age, setAge] = useState("");
  const [sex, setSex] = useState("");
  const [refractive, setRefractive] = useState("");
  const [prescription, setPrescription] = useState("");
  const [history, setHistory] = useState("");
  const [consent, setConsent] = useState(false);

  function handleSubmit(ev: FormEvent<HTMLFormElement>): void {
    ev.preventDefault();
    setError("");

    const ageNumber = Number(age);
    if (age.trim() === "" || !Number.isInteger(ageNumber) || ageNumber < MIN_AGE || ageNumber > MAX_AGE) {
      setError(`Age must be a whole number from ${MIN_AGE} to ${MAX_AGE}.`);
      return;
    }
    if (sex === "") {
      setError("Choose sex.");
      return;
    }
    if (refractive === "") {
      setError("Choose the refractive error.");
      return;
    }
    if (!consent) {
      setError("Consent must be ticked before anything is saved.");
      return;
    }

    try {
      const patient = createPatient({
        age_years: ageNumber,
        sex,
        refractive_error: refractive,
        prescription: prescription.trim() === "" ? null : prescription.trim(),
        previous_myopia_history: history.trim() === "" ? null : history.trim(),
        consent_version: CONSENT_VERSION,
        consent_given_at: new Date().toISOString(),
        is_test: PILOT_MODE,
      });
      setSaved(patient);
      onChange();
    } catch (e: unknown) {
      setError(errorMessage(e));
    }
  }

  if (saved !== null) {
    return (
      <div className="page">
        <div className="topbar">
          <button onClick={onBack}>Back to home</button>
          <h2>Patient details saved</h2>
        </div>
        <div className="card">
          <div className="muted">Patient code</div>
          <div className="code">{saved.participant_code}</div>
          <div className="stats">
            <Stat label="Age (years)" value={String(saved.age_years)} />
            <Stat label="Sex" value={saved.sex} />
            <Stat label="Refractive error" value={saved.refractive_error} />
            <Stat label="Prescription" value={saved.prescription ?? "-"} />
            <Stat label="Myopia history" value={saved.previous_myopia_history ?? "-"} />
            <Stat label="Consent" value={new Date(saved.consent_given_at).toLocaleString()} />
          </div>
          {saved.is_test && <div className="alert alert-warn">Saved as TEST data</div>}
          <div className="actions">
            <button className="btn-primary btn-lg" onClick={onNext}>
              Continue to diagnostic test
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="topbar">
        <button onClick={onBack}>Back to home</button>
        <h2>Patient details</h2>
      </div>
      <form className="card" onSubmit={handleSubmit}>
        <div className="row">
          <Field label="Age (years)" hint={`Whole number, ${MIN_AGE} to ${MAX_AGE}`}>
            <input
              type="number"
              inputMode="numeric"
              min={MIN_AGE}
              max={MAX_AGE}
              value={age}
              onChange={(e) => setAge(e.target.value)}
            />
          </Field>
          <Field label="Sex">
            <select value={sex} onChange={(e) => setSex(e.target.value)}>
              <option value="">Choose...</option>
              {SEX_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Refractive error">
            <select value={refractive} onChange={(e) => setRefractive(e.target.value)}>
              <option value="">Choose...</option>
              {REFRACTIVE_OPTIONS.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field label="Prescription (optional)" hint="For example: OD -2.00 DS / -0.50 DC x 180; OS -1.75 DS">
          <input type="text" value={prescription} onChange={(e) => setPrescription(e.target.value)} />
        </Field>

        <Field label="Previous myopia history (optional)" hint="For example: parental myopia, age at onset, atropine or lens treatment">
          <textarea value={history} onChange={(e) => setHistory(e.target.value)} />
        </Field>

        <div className="consent">
          <b>Consent (draft wording, version {CONSENT_VERSION})</b>
          <ul>
            {CONSENT_LINES.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <label className="checkline">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            The parent or guardian has read this and agrees.
          </label>
        </div>

        {error !== "" && <div className="alert alert-bad">{error}</div>}

        <button type="submit" className="btn-primary btn-lg">
          Save patient details
        </button>
      </form>
    </div>
  );
}