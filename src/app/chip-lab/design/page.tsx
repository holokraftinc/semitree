import type { Metadata } from "next";
import { ChipLabDesignPage } from "@/components/chip-lab/ChipLabPages";

export const metadata: Metadata = { title: "Design" };

export default function Page() {
  return <ChipLabDesignPage />;
}
