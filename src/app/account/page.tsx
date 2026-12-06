import type { Metadata } from "next";
import { GoToDashboard } from "@/app/dashboard/GoToDashboard";

export const metadata: Metadata = { title: "My dashboard" };

/** /account/ was the dashboard's address before /dashboard/; it forwards there. */
export default function Page() {
  return <GoToDashboard />;
}
