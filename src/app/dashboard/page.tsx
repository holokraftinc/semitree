import type { Metadata } from "next";
import { GoToDashboard } from "./GoToDashboard";

export const metadata: Metadata = { title: "My dashboard" };

/** /dashboard/ is the same place as /account/. */
export default function Page() {
  return <GoToDashboard />;
}
