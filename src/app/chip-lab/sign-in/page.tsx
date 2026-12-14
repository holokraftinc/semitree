import type { Metadata } from "next";
import { ChipLabLogin } from "@/components/chip-lab/auth/ChipLabLogin";

export const metadata: Metadata = { title: "Sign in to Chip Lab" };

export default function Page() {
  return <ChipLabLogin />;
}
