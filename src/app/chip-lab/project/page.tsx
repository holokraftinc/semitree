import type { Metadata } from "next";
import { ChipLabProjectPage } from "@/components/chip-lab/ChipLabPages";

export const metadata: Metadata = { title: "Project" };

export default function Page() {
  return <ChipLabProjectPage />;
}
