import { LearningHero } from "@/components/home/LearningHero";
import { ContinueLearning } from "@/components/home/ContinueLearning";
import { FeaturedLearningPaths } from "@/components/home/FeaturedLearningPaths";
import { FeaturedLabs } from "@/components/home/FeaturedLabs";
import { HandsOnProjects } from "@/components/home/HandsOnProjects";
import { TestYourKnowledge } from "@/components/home/TestYourKnowledge";
import { IndiaToday } from "@/components/home/IndiaToday";
import { IndiaMapSection } from "@/components/home/IndiaMapSection";
import { ValueChainJourney } from "@/components/home/ValueChainJourney";
import { EcosystemStats } from "@/components/home/EcosystemStats";
import { CareerOpportunities } from "@/components/home/CareerOpportunities";
import { ProblemsWorthSolving } from "@/components/home/ProblemsWorthSolving";
import { HomeInsights } from "@/components/home/HomeInsights";
import { LearningFinalCta } from "@/components/home/LearningFinalCta";
import { EventPromotion } from "@/components/events/EventPromotion";
import { Container } from "@/components/ui/Container";

/**
 * The Semitree homepage: a semiconductor learning platform with 3D labs and an
 * India industry discovery component (Phase 1 revamp, 2026-12-05).
 *
 * Order: hero → continue learning (returning visitors only) → learning paths →
 * 3D labs → hands-on projects → quizzes → India's ecosystem (the existing India
 * today, map, value chain and stats sections, unchanged) → careers →
 * problems worth solving → final CTA.
 *
 * Previous composition, kept for reference (all components are still in
 * src/components/home): EventPromotion, EcosystemHero, IndiaToday,
 * ValueChainJourney, IndiaMapSection, EcosystemStats, WhatsChanging,
 * ProblemsWorthSolving, HomeInsights, IndustryVoices, FinalCta.
 */
export default function HomePage() {
  return (
    <>
      {/* Temporary SEMICON India takeover — removes itself after the event. */}
      <EventPromotion />
      <LearningHero />
      <Container className="py-10 empty:hidden">
        <ContinueLearning />
      </Container>
      <FeaturedLearningPaths />
      <FeaturedLabs />
      <HandsOnProjects />
      <TestYourKnowledge />
      {/* E. Explore India's semiconductor ecosystem: existing sections, unchanged. */}
      <IndiaToday />
      <IndiaMapSection />
      <ValueChainJourney />
      <EcosystemStats />
      <CareerOpportunities />
      <ProblemsWorthSolving />
      <HomeInsights />
      <LearningFinalCta />
    </>
  );
}
