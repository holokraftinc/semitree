import type { ActivityItem } from "@/lib/college/api";
import { activityText, moment } from "@/lib/college/text";

export function ActivityList({ items }: { items: ActivityItem[] }) {
  return (
    <ul className="space-y-3 text-sm" data-testid="activity-list">
      {items.map((a) => (
        <li key={a.id}>
          <p className="break-words">{activityText(a)}</p>
          <p className="text-xs text-muted-foreground">
            <time dateTime={a.at}>{moment(a.at)}</time>
          </p>
        </li>
      ))}
    </ul>
  );
}
