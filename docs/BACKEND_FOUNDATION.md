# Backend foundation (Phase 8, December 2026)

The complete database layer behind accounts, courses, quizzes and projects. It builds on migrations 1 to 10 (see [SUPABASE.md](SUPABASE.md)); migration 11 (`supabase/migrations/20261206001100_backend_foundation.sql`) adds what was missing. Nothing in the website uses the new tables yet: sign-in screens and front-end wiring come after this foundation is tested.

## Brief table → database table

Tables that already existed keep their names and columns, because live code uses them.

| Brief | Table | Notes |
|---|---|---|
| profiles | `profiles` | The brief's `interests` is `areas_of_interest`. Roles do not exist: a user has no column that grants privileges. |
| saved_explorations | `saved_explorations` | The brief's `exploration_state` is `snapshot` (versioned JSON). |
| exploration_notes, bookmarks, learning_activity, exploration_shares | same names | Migrations 3, 4, 9. |
| learning_progress | `learning_progress` | Keyed by `module_id` + text `lesson_id`, because lessons come from several sources. |
| student_projects, project_notes | new | Migration 11. Private. |
| project_templates, learning_paths, lessons, quizzes | new | Migration 11. Public when `published`. |
| quiz_attempts | new | Migration 11. Written only by `submit_quiz_attempt()`. |
| (answer keys) | `quiz_answer_keys` | New. Invisible to every client role. |
| (older) | `project_progress` | Phase 7 progress of the site's own guided projects. Stays; `student_projects` is the general project table from the brief. |

## Relationship diagram

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : "has one"
  AUTH_USERS ||--o{ SAVED_EXPLORATIONS : owns
  AUTH_USERS ||--o{ EXPLORATION_SHARES : owns
  AUTH_USERS ||--o{ EXPLORATION_NOTES : writes
  AUTH_USERS ||--o{ BOOKMARKS : keeps
  AUTH_USERS ||--o{ LEARNING_PROGRESS : has
  AUTH_USERS ||--o{ LEARNING_ACTIVITY : generates
  AUTH_USERS ||--o{ PROJECT_PROGRESS : keeps
  AUTH_USERS ||--o{ STUDENT_PROJECTS : owns
  AUTH_USERS ||--o{ PROJECT_NOTES : writes
  AUTH_USERS ||--o{ QUIZ_ATTEMPTS : makes
  SAVED_EXPLORATIONS ||--o{ EXPLORATION_SHARES : "shared as"
  SAVED_EXPLORATIONS ||--o{ EXPLORATION_NOTES : "annotated by"
  PROJECT_TEMPLATES ||--o{ STUDENT_PROJECTS : "starts from"
  STUDENT_PROJECTS ||--o{ PROJECT_NOTES : "annotated by"
  LEARNING_PATHS ||--o{ LESSONS : contains
  QUIZZES ||--|| QUIZ_ANSWER_KEYS : "graded by"
  QUIZZES ||--o{ QUIZ_ATTEMPTS : "attempted in"
```

Every private row has `user_id uuid not null references auth.users on delete cascade default auth.uid()`: the owner is taken from the session, so deleting an account deletes its data.

## Who can do what

| Data | Anonymous | Signed in | Service role |
|---|---|---|---|
| `learning_paths`, `lessons`, `quizzes`, `project_templates` | read published rows | read published rows | write (seed script, migrations) |
| `quiz_answer_keys` | nothing | nothing (not even select) | read and write |
| `quiz_attempts` | nothing | read and delete own; create only through `submit_quiz_attempt()` | all |
| `student_projects`, `project_notes` | nothing | full access to own rows | all |
| Storage `avatars` | read | manage own folder | all |
| Storage `project-attachments`, `student-submissions` | nothing | manage own folder (`<user id>/…`) | all |
| Storage `model-assets` (3D files) | read | read | write |

A user cannot change their own privileges: no table has a role or admin column, `profiles.id` cannot be changed, and content tables have no write grants for client roles.

## Quiz security

1. The public `quizzes.questions` hold prompts, options, shuffled items and circuits only. No answer, explanation or accepted id is in them (a test checks this).
2. Answers live in `quiz_answer_keys`, with RLS on, no policy and no grant.
3. `submit_quiz_attempt(quiz_id, answers, seconds)` runs as `security definer`. It reads the key, grades every question itself (`grade_response`), stores the attempt with its own score, and returns per-question results and explanations only after submission. A score sent by the browser has no way in. It allows 30 attempts per user per quiz per hour. Malformed answers count as wrong and never raise.
4. Answers format: `{ "<question id>": <response> }`. mcq and logic: a number; true-false: a boolean; identify and model: a component id string; order: an array of items; match: `{ left: right }`; calculation: a number (within the key's tolerance).

Not covered, by design: the browser quizzes that already exist (`/quizzes`, lesson checks) still grade locally from the bundled JSON, so they work for visitors who are not signed in. Moving them to `submit_quiz_attempt` is part of the front-end phase. Until then those bundled answers are not secret.

## Course content and the seed

`supabase/seed/course_content.sql` is generated from `src/content` by `npm run db:seed` (30 quizzes, 23 lessons, the learning paths, 18 project templates). It upserts, so it can be run again after any content change. `npm run db:seed -- --check` exits 1 when the committed file is out of date. `model` questions are stored with every child component of the accepted parts, so the server needs no copy of the 3D models.

## 3D state storage

An exploration is a small versioned JSON document (`format: "semitree.exploration"`, a numeric `version`, and a reference to a standard model by id and version). A project state is `format: "semitree.project"` with a `version`. Both checks refuse a state with a missing format or version. Standard chip models ship with the site; the buckets never hold copies of them. The optional `model-assets` bucket is public-read and writable only with the service role, separate from every student file.

## Storage

| Bucket | Public | Limit | Types |
|---|---|---|---|
| `avatars` | yes | 1 MB | webp, png, jpeg |
| `project-attachments` | no | 10 MB | images, pdf, text, json |
| `student-submissions` | no | 20 MB | images, pdf, text, json, zip |
| `model-assets` | read only | 50 MB | glTF, ktx2, images |

## Tests and setup

- `npm run db:test` runs all 11 migrations, the seed, and `supabase/tests/001` to `005` (005 is the Phase 8 access-control suite: anonymous, owner, other learner, forged scores, privilege and storage checks).
- `GEN_TYPES=1 npm run db:test` regenerates `src/lib/supabase/database.types.ts`. The answer-key table appears in the types, but a client cannot query it.
- On the hosted project, run in the SQL Editor, in order: `15_backend_foundation.sql`, `16_course_content.sql`, then `17_verify_phase8.sql` (all rows should say OK). See `PHASE_8_SETUP.md`.
