"use client";

/**
 * A read-only view of Verilog/VHDL source with the editor's colours and line numbers. It can't be typed into:
 * CodeMirror's readOnly and editable(false) are both set, so there is no cursor, no input and no keyboard on phones.
 * Load it through ReadOnlyCode (next/dynamic) so CodeMirror downloads only when needed.
 */
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { useEffect, useRef } from "react";
import { chipLabEditorTheme } from "@/components/chip-lab/editor/editor-theme";
import type { EditorLanguage } from "@/components/chip-lab/editor/editor-types";
import { chipLabLanguage } from "@/components/chip-lab/editor/verilog-language";

export default function ReadOnlyCodeView({ text, language, label }: { text: string; language: EditorLanguage; label: string }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!host.current) return;
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: text,
        extensions: [
          lineNumbers(),
          chipLabLanguage(language),
          chipLabEditorTheme,
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ "aria-label": label, "aria-readonly": "true" }),
        ],
      }),
    });
    return () => view.destroy();
  }, [text, language, label]);
  return <div ref={host} className="h-full min-h-0 overflow-hidden" data-testid="readonly-code" />;
}
