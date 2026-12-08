// src/pages/Login.tsx
import { useState } from "react";
import { signIn, signUp } from "../lib/auth";

type Mode = "signin" | "signup";

export default function Login() {
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function submit(): Promise<void> {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (mode === "signup") {
        const signedIn = await signUp(email, password);
        if (!signedIn) {
          setNotice("Account created. Check your email to confirm it, then sign in.");
          setMode("signin");
        }
      } else {
        await signIn(email, password);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const field = { display: "block", width: "100%", padding: "0.6rem", fontSize: "1rem", margin: "0.25rem 0 0.75rem" };

  return (
    <div style={{ maxWidth: 380, margin: "3rem auto", fontFamily: "sans-serif", textAlign: "left" }}>
      <h2>{mode === "signin" ? "Sign in" : "Create account"}</h2>
      <label>
        Email
        <input
          type="email"
          value={email}
          autoComplete="email"
          style={field}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <label>
        Password (8+ characters)
        <input
          type="password"
          value={password}
          autoComplete={mode === "signin" ? "current-password" : "new-password"}
          style={field}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !busy) void submit();
          }}
        />
      </label>
      <button
        disabled={busy}
        onClick={() => void submit()}
        style={{ padding: "0.6rem 1.2rem", fontSize: "1rem" }}
      >
        {mode === "signin" ? "Sign in" : "Create account"}
      </button>{" "}
      <button
        disabled={busy}
        onClick={() => {
          setMode(mode === "signin" ? "signup" : "signin");
          setError("");
          setNotice("");
        }}
        style={{ padding: "0.6rem 1.2rem", fontSize: "1rem" }}
      >
        {mode === "signin" ? "Need an account?" : "Have an account?"}
      </button>
      {error !== "" && <p style={{ color: "crimson" }}>{error}</p>}
      {notice !== "" && <p style={{ color: "seagreen" }}>{notice}</p>}
    </div>
  );
}