import type { Metadata } from "next";
import { LabsRedirect } from "./LabsRedirect";

export const metadata: Metadata = {
  title: "3D Labs",
  robots: { index: false, follow: true },
  alternates: { canonical: "/lab/" },
};

/** /labs/ is not a page of its own: the labs hub lives at /lab/. Static hosting can't redirect, so the browser does. */
export default function LabsIndex() {
  return <LabsRedirect />;
}
