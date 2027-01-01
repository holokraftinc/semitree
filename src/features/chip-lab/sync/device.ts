/** This browser as a device of the account. The id is random, says nothing about the person or the computer, and is only a label. */
const KEY = "semitree.chip-lab.device";
let memory: string | null = null;

export function deviceId(): string {
  try {
    const kept = localStorage.getItem(KEY);
    if (kept && /^[0-9a-f-]{36}$/.test(kept)) return kept;
    memory ??= crypto.randomUUID();
    localStorage.setItem(KEY, memory);
  } catch {
    // Storage is blocked: this tab is a device of its own until it is closed.
    memory ??= crypto.randomUUID();
  }
  return memory!;
}

/** "Chrome on Windows". */
export function deviceName(agent = navigator.userAgent): string {
  const browser = /Edg\//.test(agent) ? "Edge" : /OPR\//.test(agent) ? "Opera" : /Firefox\//.test(agent) ? "Firefox" : /Chrome\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "Browser";
  const system = /iPhone|iPad/.test(agent) ? "iOS" : /Android/.test(agent) ? "Android" : /Windows/.test(agent) ? "Windows" : /Mac OS/.test(agent) ? "Mac" : /CrOS/.test(agent) ? "ChromeOS" : /Linux/.test(agent) ? "Linux" : "";
  return system ? `${browser} on ${system}` : browser;
}
