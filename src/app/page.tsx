import { LearningHero } from "@/components/home/LearningHero";
import { ContinueLearning } from "@/components/home/ContinueLearning";
import { FeaturedLearningPaths } from "@/components/home/FeaturedLearningPaths";
import { FeaturedLabs } from "@/components/home/FeaturedLabs";
import { HandsOnProjects } from "@/components/home/HandsOnProjects";
import { TestYourKnowledge } from "@/components/home/TestYourKnowledge";
import { CareerOpportunities } from "@/components/home/CareerOpportunities";
import { ProblemsWorthSolving } from "@/components/home/ProblemsWorthSolving";
import { HomeInsights } from "@/components/home/HomeInsights";
import { LearningFinalCta } from "@/components/home/LearningFinalCta";
import { Container } from "@/components/ui/Container";

/**
 * The Semitree homepage: a semiconductor learning platform with 3D labs and
 * hands-on projects (Phase 1 revamp, 2026-12-05).
 *
 * Order: hero → continue learning (returning visitors only) → learning paths →
 * 3D labs → hands-on projects → quizzes → careers → problems worth solving →
 * insights (hidden while Insights is off) → final CTA.
 *
 * 2026-12-08: the Explore India and Industry blocks were removed with those
 * sections (SEMICON India banner, India today, India map, value-chain preview,
 * ecosystem stats).
 */
export default function HomePage() {
  return (
    <>
      <LearningHero />
      <Container className="py-10 empty:hidden">
        <ContinueLearning />
      </Container>
      <FeaturedLearningPaths />
      <FeaturedLabs />
      <HandsOnProjects />
      <TestYourKnowledge />
      <CareerOpportunities />
      <ProblemsWorthSolving />
      <HomeInsights />
      <LearningFinalCta />
    </>
  );
}
