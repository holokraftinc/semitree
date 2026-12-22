"use client";

import { MOD } from "./editor-setup";
import { AUTOSAVE_DELAYS, DEFAULT_PREFS, FONT_SIZES, TAB_SIZES, type StudioPrefs } from "./studio-prefs";

const field = "w-full rounded-md border border-border bg-background px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-ring";
const label = "mb-0.5 block text-xs font-medium text-muted-foreground";
const heading = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";

const SHORTCUTS: [string, string][] = [
  [`${MOD}+S`, "Save"],
  [`${MOD}+B`, "Compile"],
  [`${MOD}+Enter`, "Run testbench"],
  [`${MOD}+P`, "Go to a file or module"],
  [`${MOD}+Shift+F`, "Search in all files"],
  [`${MOD}+F`, "Find and replace in this file"],
  ["F3 / Shift+F3", "Find next / previous"],
  ["F12", `Go to declaration (or ${MOD}+click)`],
  ["Shift+F12", "Find all uses"],
  ["F8 / Shift+F8", "Next / previous problem"],
  [`${MOD}+Space`, "Show suggestions (Tab takes one)"],
  [`${MOD}+D`, "Also select the next match"],
  ["Alt+click", "Add a cursor (Alt+drag for a column)"],
  [`${MOD}+Alt+↑ / ↓`, "Add a cursor above / below"],
  [`${MOD}+/`, "Comment or uncomment"],
  ["Shift+Alt+F", "Format"],
  ["F6 / Shift+F6", "Next / previous panel"],
  ["Esc, then Tab", "Leave the editor with the keyboard"],
];

export function PreferencesPanel({ prefs, onChange, autosave }: { prefs: StudioPrefs; onChange: (p: StudioPrefs) => void; autosave: boolean }) {
  const set = (patch: Partial<StudioPrefs>) => onChange({ ...prefs, ...patch });
  const select = <K extends keyof StudioPrefs>(key: K, text: string, options: [StudioPrefs[K], string][]) => (
    <div>
      <label htmlFor={`studio-${key}`} className={label}>
        {text}
      </label>
      <select id={`studio-${key}`} className={field} value={String(prefs[key])} onChange={(e) => set({ [key]: options.find(([v]) => String(v) === e.target.value)![0] } as unknown as Partial<StudioPrefs>)} data-testid={`studio-pref-${key}`}>
        {options.map(([v, t]) => (
          <option key={String(v)} value={String(v)}>
            {t}
          </option>
        ))}
      </select>
    </div>
  );
  const check = (key: "wrap" | "suggest" | "closeBrackets", text: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" checked={prefs[key]} onChange={(e) => set({ [key]: e.target.checked })} data-testid={`studio-pref-${key}`} />
      {text}
    </label>
  );
  return (
    <div className="space-y-4" data-testid="studio-preferences">
      <section className="space-y-2.5">
        <h2 className={heading}>Editor</h2>
        {select("theme", "Colours", [
          ["system", "Same as this device"],
          ["light", "Light"],
          ["dark", "Dark"],
        ])}
        {select("fontSize", "Text size", FONT_SIZES.map((n) => [n, `${n} px`]))}
        {select("tabSize", "Tab size", TAB_SIZES.map((n) => [n, `${n} columns`]))}
        {select("indentWith", "Indent with", [
          ["spaces", "Spaces"],
          ["tabs", "Tab characters"],
        ])}
        {check("wrap", "Wrap long lines")}
        {check("suggest", "Suggest while typing")}
        {check("closeBrackets", "Close brackets and quotes")}
      </section>
      <section className="space-y-2.5 border-t border-border pt-3">
        <h2 className={heading}>Saving</h2>
        {select("autosaveDelay", "Autosave after a pause of", AUTOSAVE_DELAYS.map((n) => [n, `${n} seconds`]))}
        <p className="text-xs text-muted-foreground">{autosave ? "Autosave is on." : "Autosave is off for this device. Turn it on above the studio."} A draft is also kept in this browser while you type.</p>
      </section>
      <section className="space-y-1.5 border-t border-border pt-3">
        <h2 className={heading}>Keyboard shortcuts</h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          {SHORTCUTS.map(([k, t]) => (
            <div key={k} className="contents">
              <dt className="whitespace-nowrap font-mono text-[11px]">{k}</dt>
              <dd className="text-muted-foreground">{t}</dd>
            </div>
          ))}
        </dl>
      </section>
      <div className="border-t border-border pt-3">
        <button type="button" className="rounded px-1.5 py-1 text-xs underline hover:bg-muted" onClick={() => onChange(DEFAULT_PREFS)} data-testid="studio-pref-reset">
          Put the preferences back to how they started
        </button>
        <p className="mt-1 text-[11px] text-muted-foreground">Kept on this device, for all your projects.</p>
      </div>
    </div>
  );
}
