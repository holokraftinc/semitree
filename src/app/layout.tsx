import type { Metadata } from "next";
import "./globals.css";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { ContinueLearningTracker } from "@/components/platform/ContinueLearningTracker";
import { GoogleAnalytics } from "@/components/analytics/GoogleAnalytics";
import { AuthProvider } from "@/components/auth/AuthProvider";
import { PageBookmark } from "@/components/auth/PageBookmark";
import { SITE, HOME_TITLE, TITLE_TEMPLATE, OG_IMAGE } from "@/lib/seo";

/** Placeholder: set NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION to the token Search Console gives you (HTML tag method only). */
const GOOGLE_SITE_VERIFICATION = process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION || "";

/**
 * Site-wide defaults. Every public page sets its own title, description and
 * canonical through pageMeta() (src/lib/seo.ts); the homepage uses the defaults
 * below. There is deliberately no site-wide canonical here: a page that forgot
 * its own would otherwise claim to be a copy of the homepage.
 */
export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: {
    default: HOME_TITLE,
    template: TITLE_TEMPLATE,
  },
  description: SITE.description,
  applicationName: SITE.name,
  // Static hosting (GitHub Pages) can't set HTTP security headers; the referrer
  // policy is the one meaningful control available via document metadata.
  referrer: "strict-origin-when-cross-origin",
  openGraph: {
    type: "website",
    siteName: SITE.name,
    locale: "en_US",
    title: HOME_TITLE,
    description: SITE.description,
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: HOME_TITLE,
    description: SITE.description,
    images: [OG_IMAGE.url],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
  },
  // Google Search Console HTML-tag verification. Only rendered when the real
  // token is supplied at build time (see docs/SEO.md); the recommended Domain
  // property is verified by a DNS TXT record instead and needs nothing here.
  ...(GOOGLE_SITE_VERIFICATION ? { verification: { google: GOOGLE_SITE_VERIFICATION } } : {}),
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        {/* Clickjacking guard (GitHub Pages can't send frame headers); runs before the page renders. See docs/SECURITY_REPORT.md. */}
        {/* eslint-disable-next-line @next/next/no-sync-scripts -- must run before first paint; tiny same-origin file */}
        <script src="/security/frame-guard.js" />
      </head>
      <body className="flex min-h-screen flex-col">
        <GoogleAnalytics />
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-brand focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-brand-foreground"
        >
          Skip to content
        </a>
        {/* WebSite + Organization structured data lives on the homepage only (src/app/page.tsx). */}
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
