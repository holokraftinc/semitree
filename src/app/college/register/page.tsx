import type { Metadata } from "next";
import { RegisterPage } from "@/components/college/RegisterPage";

export const metadata: Metadata = { title: "Register your college" };

export default function Page() {
  return <RegisterPage />;
}
