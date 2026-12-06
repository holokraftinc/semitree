import type { Metadata } from "next";
import "./globals.css";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { JsonLd } from "@/components/seo/JsonLd";
import { ContinueLearningTracker } from "@/components/platform/ContinueLearningTracker";
import { GoogleAnalytics } from "@/components/analytics/GoogleAnalytics";
import { AuthProvider } from "@/components/auth/AuthProvider";
import { PageBookmark } from "@/components/auth/PageBookmark";
import { SITE, jsonLdGraph, webSiteLd, organizationLd } from "@/lib/seo";

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: {
    default: "Semitree — Semiconductor knowledge, tools & industry",
    template: "%s · Semitree",
  },
  description: SITE.description,
  applicationName: SITE.name,
  // Static hosting (GitHub Pages) can't set HTTP security headers; the referrer
  // policy is the one meaningful control available via document metadata.
  referrer: "strict-origin-when-cross-origin",
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    siteName: SITE.name,
    locale: "en_US",
    url: "/",
    title: "Semitree — Semiconductor knowledge, tools & industry",
    description: SITE.description,
    images: [`${SITE.url}/og.png`],
  },
  twitter: {
    card: "summary_large_image",
    title: "Semitree — Semiconductor knowledge, tools & industry",
    description: SITE.description,
    images: [`${SITE.url}/og.png`],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true },
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="flex min-h-screen flex-col">
        <GoogleAnalytics />
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-brand focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-brand-foreground"
        >
          Skip to content
        </a>
        <JsonLd data={jsonLdGraph([webSiteLd(), organizationLd()])} />
        <ContinueLearningTracker />
        {/* Accounts (off unless NEXT_PUBLIC_ACCOUNTS_ENABLED): sign-in state, the sign-in dialog and progress sync. */}
        <AuthProvider>
          <SiteHeader />
          <PageBookmark />
          <main id="main-content" className="flex-1">
            {children}
          </main>
          <SiteFooter />
        </AuthProvider>
      </body>
    </html>
  );
}
