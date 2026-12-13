import type { Metadata } from "next";
import { ClientRedirect } from "@/components/layout/ClientRedirect";

/**
 * Old URL with a genuine replacement elsewhere on the site. Static hosting
 * (GitHub Pages) can't send a server 301, so the page is noindex, points its
 * canonical at the replacement (which search engines treat like a permanent
 * redirect) and forwards the browser there, with a visible link as the no-JS
 * fallback. Used for the removed Microfluidics hubs (2026-12-13, see
 * docs/MICROFLUIDICS_REMOVAL.md): every other removed Microfluidics URL has no
 * replacement and returns the 404 page.
 */
export function movedMetadata(to: string, title: string): Metadata {
  return {
    title,
    description: "This page has moved.",
    robots: { index: false, follow: true },
    alternates: { canonical: to },
  };
}

export function MovedPage({ to, message }: { to: string; message: string }) {
  return <ClientRedirect to={to} message={message} />;
}
