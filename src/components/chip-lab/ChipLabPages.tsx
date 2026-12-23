"use client";

import dynamic from "next/dynamic";
import { PageSpinner } from "@/components/auth/pages/shared";
import { ChipLabAuthGuard } from "./auth/ChipLabAuthGuard";
import { ChipLabIntro } from "./ChipLabIntro";

// The workspace code is loaded only after the guard lets a signed-in user through. (The static files are still
// public downloads, like any site's JavaScript; the designs themselves are protected by the database.)
const Home = dynamic(() => import("./ChipLabWorkspace").then((m) => m.ChipLabHome), { ssr: false, loading: () => <PageSpinner label="Opening Chip Lab" /> });
// A design shared by link: no sign-in needed (with the introduction, sign-in and licences pages, the only Chip Lab
// content a visitor can open). The database lets
// visitors read nothing but the shared copy for a working token.
const Shared = dynamic(() => import("@/features/chip-lab/sharing/SharedDesignPage").then((m) => m.SharedDesignPage), { ssr: false, loading: () => <PageSpinner label="Opening the shared design" /> });
const Project = dynamic(() => import("@/features/chip-lab/project-workspace/ProjectWorkspace").then((m) => m.ProjectWorkspace), { ssr: false, loading: () => <PageSpinner label="Opening the project" /> });
const Design = dynamic(() => import("./ChipLabDesign").then((m) => m.ChipLabDesign), { ssr: false, loading: () => <PageSpinner label="Opening the design" /> });

/**
 * Visitors get the public introduction, which is also what the page's HTML holds for search engines; signed-in users
 * get the workspace. The script hides the introduction from someone with a session while the app starts.
 */
export function ChipLabHomePage() {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-sync-scripts -- must run before the introduction is painted; tiny same-origin file */}
      <script src="/security/chip-lab-member.js" />
      <ChipLabAuthGuard signedOut={<ChipLabIntro />}>
        <Home />
      </ChipLabAuthGuard>
    </>
  );
}

export function ChipLabDesignPage() {
  return (
    <ChipLabAuthGuard>
      <Design />
    </ChipLabAuthGuard>
  );
}

export function ChipLabProjectPage() {
  return (
    <ChipLabAuthGuard>
      <Project />
    </ChipLabAuthGuard>
  );
}

export function ChipLabSharedPage() {
  return <Shared />;
}
