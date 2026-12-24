import { useEffect, useRef, useState } from "react";
import { call } from "./bridge";

/** Work that takes a while (an import, a clone): how far it is, and a way to stop it. */
export function useJob() {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const id = useRef<string | null>(null);
  useEffect(() => () => void (id.current && call("stop_job", { job: id.current }).catch(() => {})), []);
  const run = async <T,>(work: (job: string) => Promise<T>): Promise<T> => {
    const job = crypto.randomUUID();
    id.current = job;
    setProgress({ done: 0, total: 0 });
    const every = setInterval(() => void call<{ done: number; total: number } | null>("job_progress", { job }).then((p) => p && id.current === job && setProgress(p), () => {}), 200);
    try {
      return await work(job);
    } finally {
      clearInterval(every);
      if (id.current === job) id.current = null;
      setProgress(null);
    }
  };
  const stop = () => void (id.current && call("stop_job", { job: id.current }).catch(() => {}));
  return { progress, run, stop };
}
