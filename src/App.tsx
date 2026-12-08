// src/App.tsx
import { useState } from "react";
import { PILOT_MODE } from "./config";
import {
  clearAllData,
  downloadText,
  getCurrentPatient,
  listPatients,
  sessionsCsv,
  setCurrentPatient,
  trialsCsv,
} from "./lib/store";
import Diagnostic from "./pages/Diagnostic";
import Profile from "./pages/Profile";
import Report from "./pages/Report";
import TestPage from "./pages/TestPage";

type View = "home" | "profile" | "diagnostic" | "training" | "report" | "test";

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export default function App() {
  const [view, setView] = useState<View>("home");
  const [, setTick] = useState(0);
  const [error, setError] = useState("");

  const refresh = (): void => setTick((t) => t + 1);
  const patients = listPatients();
  const patient = getCurrentPatient();

  const banner = PILOT_MODE ? (
    <div className="testbanner">TEST MODE: no real participant data</div>
  ) : null;

  function run(action: () => void): void {
    try {
      setError("");
      action();
      refresh();
    } catch (e: unknown) {
      setError(errorMessage(e));
    }
  }

  if (view === "profile") {
    return (
      <>
        {banner}
        <Profile
          onBack={() => setView("home")}
          onNext={() => setView("diagnostic")}
          onChange={refresh}
        />
      </>
    );
  }

  if (view === "diagnostic") {
    return (
      <>
        {banner}
        <Diagnostic onBack={() => setView("home")} />
      </>
    );
  }

  if (view === "report") {
    return (
      <>
        {banner}
        <Report onBack={() => setView("home")} />
      </>
    );
  }

  if (view === "test") {
    return (
      <>
        {banner}
        <div className="page">
          <div className="topbar">
            <button onClick={() => setView("home")}>Back to home</button>
            <h2>Gabor test page</h2>
          </div>
        </div>
        <TestPage />
      </>
    );
  }

  return (
    <>
      {banner}
      <div className="page">
        <h1>Vision Training</h1>
        <p className="muted">Gabor patch diagnostic and training</p>

        <div className="card">
          <div className="topbar" style={{ marginBottom: 0 }}>
            <div>
              <div className="muted">Current patient</div>
              <div className="code">{patient === null ? "None" : patient.participant_code}</div>
            </div>
            {patients.length > 0 && (
              <select
                value={patient?.id ?? ""}
                onChange={(e) => run(() => setCurrentPatient(e.target.value === "" ? null : e.target.value))}
                style={{ padding: "0.6rem", fontSize: "1rem", borderRadius: 8 }}
              >
                <option value="">Choose patient...</option>
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.participant_code} (age {p.age_years})
                  </option>
                ))}
              </select>
            )}
            <button
              onClick={() => {
                run(() => setCurrentPatient(null));
                setView("profile");
              }}
            >
              New patient
            </button>
          </div>
        </div>

        {error !== "" && <div className="alert alert-bad">{error}</div>}

        <div className="tiles">
          <button className="tile" onClick={() => setView("profile")}>
            <b>1. Patient details</b>
            <small>Age, medical history and consent</small>
          </button>
          <button className="tile" disabled={patient === null} onClick={() => setView("diagnostic")}>
            <b>2. Diagnostic test</b>
            <small>{patient === null ? "Save patient details first" : "Finds the starting level"}</small>
          </button>
          <button className="tile" disabled>
            <b>3. Training</b>
            <small>Coming next</small>
          </button>
          <button className="tile" disabled={patient === null} onClick={() => setView("report")}>
            <b>4. Report</b>
            <small>{patient === null ? "Save patient details first" : "Results and CSV export"}</small>
          </button>
          <button className="tile" onClick={() => setView("test")}>
            <b>Gabor test page</b>
            <small>Check the stimulus and timing</small>
          </button>
        </div>

        <div className="card">
          <h3>Data (saved in this browser)</h3>
          <div className="actions" style={{ marginTop: 0 }}>
            <button onClick={() => run(() => downloadText("trials_all.csv", trialsCsv()))}>
              Download all trials CSV
            </button>
            <button onClick={() => run(() => downloadText("sessions_all.csv", sessionsCsv()))}>
              Download all sessions CSV
            </button>
            <button
              className="btn-danger"
              onClick={() => {
                if (window.confirm("Delete ALL patients, sessions and trials from this browser? Download the CSV files first.")) {
                  run(clearAllData);
                }
              }}
            >
              Clear all test data
            </button>
          </div>
          <p className="hint" style={{ marginTop: "0.75rem" }}>
            Use the same computer and the same Chrome profile for every session. Clearing browser data deletes the records.
          </p>
        </div>
      </div>
    </>
  );
}