import { describe, expect, it, vi } from "vitest";
import { handleMail, invitationMail, mailConfigFrom, noticeMail, type InvitationMail, type MailDeps } from "./mail.ts";

const TOKEN = "ab".repeat(32);
const inv: InvitationMail = { id: "i1", token: TOKEN, email: "t@college.test", name: "Prof <b>T</b>", role: "faculty", institution: "College & Co\nBcc: x@y.z", department: "ECE", expires_at: "2027-01-10T00:00:00Z" };

function deps(over: Partial<MailDeps> = {}, env: Record<string, string> = { RESEND_API_KEY: "key-1", ACADEMIC_MAIL_FROM: "Semitree <c@semitree.in>" }) {
  return {
    config: mailConfigFrom((k) => env[k]),
    fetch: vi.fn(async () => new Response("{}")),
    userIdFor: vi.fn(async (t: string) => (t === "good" ? "user-1" : null)),
    rpc: vi.fn(async (fn: string) => (fn === "academic_mail_invitations" ? [inv] : [])) as unknown as MailDeps["rpc"],
    ...over,
  };
}
const req = (body: unknown, token = "good", origin = "https://semitree.in") =>
  new Request("https://x.supabase.co/functions/v1/academic-mail", { method: "POST", headers: { origin, authorization: `Bearer ${token}` }, body: JSON.stringify(body) });

describe("academic-mail", () => {
  it("needs a signed-in person and the site's own origin", async () => {
    const d = deps();
    expect((await handleMail(req({ action: "notices" }, "bad"), d)).status).toBe(401);
    expect((await handleMail(req({ action: "notices" }, "good", "https://evil.test"), d)).status).toBe(403);
    expect(d.rpc).not.toHaveBeenCalled();
  });

  it("says so, and claims nothing, when no provider is set up", async () => {
    const d = deps({}, {});
    const r = await handleMail(req({ action: "invitations", tokens: [TOKEN] }), d);
    expect(await r.json()).toEqual({ configured: false, sent: [] });
    expect(d.rpc).not.toHaveBeenCalled();
    expect(d.fetch).not.toHaveBeenCalled();
  });

  it("sends what the database allows for this person, and never answers with the key or an address", async () => {
    const d = deps();
    const r = await handleMail(req({ action: "invitations", tokens: [TOKEN, "nonsense", 7] }), d);
    expect(d.rpc).toHaveBeenCalledWith("academic_mail_invitations", { p_user: "user-1", p_tokens: [TOKEN] });
    const text = await r.text();
    expect(JSON.parse(text)).toEqual({ configured: true, sent: ["i1"] });
    expect(text).not.toMatch(/key-1|college\.test/);
    const [url, init] = (d.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails/batch");
    const mails = JSON.parse(String(init.body)) as Array<{ to: string[] }>;
    expect(mails.map((m) => m.to)).toEqual([["t@college.test"]]);
  });

  it("gives the invitations back when the provider refuses", async () => {
    const d = deps({ fetch: vi.fn(async () => new Response("{}", { status: 429 })) });
    const r = await handleMail(req({ action: "invitations", tokens: [TOKEN] }), d);
    expect(r.status).toBe(502);
    expect(d.rpc).toHaveBeenCalledWith("academic_mail_invitations_failed", { p_ids: ["i1"] });
  });

  it("refuses more than 100 links, unknown actions and broken bodies", async () => {
    const d = deps();
    expect((await handleMail(req({ action: "invitations", tokens: Array(101).fill(TOKEN) }), d)).status).toBe(400);
    expect((await handleMail(req({ action: "x" }), d)).status).toBe(400);
    expect((await handleMail(req(null), d)).status).toBe(400);
  });

  it("escapes what people typed and keeps the subject on one line", () => {
    const m = invitationMail(inv, "https://semitree.in");
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.html).toContain("Prof &lt;b&gt;T&lt;/b&gt;");
    expect(m.html).not.toContain("<b>");
    expect(m.text).toContain(`https://semitree.in/college/invitation/#t=${TOKEN}`);
  });

  it("has a text for every notice that is mailed", () => {
    const data = { institution: "College A", role: "faculty", name: "T", note: "Welcome" };
    for (const kind of ["invitation_accepted", "invitation_declined", "membership_added", "college_approved", "college_rejected", "college_suspended"]) {
      expect(noticeMail({ id: "1", kind, email: "a@b.c", data }, "https://semitree.in")?.subject).toContain("College A");
    }
    for (const status of ["active", "suspended", "removed"]) expect(noticeMail({ id: "1", kind: "membership_changed", email: "a@b.c", data: { ...data, status } }, "https://semitree.in")).not.toBeNull();
    expect(noticeMail({ id: "1", kind: "other", email: "a@b.c", data }, "https://semitree.in")).toBeNull();
  });
});
