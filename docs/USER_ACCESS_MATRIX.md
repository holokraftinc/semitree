# User access matrix

Guest = not signed in. Student = signed in, free account. Admin = row in `public.user_roles`.
"Switch on" means `NEXT_PUBLIC_LOGIN_FIRST_ENABLED=true`. Until then everything marked "Student" for a page or lab is still open to guests, as today. Rows marked **always** are enforced whatever the switch says.

## Pages and content

| Resource | Guest | Student | Admin | Notes |
| --- | --- | --- | --- | --- |
| Home, industry, Explore India, companies, careers, supply chain | Yes | Yes | Yes | Category A |
| Learning paths, lesson and course introductions | Yes | Yes | Yes | Lessons stay public in the database too |
| 3D Labs introduction (`/labs`) | Yes | Yes | Yes | Lists labs with lock icons |
| Public 3D trial (`/labs/trial`) | Yes | Yes | Yes | Built in the next phase |
| Project list (`/projects`) | Yes | Yes | Yes | Cards for all projects, locks on non-public |
| Public projects: `transistor-switch`, `half-adder` | Yes | Yes | Yes | Exactly two |
| Every other project (16) and the workspace | Prompt | Yes | Yes | |
| Quiz list, sample quizzes `fundamentals-sample`, `transistors-sample` | Yes | Yes | Yes | Results are not saved for guests |
| Other 28 quizzes, assessments | Prompt | Yes | Yes | |
| Dashboard, library, notes, bookmarks, progress, account settings | Prompt (**always**) | Yes | Yes | |
| Sign-in, sign-up, callback, forgot/reset password | Yes | Yes | Yes | |
| `/lab/engine`, `/tools/preview` | Not found | Not found | Yes | Developer pages |
| `/admin/*` | Not found | Not found | Yes | Planned |

## Full 3D labs

| Lab | Routes | Guest | Student | Admin |
| --- | --- | --- | --- | --- |
| Inside a Chip | `/labs/inside-a-chip`, `/lab/chip` | Prompt | Yes | Yes |
| Transistor lab | `/labs/transistor`, `/lab/electronics/transistors` | Prompt | Yes | Yes |
| Transistor simulator | `/labs/transistor-simulator`, `/lab/electronics/switching` | Prompt | Yes | Yes |
| Logic gate lab | `/labs/logic-gates`, `/lab/electronics/logic` | Prompt | Yes | Yes |
| Circuit builder | `/labs/circuit-builder`, `/lab/electronics/circuits` | Prompt | Yes | Yes |
| CPU architecture lab | `/labs/cpu`, `/lab/electronics/cpu` | Prompt | Yes | Yes |
| Manufacturing lab (hub, 14 lessons, wafer, process, cross-section) | `/labs/manufacturing/**`, `/lab/manufacturing/**` | Prompt | Yes | Yes |
| Advanced packaging lab | `/lab/packaging` (and reserved `/labs/packaging`) | Prompt | Yes | Yes |
| Materials lab | `/labs/materials` (reserved, not built) | Prompt | Yes | Yes |
| Electronics hub | `/lab/electronics` | Prompt | Yes | Yes |

## Actions

| Action | Guest | Student | Admin | Enforced by |
| --- | --- | --- | --- | --- |
| Save an exploration, project, or note | No (**always**) | Yes | Yes | RLS (owner only) |
| Bookmark, record learning progress, submit a graded quiz | No (**always**) | Yes | Yes | RLS, `submit_quiz_attempt` |
| Read another student's records | No | No | No | RLS |
| Manage learning content, publish projects, manage quizzes | No | No | Yes | RLS (`is_admin()`) |
| Configure public projects, public 3D previews, lab access | No | No | Yes | `resource_access` table, RLS |
| Manage users and roles | No | No | Yes | `user_roles`, RLS |
| Read quiz answer keys | No | No | No | No client grant at all |
| Upload lab assets | No | No | Yes | Storage policy |

## Storage

| Bucket | Guest | Student | Admin |
| --- | --- | --- | --- |
| `lab-previews` (public trial assets) | Read | Read | Read, write |
| `lab-assets` (protected models and data) | No | Read | Read, write |
| `avatars`, `project-attachments`, `student-submissions` | Per earlier migrations (owner-only or public avatars) | | |
