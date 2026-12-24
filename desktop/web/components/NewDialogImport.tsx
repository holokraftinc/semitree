"use client";

import { useNewProject } from "@/components/chip-lab/NewProject";
import { ImportDialog } from "@/features/chip-lab/workspace/ImportDialog";
import { goTo } from "../lib/bridge";

const NO_FILES: Record<string, string> = {};
const NO_FOLDERS: string[] = [];

/** The website's import preview, making a new project on this Mac. */
export function NewDialogImport({ initial, onClose }: { initial?: File[]; onClose: () => void }) {
  const { importProject } = useNewProject(goTo);
  return <ImportDialog open onClose={onClose} mode="new" existing={NO_FILES} folders={NO_FOLDERS} initial={initial} onImport={importProject} />;
}
