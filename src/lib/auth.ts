// src/lib/auth.ts
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";

export type Role = "participant" | "researcher";

const MIN_PASSWORD_LENGTH = 8;

function checkInputs(email: string, password: string): void {
  if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
    throw new Error("Enter a valid email address");
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  }
}

/** Returns true if the user is signed in straight away, false if the email
 *  must be confirmed first. (Kept for the researcher login later.) */
export async function signUp(email: string, password: string): Promise<boolean> {
  checkInputs(email, password);
  const { data, error } = await supabase.auth.signUp({
    email: email.trim(),
    password,
  });
  if (error) throw new Error(error.message);
  return data.session !== null;
}

export async function signIn(email: string, password: string): Promise<void> {
  checkInputs(email, password);
  const { error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) throw new Error(error.message);
}

/** Pilot sign-in with no email. Gives a real user ID, so the row-level
 *  security rules still protect each child's data. Needs "Allow anonymous
 *  sign-ins" switched on in Supabase. */
export async function signInAnonymously(): Promise<void> {
  const { error } = await supabase.auth.signInAnonymously();
  if (error) throw new Error(error.message);
}

export async function signOut(): Promise<void> {
  const { error } = await supabase.auth.signOut();
  if (error) throw new Error(error.message);
}

export async function getSession(): Promise<Session | null> {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw new Error(error.message);
  return data.session;
}

/** Calls cb on every sign-in, sign-out and token refresh. Returns unsubscribe. */
export function onAuthChange(cb: (session: Session | null) => void): () => void {
  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    cb(session);
  });
  return () => data.subscription.unsubscribe();
}

export async function getMyRole(userId: string): Promise<Role | null> {
  const { data, error } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.role as Role | undefined) ?? null;
}