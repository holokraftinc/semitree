"use client";

import Link from "next/link";
import { ROUTES } from "@/lib/auth/routes";
import { ImportPanel } from "../ImportWork";
import { AuthCard, RequireAccount } from "./shared";

/** Review and import work saved in this browser before signing in (also offered by the prompt after sign-in). */
export function ImportWorkPage() {
  return (
    <RequireAccount>
      <AuthCard
        wide
        title="Import work from this browser"
        intro={
          <>
            Designs, chip explorer views, project work and reading progress saved in this browser before you signed in. Tick what to add to your account; nothing is sent until you confirm. To see what your account already holds, use{" "}
            <Link href={`${ROUTES.settings}#your-data`} className="text-brand hover:underline">
              Download my data
            </Link>
            .
          </>
        }
      >
        <ImportPanel />
      </AuthCard>
    </RequireAccount>
  );
}
