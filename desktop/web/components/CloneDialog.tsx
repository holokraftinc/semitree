"use client";

import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { designHref } from "@/features/chip-lab/projects/DesignList";
import { Dialog } from "@/features/chip-lab/projects/Dialog";
import { callAccount, type Failure } from "../lib/account";
import { goTo } from "../lib/bridge";
import { useJob } from "../lib/jobs";
import { GitSignIn } from "./GitPanel";

/** A repository from a Git server into a folder the person chooses, opened in place. */
export function CloneDialog({ onClose }: { onClose: () => void }) {
  const [url, setUrl] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const { progress, run, stop } = useJob();
  const go = async (e?: FormEvent) => {
    e?.preventDefault();
    setFailure(null);
    const { data, failure: f } = await run((job) => callAccount<string | null>("git_clone", { url: url.trim(), job }));
    if (f) return setFailure(f.code === "cancelled" ? null : f);
    if (data) {
      onClose();
      goTo(designHref(data));
    }
  };
  const close = () => {
    stop();
    onClose();
  };
  return (
    <Dialog open onClose={close} title="Clone a Git repository" testId="clone-dialog">
      <div className="space-y-4 text-sm">
        <form onSubmit={(e) => void go(e)} className="space-y-3">
          <Input label="Address" placeholder="https://github.com/name/project.git" value={url} onChange={(e) => setUrl(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} data-testid="clone-url" />
          <p className="text-muted-foreground">You choose the folder it goes into. The project then works in that folder.</p>
          {failure && (
            <Alert variant="warning" data-testid="clone-failure">
              {failure.message}
            </Alert>
          )}
          {progress && (
            <p role="status">
              Cloning{progress.total ? `: ${progress.done} of ${progress.total} objects` : "…"}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={progress ? stop : close}>
              {progress ? "Stop" : "Cancel"}
            </Button>
            <Button type="submit" disabled={!!progress || !url.trim()} data-testid="clone-go">
              Choose a folder and clone…
            </Button>
          </div>
        </form>
        {failure?.code === "auth" && <GitSignIn host={url.trim().replace(/^https?:\/\//, "").split("/")[0].toLowerCase()} onDone={() => void go()} />}
      </div>
    </Dialog>
  );
}
