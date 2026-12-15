# Chip library and notes (Phase 8)

> **2026-12-15:** the 3D Labs and Projects sections were removed from the site. This document is kept as history; see [LABS_AND_PROJECTS_REMOVAL.md](LABS_AND_PROJECTS_REMOVAL.md) for what still exists.

A signed-in learner can save views of the chip explorer to a personal
library, open them again exactly as they were, and keep private notes on a
chip, on any of its parts, or on a lesson. Everything here needs accounts on
(see [ACCOUNTS.md](ACCOUNTS.md)); with accounts off, the explorer saves in the
browser as before and none of these pages exist.

## Saving a view

**Save** in the explorer opens a dialog with:

- a title (suggested from the level, the transistor type and the date);
- a private description;
- "Save a picture of this view", on by default.

When the view was opened from the library, the dialog can also **update** that
saved exploration instead of making a new one.

A saved row (`saved_explorations`) stores:

- the model's id and version, and the engine level;
- the engine's versioned export (`semitree.exploration`, see
  `src/three/state/explorationState.ts`), with the camera, the selected part,
  layers, exploded view, x-ray, wireframe, cutaway, labels, measurements and
  hidden or isolated parts;
- the explorer's own context under `snapshot.app` (journey level and
  transistor type);
- an optional thumbnail.

The 3D model itself is never copied, and neither are Three.js objects.

### Thumbnails

`engine.api.captureImage()` renders one frame and copies it straight away, so
the canvas doesn't need `preserveDrawingBuffer`. The picture is a 480 px WebP
(16:10) uploaded to the private `exploration-thumbnails` bucket at
`<user id>/<random>.webp`. The library shows it through signed links that last
one hour.

- Duplicating a view copies the picture to a new file.
- Deleting a view, or replacing its picture, removes the old file.
- A failed upload only means there is no picture: the save still goes ahead.

## Opening and restoring

`/lab/chip/?saved=<id>` loads the row and passes it through
`checkCompatibility()` (`src/components/lab/chip/restore.ts`) before the
explorer starts. The check does these things:

1. Rejects formats from a newer engine, or a model that no longer exists, with
   a plain message.
2. Upgrades a view saved with an older model version, one `ModelMigration`
   step at a time. A step can rename or remove parts, layers and levels.
3. Says plainly what could not be restored, without blocking the view:
   - a view from a newer model version;
   - a model change that has no migration path;
   - parts or layers that no longer exist;
   - a display mode the model no longer supports.
4. Puts the explorer back on the level that shows the model.

No model has changed version yet, so `MODEL_MIGRATIONS` is empty. When a
model changes in a way that affects saved views:

1. bump its `version`;
2. add a migration with the renamed or removed ids.

Notes on parts can be mapped the same way with `migrateComponentId()`.

## Library: `/dashboard/library/`

Each card shows the picture, the chip, the level, the title, the private
description and when it last changed.

| Action | What happens |
|---|---|
| Open | Opens the explorer at the saved view |
| Rename or edit | Changes the title and the private description |
| Duplicate | Makes a copy, with its own picture |
| Share | Creates a link with an optional public description, copies it, lists live links and can stop them |
| Delete | Asks first. Share links stop working, and notes attached to that saved view go too. Notes on the chip or its parts are kept. |

- **Search** looks in titles, descriptions, chip names and level names.
- **Filters:** chip and level.
- **Sort:** last changed, oldest, title, or level.

## Notes

`exploration_notes` rows are attached to a chip (`model_id` and `level_id`),
to a part (`component_id`), to a saved view (`exploration_id`) or to a lesson
(`learning_module_id`). Each has a title, Markdown text, a pin, and the times
it was created and last updated.

### In the explorer

The **Notes** button opens a panel for the chip that is open. It has:

- filters: everything on this chip, this part, the whole chip, or this lesson
  (when the explorer was opened from a lesson);
- search;
- "New note on": the whole chip, the selected part, or the lesson;
- for a part note, a "Show this part" link that selects the part and flies
  to it.

Guests see a sign-in button. After signing in they come back to the same
view with the panel open.

### Notes page: `/dashboard/notes/`

The views are All, By chip, By component, By lesson, Pinned and Recent (last
7 days), plus search. A note's link goes to the place it belongs:

- a part note opens the model on the right level with that part selected
  (`/lab/chip/?level=…&model=…&component=…`);
- a lesson note opens the lesson's notes;
- a note on a saved view opens that view.

### Markdown

`src/lib/notes/markdown.ts` supports:

- headings, paragraphs, lists, quotes and code;
- bold, italic and inline code;
- links, but only to `http(s)` addresses or paths on this site.

It is parsed into data and rendered as React elements, never as HTML, so a
note can't inject markup or scripts.

## Autosave and conflicts

`NoteAutosaver` (`src/lib/notes/autosave.ts`) saves 0.8 s after the last
keystroke. It also saves at once when the user pins a note, leaves the field,
hides the tab or leaves the page. The status line shows:

- unsaved changes;
- saving;
- saved;
- offline, with a retry button;
- couldn't save, with a retry button;
- conflict.

The rules that stop an older request from overwriting newer content:

1. **One request at a time.** Typing during a save is sent as one save when
   that request returns.
2. **Revisions.** The database bumps `revision` on every update (migration 9),
   and a client can't set it. Every update is `… where id = ? and revision = ?`.
   A write based on an old revision matches no row, so it changes nothing and
   comes back as a conflict.
3. **Conflicts are the user's choice.** "Keep my version" saves over the newer
   copy. "Use the other version" takes it. A note deleted elsewhere can be
   saved again.
4. **Lost connection.** The draft is kept in local storage until it is saved.
   Retries back off from 1 s to 30 s, and saving starts again when the browser
   comes back online. A draft that wasn't saved before the tab closed is
   restored the next time the note opens.

Saved explorations use the same revision check. "Save changes" from a tab
opened before another save is refused with an explanation, and the user can
save the view as a new exploration instead.

## Privacy

- Notes and descriptions are private: RLS gives each user only their own rows.
- A share returns only the view, plus a title and a description written for
  that link. Migration 9 stops `get_shared_exploration()` and
  `list_public_explorations()` from falling back to the owner's private
  description.
- Share snapshots contain no notes.

## Database (migration 9)

`supabase/migrations/20261201000900_library_notes.sql`:

- `exploration_notes.model_id`, `level_id` and `revision`, and a target check
  that accepts a chip on its own;
- `saved_explorations.revision`;
- triggers that start revisions at 1 and bump them on every update;
- shares that show only the share's own description.

The tests are in `supabase/tests/003_library_notes.sql` (17 checks), run by
`npm run db:test`.

For the hosted project, run `11_library_notes.sql` and then
`12_verify_phase8.sql` in the SQL Editor. Both are in the project files,
under `phase-8/sql/`.

## Tests

| Command | What it checks |
|---|---|
| `npx vitest run src/lib/notes src/components/lab/chip` | Autosave ordering, conflicts, offline and restore; Markdown safety; note views and groups; restore and migration; library search, filters and sort; explorer links |
| `npm run db:test` | 102 database checks, including the 17 for Phase 8 |
| `npm run build:accounts-e2e && npm run e2e:library` | The browser test, described below |

The browser test (`scripts/e2e/library-notes.e2e.cjs`) runs against the
same mock Supabase as the accounts test. It goes through these steps:

1. Save a view with a title, a description and a picture.
2. Write a part note and a pinned whole-chip note.
3. Close the browser, come back, and find the view in the library with its
   picture.
4. Open it and compare the restored state (level, part, camera, layers,
   explosion, x-ray, cutaway) with what was saved.
5. Edit the note.
6. Save changes, and check that an older tab is refused.
7. Edit one note in two tabs and resolve the conflict.
8. Type while offline, then reconnect.
9. In the library, duplicate, rename, search, filter, sort and delete.
10. Share with a public description, and check that a guest sees neither the
    notes nor the private description.
11. Check the views on the notes page, and that a part note opens the model
    focused on that part.
12. Open a view from a newer model version, with a part that no longer exists.
13. Check phone widths, and that there were no page errors.
