# Student workspace (Phase 10)

A signed-in student's personal area. Everything is read from the student's own rows (protected by Row Level Security) and from the browser's project copies, which sync to the account.

| Route | What it shows | Data |
|---|---|---|
| `/dashboard/` | Welcome, profile, recommendations, projects in progress and completed, saved explorations, learning progress, bookmarks, notes, quiz scores, recent activity | `saved_explorations`, `learning_progress`, `bookmarks`, `exploration_notes`, `learning_activity`, `project_progress` |
| `/dashboard/projects/` | Every project copy: Continue or Open, Rename, Duplicate, Delete, Share, status and step progress | `project_progress` (local first, synced) |
| `/dashboard/explorations/` | Saved 3D explorations: open, rename, duplicate, delete, share, search. Opening restores model, level, selected part, camera, layer visibility, exploded view and visualization settings. | `saved_explorations` (`/dashboard/library/` still works) |
| `/dashboard/notes/` | Create, edit, delete, pin and search notes; views by chip, component, lesson, pinned, recent. A note can be attached to a lesson, a project (`learning_module_id = project:<id>`), a chip or a part. Private always. | `exploration_notes` |
| `/dashboard/quizzes/` | History, scores, accuracy, dates, right and wrong answers per topic, recommended revision lessons | `learning_activity` (`quiz_attempt`) |
| `/dashboard/learning/` | Learning paths with lessons done, current lessons, next lesson per path, recommended modules | `learning_progress` |
| `/dashboard/bookmarks/` | Lessons, labs, components, projects, quizzes and industry pages, filterable | `bookmarks` |

## Bookmarks
Lessons keep their button at the top of the lesson. Every other kind uses `BookmarkToggle`:
- a slim bar under the header (`PageBookmark`) on labs, quizzes, projects and industry pages, classified by `classifyPage()` in `src/lib/auth/workspace.ts`;
- a button in the chip explorer's part panel for the selected component (`model_component`, id `<model>:<part>`).

A visitor who presses it is asked to sign in and the bookmark is made afterwards. Migration 13 adds the `project` and `industry_resource` kinds (an industry resource is a site path such as `/supply-chain/`).

## Recommendations
`src/lib/auth/recommend.ts`, rule-based, no AI service. In order: continue a started lesson; revise categories whose quiz accuracy is under 70%; for a school student, the basics first; the next unfinished lesson in each chosen interest and learning goal; pages that match a goal (projects, quizzes, careers); a default start. Advanced users get advanced projects unless they are school students.

## Notes on projects and the student_projects table
The workspace uses `project_progress` (Phase 7), because the site's guided projects and their sync already run on it. The `student_projects`, `project_notes` and `quiz_attempts` tables from Phase 8 are ready but not used by any page yet; quizzes still record to `learning_activity`.

## Tests
`npm run build:accounts-e2e && npm run e2e:accounts` (38 checks) includes the workspace: start, rename, duplicate, continue, share and delete a project; bookmarks of five kinds; a note on a project, searched; quiz history; learning paths; overview; phone width. Unit tests: `src/lib/auth/workspace.test.ts`, `recommend.test.ts`. Database: `supabase/tests/007_bookmarks.sql`.
