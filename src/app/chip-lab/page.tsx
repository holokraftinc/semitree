import type { Metadata } from "next";
import { ChipLabHomePage } from "@/components/chip-lab/ChipLabPages";

export const metadata: Metadata = { title: "Chip Lab" };

export default function Page() {
  return <ChipLabHomePage />;
}
