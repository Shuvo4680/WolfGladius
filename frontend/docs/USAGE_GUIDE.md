# UI/UX usage guide

How to use each screen, who can do what, and the design rules behind the interface.
Screenshots from the automated run are in `docs/screenshots/` (e.g. `06-rtm-matrix.png`, `08-risk.png`, `09-readiness.png`, `14-mobile-rtm.png`).

## Roles

| Capability | Admin | QA | Viewer |
|---|:-:|:-:|:-:|
| View projects, requirements, tests, RTM, risk, readiness, reports | ✓ | ✓ | ✓ |
| Create / edit projects, requirements, manual tests, upload SRS | ✓ | ✓ | – |
| Generate AI test drafts; approve / reject tests and RTM links | ✓ | ✓ | – |
| Generate reports | ✓ | ✓ | – |
| Delete projects | ✓ | – | – |
| Edit Legion Score weights | ✓ | – | – |
| Audit log | ✓ | ✓ | – |
| Users & roles | ✓ | – | – |

Controls a role cannot use are **not shown**. Opening a restricted address directly (e.g. `#/users` as a Viewer) shows an "Access denied" page. This is a convenience only: the API must enforce the same rules.

## Navigation – everything within about 3 clicks

- **Sidebar** (becomes a ☰ drawer on phones): Dashboard · Projects · Search · Audit log · Users & roles (role-dependent). The workspace (tenant) name is shown at the top.
- **Top bar**: global search (type ≥2 characters → grouped results → Enter for the full page) and your name/role/sign-out.
- **Project tabs** (one click between them): Overview · Requirements · Test cases · Traceability (RTM) · Risk & execution · Readiness · Reports.
- Typical paths from the Dashboard: *review a pending AI test* = Projects → project → Test cases (3 clicks, verified by an automated test). The other project tabs are one click from any tab. From the dashboard you can jump to Projects, to a high-risk module's risk page, and to the audit log; the RTM gap banner links to the affected requirements, and `#/projects/<id>/rtm?gaps=1` opens the matrix on gaps only.

## Typical workflow (maps to the PDF's overall workflow)

1. **Sign in or create a workspace** – `#/register` creates a new tenant and makes you its Admin. OAuth buttons (Google/GitHub) appear when configured and a backend exists.
2. **Create a project** – Projects → *+ New project*. Search and a status filter narrow the list.
3. **Add requirements** – Requirements tab → *+ Add*, or *Upload SRS* (paste text or load a `.txt`/`.md` file ≤1 MB; lines like `FR1: The system shall …` or `1. The system shall …` become requirements). PDF/Word is future work.
4. **Generate tests with AI** – *Generate tests with AI* asks for confirmation, then creates **pending** drafts (backend/AI service does the real generation).
5. **Review tests** – Test cases tab. Each row shows an **AI** or **Manual** badge and a review state (**Pending / Approved / Rejected**). A banner says how many drafts await review. Approve one, reject one (a reason is required and is stored/audited), or select several and approve/reject in bulk. *View* shows steps, expected result and an "AI draft – check before approving" note.
6. **Check traceability** – Traceability tab (details below).
7. **Check risk and readiness** – Risk & execution, then Readiness.
8. **Produce evidence** – Reports tab → *Generate report* → wait for "Ready & signed" → Verify / Preview / Download.
9. **Audit** – Audit log (Admin/QA) shows who did what and when.

## Traceability matrix (RTM)

- Top cards: **coverage %**, requirements **awaiting review**, **coverage gaps**, **suggested links to review**.
- Rule shown on screen: a requirement is *covered* only when an **approved link** points to an **approved test**. Approving a link to a still-pending test does not change coverage (the dialog explains this).
- **Matrix**: rows = requirements, columns = tests. Each cell shows `✓ 91` (approved link, 91 % similarity), `? 66` (suggested, needs review), `✕ 97` (rejected) or `+` (no link). Click a cell to open details with *Approve link*, *Reject link*, *Reset to suggested* or *Create manual link*.
- Rows are tinted **red** (uncovered gap) or **yellow** (partial: waiting for approval); a red banner lists the uncovered requirements with a link to generate tests.
- Filters: text search, *Gaps only*, *Needs review*; `#/projects/<id>/rtm?gaps=1` opens with gaps pre-selected.
- **List view** (default below 900 px wide, also an accessible alternative on desktop): one card per requirement with each linked test, similarity, link and test status, and Approve/Reject buttons.

## Risk, execution and readiness

- **Risk colours**: red = High (score ≥70), yellow = Medium (40–69), green = Low (<40), grey = Not scored. Every badge has an **icon and a text label**, never colour alone. Modules can be filtered by level and are sorted highest first. A module without Git history shows "Not scored – No git history analysed" instead of disappearing.
- **Requirement risk** inherits the module's risk. **Execution – risk order** lists runs with pass/fail, duration and time (read-only; the Runner service produces them).
- **Readiness** shows the overall Legion Score and band, an **Evidence available** panel (e.g. "Performance: 1 of 12 requirements, 11 missing"), a per-requirement table with the four components (coverage, risk-adjusted pass rate, performance, data safety) and the AI summary. **Missing components are shown as "Missing" chips and counted – never hidden and never treated as 0.** The score averages only components that have data (weights renormalised) and the screen says so.
- The AI summary is labelled *AI-generated* and *Not yet reviewed by a person*.
- **Weights** (Admin only): four numbers that must total 100; the running total is shown and saving is blocked otherwise. Viewers/QA see them disabled.

## Reports and verification

- *Generate report* (name + HTML/PDF). The row shows "Generating…" (the page polls every 2 s) and then "Ready & signed" with a truncated SHA-256.
- **Verify** asks the server whether the stored file still matches its signature: green *Signature valid* or a red **VERIFICATION FAILED – do not trust this file**. You can also choose a file you hold; its SHA-256 is computed in your browser (not uploaded) and compared.
- **Preview** (HTML only) opens the report in a sandboxed iframe with scripts disabled. **Download** saves the file.
- In demo mode PDF is refused with an explanatory message (the backend produces PDFs).

## Audit log

Newest first, 10 per page. Filter by text, action type (project, requirement, test, link, srs, report, user, weights) and date range (an inverted range shows a warning). *Export this page (CSV)* downloads the visible page; spreadsheet formula characters are neutralised.

## Interface rules applied everywhere

- **Every data view has loading, empty and error states**; errors offer *Retry*. Buttons that call the server disable themselves while busy (no double submit).
- **Forms validate on the client first** (required, email format, password rules, password match, weight total, date range) with messages tied to the field (`aria-invalid`, `aria-describedby`), then show server `422` messages under the same fields.
- **Feedback**: short toasts (max 3, bottom-centre, never block clicks), banners for persistent conditions, confirmation dialogs for destructive actions.
- **Accessibility features implemented**: skip link, one `h1` per screen, `main` landmark, labelled controls, table captions and header scopes, focus trap and focus return in dialogs, `Esc` closes dialogs, visible focus rings, status never conveyed by colour alone, 44 px tab targets. These are checked by automated tests only (see VERIFICATION.md for what is not covered).
- **Responsive**: sidebar collapses to a drawer; tables scroll inside their own container; the RTM defaults to the list view on narrow screens. No horizontal page scroll on the ten key screens at 390 px (automated check).
- **Safety**: all dynamic text is escaped; AI content is always labelled; the UI states that AI suggestions need human approval.
