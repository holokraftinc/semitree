"use client";

import { Badge } from "@/components/ui/Badge";
import { copiesOf, readiness } from "@/lib/projects/progress";
import { getBuildProject } from "@/lib/projects/build-projects";
import { useProjects } from "./useProjects";

/** "Not started", "In progress (2 of 4 steps)" or "Submitted" for a project, from this learner's copies. */
export function ProjectStatus({ projectId }: { projectId: string }) {
  const { store } = useProjects();
  const p = getBuildProject(projectId);
  if (!store || !p) return null;
  const copies = copiesOf(store, projectId);
  if (!copies.length) return null;
  const done = copies.find((c) => c.status === "completed");
  if (done) return <Badge variant="brand" data-testid={`status-${projectId}`}>Submitted</Badge>;
  const r = readiness(copies[0], p);
  return (
    <Badge variant="neutral" data-testid={`status-${projectId}`}>
      In progress · {r.stepsDone} of {r.stepsTotal} steps
    </Badge>
  );
}
