"use client";

import { useRef, useState } from "react";
import { useEngineApi, useExplorer } from "@/three";
import { LabButton } from "./ui";

/** Export / import the complete exploration state as versioned JSON. */
export function StatePanel() {
  const api = useEngineApi();
  const loaded = useExplorer((s) => s.model.status === "loaded");
  const [text, setText] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const doExport = () => {
    try {
      const json = api.exportJSON();
      setText(json);
      setMessage({ ok: true, text: "Exported the current exploration below." });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  };
  const download = () => {
    try {
      const json = api.exportJSON();
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `semitree-exploration-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(api.exportJSON());
      setMessage({ ok: true, text: "Copied to the clipboard." });
    } catch {
      setMessage({ ok: false, text: "Couldn't copy; use Export and copy the text instead." });
    }
  };
  const doImport = async (input: string) => {
    const r = await api.importState(input);
    setMessage(r.ok ? { ok: true, text: r.warnings.length ? `Imported with notes: ${r.warnings.join(" ")}` : "Imported." } : { ok: false, text: r.error });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <LabButton onClick={doExport} disabled={!loaded}>Export</LabButton>
        <LabButton onClick={download} disabled={!loaded}>Download .json</LabButton>
        <LabButton onClick={copy} disabled={!loaded}>Copy</LabButton>
        <LabButton onClick={() => fileRef.current?.click()}>Open file…</LabButton>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) await doImport(await f.text());
            e.target.value = "";
          }}
        />
      </div>
      <label htmlFor="state-json" className="sr-only">Exploration JSON</label>
      <textarea
        id="state-json"
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
        placeholder="Exported JSON appears here. Paste an exploration and press Import."
        className="h-40 w-full resize-y rounded-md border border-slate-700 bg-slate-950/80 p-2 font-mono text-[11px] text-slate-200"
      />
      <LabButton onClick={() => doImport(text)} disabled={!text.trim()}>Import</LabButton>
      {message && (
        <p role="status" className={message.ok ? "text-xs text-teal-300" : "text-xs text-rose-300"}>
          {message.text}
        </p>
      )}
    </div>
  );
}
