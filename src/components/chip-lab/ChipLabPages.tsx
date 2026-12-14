"use client";

import dynamic from "next/dynamic";
import { PageSpinner } from "@/components/auth/pages/shared";
import { ChipLabAuthGuard } from "./auth/ChipLabAuthGuard";

// The workspace code is loaded only after the guard lets a signed-in user through. (The static files are still
// public downloads, like any site's JavaScript; the designs themselves are protected by the database.)
const Home = dynamic(() => import("./ChipLabWorkspace").then((m) => m.ChipLabHome), { ssr: false, loading: () => <PageSpinner label="Opening Chip Lab" /> });
// A design shared by link: no sign-in needed (it is the only Chip Lab page outside the guard). The database lets
// visitors read nothing but the shared copy for a working token.
const Shared = dynamic(() => import("@/features/chip-lab/sharing/SharedDesignPage").then((m) => m.SharedDesignPage), { ssr: false, loading: () => <PageSpinner label="Opening the shared design" /> });
const Design = dynamic(() => import("./ChipLabDesign").then((m) => m.ChipLabDesign), { ssr: false, loading: () => <PageSpinner label="Opening the design" /> });

export function ChipLabHomePage() {
  return (
    <ChipLabAuthGuard>
      <Home />
    </ChipLabAuthGuard>
  );
}

export function ChipLabDesignPage() {
  return (
    <ChipLabAuthGuard>
      <Design />
    </ChipLabAuthGuard>
  );
}

export function ChipLabSharedPage() {
  return <Shared />;
}
