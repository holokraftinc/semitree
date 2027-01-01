"use client";

import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import type { ActivityItem } from "@/lib/college/api";
import { courseActivity } from "@/lib/college/courses";
import { ActivityList } from "../manage/ActivityList";
import { Panel } from "../ui";
import type { CourseProps } from "./shared";

export function ActivityTab({ db, course }: CourseProps) {
  const [items, setItems] = useState<ActivityItem[]>([]);
  const [state, setState] = useState<"loading" | "more" | "end">("loading");
  const [error, setError] = useState<string | null>(null);
  const more = async (before?: number) => {
    setState("loading");
    const r = await courseActivity(db, course.id, before);
    if (r.error !== null) {
      setError(r.error);
      return setState("more");
    }
    setError(null);
    setItems((old) => (before ? [...old, ...r.data] : r.data));
    setState(r.data.length < 30 ? "end" : "more");
  };
  useEffect(() => {
    void more();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per course
  }, [course.id]);
  return (
    <Panel title="Activity" intro="Who changed what in this course. It can't be edited." testId="activity">
      {error && <Alert variant="danger">{error}</Alert>}
      <ActivityList items={items} />
      {state !== "end" && (
        <Button size="sm" variant="outline" className="mt-4" disabled={state === "loading"} onClick={() => void more(items.at(-1)?.id)}>
          {state === "loading" ? "Loading…" : "Show older"}
        </Button>
      )}
    </Panel>
  );
}
