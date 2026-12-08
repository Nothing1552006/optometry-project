// src/lib/supabase.ts
// The single Supabase client for the whole app.
// Only the PUBLIC (anon / publishable) key belongs in a browser app. Privacy
// is enforced by the row-level security policies in supabase/schema.sql.

import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** True if a key is a secret/service-role key, which must never ship in a browser. */
function isSecretKey(value: string): boolean {
  if (value.startsWith("sb_secret_")) return true;
  const parts = value.split(".");
  if (parts.length !== 3) return false;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(base64)) as { role?: string };
    return payload.role === "service_role";
  } catch {
    return false;
  }
}

if (!url || !key) {
  throw new Error(
    "Supabase is not configured: set VITE_SUPABASE_URL and " +
      "VITE_SUPABASE_ANON_KEY in .env.local, then restart npm run dev.",
  );
}
if (isSecretKey(key)) {
  throw new Error(
    "VITE_SUPABASE_ANON_KEY is a secret key. Use the anon/publishable key " +
      "instead. A secret key bypasses all privacy rules.",
  );
}

export const supabase = createClient(url, key);