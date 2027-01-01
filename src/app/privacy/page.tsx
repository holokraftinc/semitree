import type { Metadata } from "next";
import Link from "next/link";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Container } from "@/components/ui/Container";
import { ROUTES } from "@/lib/auth/routes";
import { ACADEMIC_ENABLED, CHIP_LAB_ENABLED } from "@/lib/features";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Privacy notice",
  description: "What Semitree keeps about you when you create an account, take quizzes or choose to share your approximate location, why, for how long, and how to change or delete it.",
  path: "/privacy",
});

const UPDATED = "16 December 2026";

/**
 * The site's privacy notice. Keep it in step with what the database stores (supabase/migrations) and with
 * docs/QUIZ_TRACKING_AND_LOCATION.md, and the college part with docs/PRIVACY_AND_DATA.md. The wording should be reviewed by a qualified professional before it is
 * relied on (see that doc); it deliberately makes no claim of legal compliance.
 */
export default function PrivacyPage() {
  return (
    <Container size="prose" className="space-y-8 py-10">
      <div className="space-y-3">
        <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "Privacy" }]} />
        <h1 className="text-3xl font-bold tracking-tight">Privacy notice</h1>
        <p className="text-sm text-muted-foreground">Last updated {UPDATED}.</p>
        <p className="text-muted-foreground">
          You can read Semitree&apos;s lessons and tools without an account. Quizzes, your dashboard and Chip Lab need a free account. This page explains what we keep when you have one.
        </p>
      </div>

      <Section title="What we keep">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>Your account:</strong> your email address, and the name and profile picture Google shares when you sign in with Google. Google does not share your location with us.
          </li>
          <li>
            <strong>Your profile:</strong> what you fill in during onboarding and in Settings (for example your username, student status, institution and interests).
          </li>
          <li>
            <strong>Your learning:</strong> lesson progress, bookmarks, notes, Chip Lab designs and anything you upload.
          </li>
          <li>
            <strong>Your quiz activity:</strong> for every quiz attempt, the quiz, when you started and submitted it, how long it took, your answers, which were right, your score and whether it was finished. Scores are worked out on our server.
          </li>
          <li>
            <strong>Your approximate location, only if you allow it:</strong> country, state or region, city and time zone, worked out once from your internet connection&apos;s IP address when you agree, or entered by you. We never use GPS or ask your browser for your location, and we do not store your IP address with it.
          </li>
          <li>
            <strong>Website use:</strong> we use Google Analytics to count page visits and a few steps on the way to Chip Lab, such as opening its introduction or pressing sign in. The Chip Lab steps we send never include your name, email address, code or designs.
          </li>
          <li>
            <strong>Security records:</strong> to stop abuse we keep short-lived counters and a log of unusual events (such as too many requests). These hold a one-way scrambled form of the network address, not the address itself, and are deleted after 90 days.
          </li>
        </ul>
      </Section>

      <Section title="Why we keep it">
        <ul className="list-disc space-y-2 pl-5">
          <li>To run your account and show you your own progress, quiz history and results.</li>
          <li>To understand, as totals, how quizzes are used (which are attempted, completed and found hard) and where our student community is (counts by country, state and city), so we can improve Semitree.</li>
          <li>To keep the service secure.</li>
        </ul>
        <p>We do not sell your information, use it for advertising, or build profiles of you for unrelated purposes. Location reports only ever show totals, and small groups are hidden so no one can be picked out.</p>
      </Section>

      <Section title="Who can see it">
        <p>
          Only you can see your quiz history, answers and location in the app; other students cannot. A small number of Semitree administrators can view totals for reporting, and can reach the database itself when maintaining the service.
        </p>
        <p>
          We use these services to run Semitree: Supabase (our database and sign-in, hosted in India), GitHub Pages (the website), Google (website statistics, and sign-in if you use Google for it), and an IP geolocation service (MaxMind GeoLite2), which receives your IP address only at the moment we look up your approximate location, if you allowed it.
        </p>
      </Section>

      <Section title="How long we keep it">
        <ul className="list-disc space-y-2 pl-5">
          <li>Your account, progress and quiz history: for as long as you have your account. Deleting your account deletes them.</li>
          <li>Your approximate location: until you stop sharing it or delete your account. It is a snapshot from when you agreed; we do not track or update it when you sign in later, unless you ask us to from Settings.</li>
          <li>Security records: 90 days.</li>
        </ul>
      </Section>

      <Section title="Your choices">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            Location is optional. You can say no when asked, and turn it on or off, update it, correct it or delete it any time in{" "}
            <Link href="/account/settings/#location" className="text-brand hover:underline">
              Settings → Approximate location
            </Link>
            . Saying no changes nothing else about your account.
          </li>
          <li>
            You can correct your profile in{" "}
            <Link href="/account/settings/" className="text-brand hover:underline">
              Settings
            </Link>
            , download a copy of everything your account holds, and delete your account and all of its data.
          </li>
        </ul>
      </Section>

      {ACADEMIC_ENABLED && (
        <Section title="If your college uses Semitree">
          <p>This part applies to you only if a college invited you, you joined a course with a code, or you registered a college. The college decides what it teaches and marks here; questions about your marks and records go to the college.</p>
          <ul className="list-disc space-y-2 pl-5">
            <li>
              <strong>What the college gives us:</strong> your name, email address, role, department, roll number and academic year, to invite you.
            </li>
            <li>
              <strong>Your course work:</strong> your courses, the materials you marked as done, the work you hand in with its versions and times, automatic test results, quiz and examination answers, marks, feedback and final results. During an examination we also keep a random number that tells this browser from another one, and when you leave the page or full screen, lose the connection, and how much text you paste. We don&apos;t use a camera, a microphone or your screen.
            </li>
            <li>
              <strong>A log of changes:</strong> who changed which mark, course or membership, and when.
            </li>
            <li>
              <strong>Who can see it:</strong> you; the teachers and assistants of your course; your department&apos;s and college&apos;s administrators, as far as their role allows. Other students and other colleges cannot. Your saved Chip Lab designs and public quizzes outside your courses stay private: the college sees only what you hand in or start as its work.
            </li>
            <li>
              <strong>Emails:</strong> invitations and a few notices about your membership are sent through Resend, an email service, which receives your email address and the text of the message.
            </li>
            <li>
              <strong>How long:</strong> the college&apos;s records stay for as long as the college uses Semitree or until it asks us to delete them. If you delete your account, your name, email address and account are taken off them, and the college keeps your work and marks under your roll number. &quot;Download my data&quot; in Settings includes your college records.
            </li>
          </ul>
        </Section>
      )}

      {/* The site's one link to the notices that some software licences require (docs/CHIP_LAB_BRANDING.md). Keep it. */}
      {CHIP_LAB_ENABLED && (
        <p className="text-xs text-muted-foreground">
          <Link href={ROUTES.chipLabLicences} className="hover:underline" data-testid="third-party-notices">
            Third-Party Notices
          </Link>
        </p>
      )}
    </Container>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 text-sm leading-relaxed text-foreground">
      <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}
