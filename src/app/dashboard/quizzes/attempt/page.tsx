import type { Metadata } from "next";
import { AttemptPage } from "@/components/quizzes/AttemptPage";
import { REFERENCES, citation } from "@/lib/learn/curriculum";

export const metadata: Metadata = { title: "Quiz result" };

/** One finished quiz attempt (?id=…), reopened from My quizzes. The result is read from the database after sign-in. */
export default function Page() {
  // Short citations for every reference (no answers): the attempt's questions name theirs by id.
  const sources = Object.fromEntries(REFERENCES.map((r) => [r.id, citation(r)]));
  return <AttemptPage sources={sources} />;
}
