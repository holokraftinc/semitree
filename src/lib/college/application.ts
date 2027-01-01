/** Checks on the registration form, before the database makes its own. */
import type { Application } from "./api";

export type ApplicationErrors = Partial<Record<keyof Application | "logo", string>>;
export const EMAIL = /^[^@\s,;<>"]+@[^@\s,;<>"]+\.[^@\s,;<>".]+$/;

/** "college.edu" is a website too. */
export function tidyWebsite(s: string): string {
  const v = s.trim();
  return !v || /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
}

export function websiteError(s: string): string | undefined {
  try {
    const u = new URL(s);
    if ((u.protocol === "http:" || u.protocol === "https:") && u.hostname.includes(".") && !/\s/.test(s) && s.length <= 300) return undefined;
  } catch {
    // Not an address.
  }
  return "Enter a web address like https://www.college.edu.";
}

export function applicationErrors(a: Application): ApplicationErrors {
  const e: ApplicationErrors = {};
  const need = (k: keyof Application, min: number, words: string) => {
    if (a[k].trim().length < min) e[k] = words;
  };
  need("name", 3, "Enter the college's full name.");
  need("country", 2, "Enter the country.");
  need("state", 2, "Enter the state.");
  need("city", 2, "Enter the city.");
  need("address", 5, "Enter the address.");
  need("contact_name", 2, "Enter the name of the contact person.");
  for (const k of ["official_email", "contact_email"] as const) if (!EMAIL.test(a[k].trim())) e[k] = "Enter an email address like name@college.edu.";
  const site = websiteError(a.website);
  if (site) e.website = site;
  return e;
}
