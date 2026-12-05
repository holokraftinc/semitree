"use client";

import Link from "next/link";
import { useEffect } from "react";
import { Container } from "@/components/ui/Container";

export function LabsRedirect() {
  useEffect(() => {
    window.location.replace("/lab/");
  }, []);
  return (
    <Container className="py-16 text-sm text-muted-foreground">
      Opening the 3D labs… <Link href="/lab/" className="text-brand underline">Go to 3D Labs</Link>
    </Container>
  );
}
