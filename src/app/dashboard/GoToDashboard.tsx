"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Container } from "@/components/ui/Container";
import { ROUTES } from "@/lib/auth/routes";

export function GoToDashboard() {
  const router = useRouter();
  useEffect(() => router.replace(ROUTES.dashboard), [router]);
  return (
    <Container className="py-16 text-sm text-muted-foreground">
      Opening <Link href={ROUTES.dashboard} className="text-brand hover:underline">your dashboard</Link>…
    </Container>
  );
}
