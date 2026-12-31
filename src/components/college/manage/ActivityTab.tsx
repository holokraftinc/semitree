"use client";

import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Loading";
import { getActivity, type ActivityItem } from "@/lib/college/api";
import type { College } from "../ManagePage";
import { Panel } from "../ui";
import { ActivityList } from "./ActivityList";

export function ActivityTab({ db, institution }: College) {
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = async (before?: number) => {
    setBusy(true);
    const r = await getActivity(db, institution.id, before);
    setBusy(false);
    if (r.error !== null) return setError(r.error);
    setError(null);
    setItems((old) => (before ? [...(old ?? []), ...r.data] : r.data));
    setMore(r.data.length === 30);
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each college
  }, [db, institution.id]);
  return (
    <Panel title="Activity" testId="activity" intro="Who changed what at the college. Nobody can edit or delete these lines.">
      {error && <Alert variant="danger">{error}</Alert>}
      {!items && !error && <Spinner label="Loading the activity" />}
      {items?.length === 0 && <p className="text-sm text-muted-foreground">Nothing has happened yet.</p>}
      {!!items?.length && <ActivityList items={items} />}
      {more && (
        <Button size="sm" variant="outline" className="mt-4" disabled={busy} onClick={() => void load(items?.[items.length - 1].id)}>
          {busy ? "Loading…" : "Show earlier activity"}
        </Button>
      )}
    </Panel>
  );
}
