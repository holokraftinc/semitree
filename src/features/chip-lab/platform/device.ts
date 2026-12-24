/**
 * Small services of the machine that shared code uses outside React: saving a file, and commands from the
 * application's menu. The website's versions are the defaults; the Mac app replaces them when it starts.
 */

type FileSaver = (name: string, data: Blob) => void;

const browserDownload: FileSaver = (name, data) => {
  const url = URL.createObjectURL(data);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
};

let saver: FileSaver = browserDownload;
export const setFileSaver = (s: FileSaver) => void (saver = s);
/** Gives the person a file: a download on the website, a Save dialog in the Mac app. */
export const saveBlob: FileSaver = (name, data) => saver(name, data);

/** What the application's menu can ask of an open project. */
export type WorkspaceCommand = "save" | "compile" | "simulate" | "export" | "reload" | "rtl-studio" | "simulation-studio";
const COMMAND = "semitree:workspace-command";
/** Answers whether an open project took the command. */
export const sendWorkspaceCommand = (c: WorkspaceCommand): boolean => !window.dispatchEvent(new CustomEvent(COMMAND, { detail: c, cancelable: true }));
/** `run` answers false for a command it has no use for. */
export function onWorkspaceCommand(run: (c: WorkspaceCommand) => boolean): () => void {
  const listen = (e: Event) => run((e as CustomEvent<WorkspaceCommand>).detail) && e.preventDefault();
  window.addEventListener(COMMAND, listen);
  return () => window.removeEventListener(COMMAND, listen);
}

/** Work to finish before the application closes a window (it can't ask through beforeunload). */
const beforeClose = new Set<() => Promise<unknown>>();
export function onBeforeClose(finish: () => Promise<unknown>): () => void {
  beforeClose.add(finish);
  return () => void beforeClose.delete(finish);
}
export const finishBeforeClose = () => Promise.all([...beforeClose].map((f) => f().catch(() => {})));
