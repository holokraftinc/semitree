/**
 * The academic-mail request handler: college invitations and notices by email. Its outside world is passed in, so it is unit
 * tested without Deno, an email provider or a Supabase project (mail.test.ts). ../../academic-mail/index.ts wires it up.
 *
 *   - The browser of a signed-in person sends the secrets of the invitation links it has just made. The database
 *     (academic_mail_invitations, migration 29) checks that this person may send them, limits how often, and answers with the
 *     addresses. So nobody can use this function to mail an address or a text of their own choice.
 *   - "notices" sends the notifications that this person's own actions caused (an approval, an accepted invitation, a
 *     deactivated membership). The database hands each one out once.
 *   - The provider's key is an Edge Function secret. Without it nothing is claimed or sent and the answer says configured: false,
 *     so the page can offer the link to copy instead.
 */
export interface MailConfig {
  apiKey: string;
  /** "Semitree <colleges@semitree.in>": an address on a domain verified with the provider. */
  from: string;
  replyTo: string;
  /** https://semitree.in. Links always point here, never at the caller's origin. */
  siteUrl: string;
  /** Resend's batch endpoint (a test server in tests). */
  apiUrl: string;
  allowedOrigins: string[];
}

export interface MailDeps {
  config: MailConfig;
  fetch(url: string, init: RequestInit): Promise<Response>;
  userIdFor(token: string): Promise<string | null>;
  rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T>;
}

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export function mailConfigFrom(env: (k: string) => string | undefined): MailConfig {
  return {
    apiKey: env("RESEND_API_KEY") ?? "",
    from: env("ACADEMIC_MAIL_FROM") ?? "",
    replyTo: env("ACADEMIC_MAIL_REPLY_TO") ?? "",
    siteUrl: (env("SITE_URL") ?? "https://semitree.in").replace(/\/+$/, ""),
    apiUrl: env("RESEND_API_URL") ?? "https://api.resend.com/emails/batch",
    allowedOrigins: (env("ALLOWED_ORIGINS") ?? "https://semitree.in,https://www.semitree.in").split(",").map((s) => s.trim()).filter(Boolean),
  };
}

export const isMailConfigured = (c: MailConfig) => !!(c.apiKey && c.from);

const ROLE: Record<string, string> = {
  institution_admin: "a college administrator",
  department_admin: "a department administrator",
  faculty: "a teacher",
  teaching_assistant: "a teaching assistant",
  student: "a student",
};

/** One line, no control characters: these values were typed by people and go into a subject line. */
const line = (s: unknown, max = 200) =>
  String(s ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .trim()
    .slice(0, max);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function compose(to: string, subject: string, paragraphs: string[], action: { label: string; url: string }, footer: string): Mail {
  return {
    to,
    subject: line(subject, 180),
    text: `${paragraphs.join("\n\n")}\n\n${action.label}: ${action.url}\n\n${footer}\n`,
    html:
      `<div style="font-family:system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;line-height:1.5;color:#0f172a;max-width:520px">` +
      paragraphs.map((p) => `<p>${esc(p)}</p>`).join("") +
      `<p><a href="${esc(action.url)}" style="display:inline-block;background:#0f766e;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">${esc(action.label)}</a></p>` +
      `<p style="font-size:13px;color:#475569">${esc(footer)}</p></div>`,
  };
}

export interface InvitationMail {
  id: string;
  token: string;
  email: string;
  name: string | null;
  role: string;
  institution: string;
  department: string | null;
  expires_at: string;
}

export function invitationMail(v: InvitationMail, siteUrl: string): Mail {
  const college = line(v.institution);
  const until = new Date(v.expires_at).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
  return compose(
    v.email,
    `${college} invited you to Semitree`,
    [
      v.name ? `Hello ${line(v.name)},` : "Hello,",
      `${college} invited you to join as ${ROLE[v.role] ?? "a member"}${v.department ? ` in ${line(v.department)}` : ""} on Semitree Chip Lab.`,
      `Sign in with ${v.email}. If you don't have a Semitree account yet, create one with this address first.`,
    ],
    { label: "Open the invitation", url: `${siteUrl}/college/invitation/#t=${v.token}` },
    `The link works once, until ${until}, and only for ${v.email}. If you didn't expect this, you can ignore it.`,
  );
}

export interface Notice {
  id: string;
  kind: string;
  email: string;
  data: Record<string, unknown>;
}

export function noticeMail(n: Notice, siteUrl: string): Mail | null {
  const college = line(n.data.institution) || "Your college";
  const role = ROLE[String(n.data.role)] ?? "a member";
  const who = line(n.data.name) || "Somebody";
  const note = line(n.data.note, 500);
  const withNote = (s: string) => (note ? [s, `Note from Semitree: ${note}`] : [s]);
  const texts: Record<string, [string, string[]] | undefined> = {
    invitation_accepted: [`${who} joined ${college}`, [`${who} accepted your invitation and joined ${college} as ${role}.`]],
    invitation_declined: [`${who} declined the invitation to ${college}`, [`${who} declined your invitation to join ${college} as ${role}.`]],
    membership_added: [`You were added to ${college}`, [`${college} added you as ${role} on Semitree Chip Lab.`]],
    membership_changed: {
      active: [`Your access to ${college} is on again`, [`${college} reactivated your membership as ${role}.`]],
      suspended: [`Your access to ${college} was switched off`, [`${college} deactivated your membership as ${role}. Your Semitree account and your own designs are not affected.`]],
      removed: [`You were removed from ${college}`, [`${college} ended your membership as ${role}. Your Semitree account and your own designs are not affected.`]],
    }[String(n.data.status)] as [string, string[]] | undefined,
    college_approved: [`${college} is approved on Semitree`, withNote(`${college} is approved. Its administrators can now add departments, teachers and students.`)],
    college_rejected: [`${college} was not approved on Semitree`, withNote(`We could not approve the registration of ${college}.`)],
    college_suspended: [`${college} was suspended on Semitree`, withNote(`${college} is suspended for now. Nothing was deleted.`)],
  };
  const t = texts[n.kind];
  return t ? compose(n.email, t[0], t[1], { label: "Open Semitree", url: `${siteUrl}/college/` }, "You get this because you use Semitree with this college.") : null;
}

/** Sends one batch. True when the provider took all of it. */
async function send(mails: Mail[], deps: MailDeps): Promise<boolean> {
  const { config } = deps;
  try {
    const r = await deps.fetch(config.apiUrl, {
      method: "POST",
      headers: { authorization: `Bearer ${config.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify(mails.map((m) => ({ from: config.from, to: [m.to], subject: m.subject, text: m.text, html: m.html, ...(config.replyTo ? { reply_to: config.replyTo } : {}) }))),
      signal: AbortSignal.timeout(20_000),
    });
    // The status only: the provider's answer can repeat addresses.
    if (!r.ok) console.error(`academic-mail: the provider answered ${r.status}`);
    return r.ok;
  } catch {
    console.error("academic-mail: the provider could not be reached");
    return false;
  }
}

const MAX_BODY = 20_000;

export async function handleMail(req: Request, deps: MailDeps): Promise<Response> {
  const { config } = deps;
  const origin = req.headers.get("origin");
  const headers = {
    "access-control-allow-origin": origin && config.allowedOrigins.includes(origin) ? origin : (config.allowedOrigins[0] ?? ""),
    "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
    "access-control-allow-methods": "POST, OPTIONS",
    vary: "origin",
    "cache-control": "no-store",
  };
  const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...headers, "content-type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return answer(405, { error: "method" });
  if (origin && !config.allowedOrigins.includes(origin)) return answer(403, { error: "origin" });

  const auth = req.headers.get("authorization") ?? "";
  const user = auth.startsWith("Bearer ") ? await deps.userIdFor(auth.slice(7)) : null;
  if (!user) return answer(401, { error: "sign_in_required" });

  const raw = await req.text();
  if (raw.length > MAX_BODY) return answer(413, { error: "too_large" });
  let body: { action?: unknown; tokens?: unknown };
  try {
    body = (JSON.parse(raw || "{}") ?? {}) as typeof body;
  } catch {
    return answer(400, { error: "bad_request" });
  }
  if (!isMailConfigured(config)) return answer(200, { configured: false, sent: [] });

  try {
    if (body.action === "invitations") {
      const tokens = Array.isArray(body.tokens) ? body.tokens.filter((t): t is string => typeof t === "string" && /^[0-9a-f]{64}$/.test(t)) : [];
      if (!tokens.length || tokens.length > 100) return answer(400, { error: "bad_request" });
      const list = await deps.rpc<InvitationMail[]>("academic_mail_invitations", { p_user: user, p_tokens: tokens });
      if (!list.length) return answer(200, { configured: true, sent: [] });
      const ids = list.map((v) => v.id);
      if (await send(list.map((v) => invitationMail(v, config.siteUrl)), deps)) return answer(200, { configured: true, sent: ids });
      await deps.rpc("academic_mail_invitations_failed", { p_ids: ids });
      return answer(502, { error: "not_sent" });
    }
    if (body.action === "notices") {
      const list = await deps.rpc<Notice[]>("academic_mail_notices", { p_user: user });
      const mails = list.map((n) => noticeMail(n, config.siteUrl)).filter((m): m is Mail => !!m);
      if (!mails.length) return answer(200, { configured: true, sent: [] });
      const ids = list.map((n) => n.id);
      if (await send(mails, deps)) return answer(200, { configured: true, sent: ids });
      await deps.rpc("academic_mail_notices_failed", { p_ids: ids });
      return answer(502, { error: "not_sent" });
    }
    return answer(400, { error: "bad_request" });
  } catch {
    return answer(500, { error: "unavailable" });
  }
}
