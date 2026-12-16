"use client";

import { useEffect, useMemo, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { LOCATION_DISCLOSURE, captureLocation, correctMyLocation, countryOptions, describeLocation, getMyLocation, setLocationConsent, type MyLocation } from "@/lib/location";
import { useAuth } from "./context";

const when = (s: string) => new Date(s).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

/** Settings: turn approximate location sharing on or off, update it, correct it, or delete it. */
export function LocationSettings() {
  const { db } = useAuth();
  const [loc, setLoc] = useState<MyLocation | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ countryCode: "IN", region: "", city: "" });
  const countries = useMemo(() => (editing ? countryOptions() : []), [editing]);

  const reload = async () => {
    if (!db) return;
    setLoc(await getMyLocation(db));
  };
  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db]);

  if (!db) return null;
  if (loc === undefined)
    return <p className="text-sm text-muted-foreground">Loading…</p>;

  const run = async (fn: () => Promise<{ ok: boolean; text: string }>) => {
    setBusy(true);
    setMsg(null);
    const r = await fn();
    await reload();
    setBusy(false);
    setMsg(r);
  };

  const allow = () =>
    run(async () => {
      const c = await setLocationConsent(db, "granted");
      if (!c.ok) return { ok: false, text: "Your choice couldn't be saved. Please try again." };
      const r = await captureLocation(db);
      return r.stored ? { ok: true, text: "Sharing is on and your approximate location is saved." } : { ok: true, text: "Sharing is on, but your location couldn't be found from your connection. You can enter it below." };
    });
  const stop = () =>
    run(async () => {
      const c = await setLocationConsent(db, "declined");
      return c.ok ? { ok: true, text: "Sharing is off and your stored location has been deleted." } : { ok: false, text: "That didn't work. Please try again." };
    });
  const refresh = () =>
    run(async () => {
      const r = await captureLocation(db, true);
      if (r.stored) return { ok: true, text: "Updated from your current connection." };
      if (r.reason === "too_soon") return { ok: false, text: "You can update it from your connection once a day. You can still correct it by hand." };
      return { ok: false, text: "Your location couldn't be found from your connection. You can correct it by hand." };
    });
  const save = () =>
    run(async () => {
      const r = await correctMyLocation(db, form);
      if (r.ok) setEditing(false);
      return r.ok ? { ok: true, text: "Your location is corrected." } : { ok: false, text: r.error ?? "That didn't work. Please try again." };
    });

  const sharing = loc?.consent === "granted";
  return (
    <div className="space-y-3 text-sm" data-testid="location-settings">
      <p className="text-muted-foreground">{LOCATION_DISCLOSURE}</p>
      <p data-testid="location-status">
        {loc === null && "You haven't chosen yet. Nothing is collected until you allow it."}
        {loc?.consent === "declined" && "Not shared. Semitree keeps no location for you."}
        {sharing &&
          (loc.location_collected_at ? (
            <>
              Shared: <span className="font-semibold">{describeLocation(loc) || loc.country_code}</span>
              <span className="text-muted-foreground">
                {" "}
                ({loc.location_source === "user_corrected" ? "entered by you" : "approximate, from your internet connection"}, {when(loc.location_collected_at)})
              </span>
            </>
          ) : (
            "Sharing is on, but no location has been found yet."
          ))}
      </p>
      {msg && <Alert variant={msg.ok ? "success" : "warning"}>{msg.text}</Alert>}
      <div className="flex flex-wrap gap-2">
        {!sharing && (
          <Button type="button" size="sm" disabled={busy} onClick={() => void allow()} data-testid="location-settings-allow">
            Allow approximate location
          </Button>
        )}
        {sharing && (
          <>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void refresh()} data-testid="location-refresh">
              Update from my connection
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => { setForm({ countryCode: loc.country_code ?? "IN", region: loc.region ?? "", city: loc.city ?? "" }); setEditing(true); }} data-testid="location-correct">
              Correct it
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void stop()} data-testid="location-stop">
              Stop sharing and delete
            </Button>
          </>
        )}
      </div>
      {editing && sharing && (
        <form
          className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          data-testid="location-form"
        >
          <label className="space-y-1">
            <span className="text-xs font-medium">Country</span>
            <select value={form.countryCode} onChange={(e) => setForm({ ...form, countryCode: e.target.value })} className="w-full rounded-lg border border-border bg-background px-2 py-2" data-testid="location-country">
              {countries.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-xs font-medium">State or region</span>
            <Input value={form.region} maxLength={120} onChange={(e) => setForm({ ...form, region: e.target.value })} data-testid="location-region" />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-medium">City (optional)</span>
            <Input value={form.city} maxLength={120} onChange={(e) => setForm({ ...form, city: e.target.value })} data-testid="location-city" />
          </label>
          <div className="flex gap-2 sm:col-span-3">
            <Button type="submit" size="sm" disabled={busy} data-testid="location-save">
              Save
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      <p className="text-xs text-muted-foreground">Used only to understand where students are, as counts by country, state and city. Never shown to other students, never used for advertising, and never your exact address.</p>
    </div>
  );
}
