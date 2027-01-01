/** The person's Semitree account, as the app's native side tells it (desktop/src-tauri/src/account). No token ever comes here. */
import { invoke, isTauri, type InvokeArgs } from "@tauri-apps/api/core";
import type { OpenConflict } from "./sync";
import { callbackErrorMessage } from "@/lib/auth/errors";
import { codeMessage } from "@/lib/auth/provider";

export type SessionState = "not-signed-in" | "online" | "offline" | "revalidate" | "expired" | "logged-out";

export interface Account {
  id: string;
  email: string;
  name: string;
  username: string | null;
  role: string | null;
  onboarded: boolean;
  /** Projects on this Mac, the trash included. */
  projects: number;
  lastAuthenticated: string;
  lastValidated: string;
  lastSynchronized: string | null;
  workspace: string;
}

export interface AccountStatus {
  state: SessionState;
  /** False in a build made without the address of Semitree's accounts. */
  available: boolean;
  checking: boolean;
  account: Account | null;
  /** Signed-out accounts that still have projects on this Mac. */
  others: Account[];
  /** While signed in: projects made without an account, which can be moved into it. */
  withoutAccount: number | null;
  keychain: string | null;
  /** Said once. */
  note: string | null;
}

/** How a project that is kept in the account too stands (src-tauri/src/sync/records.rs). */
export interface SyncState {
  project: string;
  paused: boolean;
  status: "waiting" | "synced" | "conflict" | "deleted" | "gone" | "error";
  message: string | null;
  syncedAt: string | null;
  revision: number | null;
  /** The newest revision the account was seen at. */
  thereRevision: number | null;
  conflicts: OpenConflict[];
  /** Changed files not sent yet. */
  waiting: number;
  sending: boolean;
  largeFiles: number;
  downloads: number;
  /** Deletions that wait for the person to confirm them. */
  held: number;
  keepOffline: boolean;
}

export function syncText(s: SyncState, online: boolean): string {
  if (s.paused) return "Paused";
  if (s.status === "conflict") return "Needs your choice";
  if (s.status === "deleted") return "In the trash there";
  if (s.status === "gone") return "Deleted from your account";
  if (s.status === "error") return "Couldn't sync";
  if (s.held) return "Files disappeared";
  if (s.status === "synced" && !s.waiting && !s.sending) return "Synced";
  return online ? "Syncing" : "Waiting for a connection";
}

export interface CloudProject {
  id: string;
  name: string;
  language: string;
  revision: number;
  updated_at: string;
}

export interface Failure {
  code: string;
  message: string;
  status?: number;
}

/** Like call() in bridge.ts, for the account's commands: a refusal has a code. */
export async function callAccount<T = void>(command: string, args?: InvokeArgs): Promise<{ data: T; failure: null } | { data: null; failure: Failure }> {
  if (!isTauri()) return { data: null, failure: { code: "local", message: "This page works only inside the Semitree Chip Lab app." } };
  try {
    return { data: await invoke<T>(command, args), failure: null };
  } catch (e) {
    return { data: null, failure: e && typeof e === "object" && "code" in e ? (e as Failure) : { code: "local", message: String(e) } };
  }
}

/** Codes the app itself gives, with a message made for the person. The rest are Supabase's, in the website's own words. */
const OWN = new Set(["network", "local", "keychain", "not_configured", "cancelled", "browser_timeout", "invalid_code", "invalid_email", "too_many_tries", "not_confirmed", "signed_out", "session_expired"]);

export function failureMessage(f: Failure): string {
  if (OWN.has(f.code)) return f.message;
  if (f.code === "access_denied" || f.code === "server_error") return callbackErrorMessage(f.code, f.message);
  if (f.status && f.status >= 500) return "Semitree's sign-in service has a problem at the moment. Try again in a few minutes.";
  return codeMessage(f) ?? f.message;
}

export const STATE_LABEL: Record<SessionState, string> = {
  "not-signed-in": "Not signed in",
  online: "Signed in",
  offline: "Offline",
  revalidate: "Connect to confirm",
  expired: "Session ended",
  "logged-out": "Signed out",
};

export function stateText(s: AccountStatus): string {
  switch (s.state) {
    case "online":
      return "Your session is confirmed with Semitree.";
    case "offline":
      return s.checking ? "Checking your session with Semitree…" : "Semitree can't be reached. Your projects on this Mac work as usual, and the app reconnects by itself.";
    case "revalidate":
      return `${s.keychain ? "The saved session can't be read from the Keychain." : "Semitree hasn't confirmed your session for over 30 days."} Your projects on this Mac still work. Connect to the internet and choose Check now, or sign in again.`;
    case "expired":
      return "Your session has ended. Your projects on this Mac still work. Sign in again to use your account.";
    case "logged-out":
      return "You signed out. Projects you make now belong to no account.";
    default:
      return "You can work without an account. Projects you make now belong to no account until you move them into one.";
  }
}
