/// <reference lib="webworker" />
/**
 * Reads the text layer of one PDF, inside its own worker (stopped by the page after 30 seconds).
 *
 * The PDF library's own worker code is loaded into this worker (globalThis.pdfjsWorker), so the whole parse runs
 * here and the page can end it at once with terminate(). Only getTextContent is used: nothing is drawn, no fonts are
 * loaded into the page, forms (XFA) are off, and PDF JavaScript is never run (the library has no script engine in
 * this mode).
 */
import * as pdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs";

declare const self: DedicatedWorkerGlobalScope;
(globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = pdfWorker;

interface TextItemLike {
  str?: string;
  hasEOL?: boolean;
}

self.onmessage = async (ev: MessageEvent<{ data: Uint8Array; maxPages: number; maxChars: number }>) => {
  const { data, maxPages, maxChars } = ev.data;
  try {
    const pdfjs = await import("pdfjs-dist/build/pdf.min.mjs");
    const task = pdfjs.getDocument({
      data,
      enableXfa: false,
      disableFontFace: true,
      useSystemFonts: false,
      disableAutoFetch: true,
      disableStream: true,
      stopAtErrors: false,
      verbosity: 0,
    });
    const doc = await task.promise;
    const pages = doc.numPages;
    const readPages = Math.min(pages, maxPages);
    const parts: string[] = [];
    let chars = 0;
    let read = 0;
    for (let i = 1; i <= readPages && chars < maxChars; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let line = "";
      for (const it of content.items as TextItemLike[]) {
        if (typeof it.str === "string") line += it.str;
        if (it.hasEOL) line += "\n";
      }
      parts.push(line.trim());
      chars += line.length;
      read = i;
      page.cleanup();
    }
    await task.destroy();
    self.postMessage({ ok: true, text: parts.join("\n\n"), pages, readPages: read });
  } catch (e) {
    const name = e && typeof e === "object" && "name" in e ? String((e as { name: unknown }).name) : "";
    self.postMessage({ ok: false, message: name === "PasswordException" ? "it is password-protected" : name === "InvalidPDFException" ? "it isn't a valid PDF" : "it couldn't be parsed" });
  }
};
