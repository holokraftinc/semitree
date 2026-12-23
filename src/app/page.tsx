import { OPPORTUNITIES_ENABLED } from "@/lib/features";
import { LearningHero } from "@/components/home/LearningHero";
import { ContinueLearning } from "@/components/home/ContinueLearning";
import { FeaturedLearningPaths } from "@/components/home/FeaturedLearningPaths";
import { TestYourKnowledge } from "@/components/home/TestYourKnowledge";
import { CareerOpportunities } from "@/components/home/CareerOpportunities";
import { ProblemsWorthSolving } from "@/components/home/ProblemsWorthSolving";
import { HomeInsights } from "@/components/home/HomeInsights";
import { LearningFinalCta } from "@/components/home/LearningFinalCta";
import { Container } from "@/components/ui/Container";
import type { Metadata } from "next";
import { JsonLd } from "@/components/seo/JsonLd";
import { HOME_TITLE, OG_IMAGE, SITE, jsonLdGraph, organizationLd, webSiteLd } from "@/lib/seo";

export const metadata: Metadata = {
  // `absolute` skips the "| Semitree" template: the homepage title already leads with the name.
  title: { absolute: HOME_TITLE },
  description: SITE.description,
  alternates: { canonical: "/" },
  openGraph: { type: "website", siteName: SITE.name, locale: "en_US", url: "/", title: HOME_TITLE, description: SITE.description, images: [OG_IMAGE] },
  twitter: { card: "summary_large_image", title: HOME_TITLE, description: SITE.description, images: [OG_IMAGE.url] },
};

/**
 * The Semitree homepage: a semiconductor learning platform (Phase 1 revamp,
 * 2026-12-05).
 *
 * Order: hero → continue learning (returning visitors only) → learning paths →
 * quizzes → careers and problems worth solving (both hidden while Opportunities
 * is off) → insights (hidden while Insights is off) → final CTA.
 *
 * 2026-12-08: the Explore India and Industry blocks were removed with those
 * sections (SEMICON India banner, India today, India map, value-chain preview,
 * ecosystem stats).
 *
 * 2026-12-15: the 3D Labs and Projects blocks were removed with those sections
 * (docs/LABS_AND_PROJECTS_REMOVAL.md).
 */
export default function HomePage() {
  return (
    <>
      <JsonLd data={jsonLdGraph([webSiteLd(), organizationLd()])} />
      <LearningHero />
      <Container className="py-10 empty:hidden">
        <ContinueLearning />
      </Container>
      <FeaturedLearningPaths />
      <TestYourKnowledge />
      {/* Hidden with the Opportunities section (docs/OPPORTUNITIES_HIDDEN.md). */}
      {OPPORTUNITIES_ENABLED && <CareerOpportunities />}
      {OPPORTUNITIES_ENABLED && <ProblemsWorthSolving />}
      <HomeInsights />
      <LearningFinalCta />
    </>
  );
}
