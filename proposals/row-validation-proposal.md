# Proposal: validate recorded rows

**Status: core, phase 2, the reply-and-resubmit conversation and phase 3 implemented.** The phase-2 increments are the subproject-wide review queue, with filters, permission-aware bulk validation and next-record navigation, the guard against decisions on stale copies, automatic *To validate* nodes for configured tables and views, enrollment of existing records, check and action reports, goals, goal reports and subproject reports. Projects opt in to reviewing recorded data. New matching rows start **to validate**; a reviewer **validates** them or **returns** them with a comment. Validation is a **marker, not a gate**: it changes neither access nor the ability to save, including offline. See the [user guide](../docs/docsMd/validation_en.md) for what is available now.

## What this could feel like

A volunteer records a check at *North meadow → Plot B3* on a phone, without a connection. The check shows a grey chip, **To validate**. Back online it syncs, and Mara Keller, the species lead, sees **3** beside her subproject in the navigation tree. This example uses invented data.

She opens the first check. Above the form: **To validate**, and two buttons, **Validate** and **Return…**. The date, the counts and the photo look right, so she presses *Validate*. The chip turns green: **Validated · mara.keller@example.org · 12 June 2026**.

The second check records a ground cover of 125 %. She presses *Return…*, writes "125 % is impossible. 12.5?" and confirms. The chip says **Returned**, with her comment. The volunteer filters their checks by *Returned*, corrects the value and saves. The chip goes back to **To validate** and the comment stays, so Mara sees what she asked for. Weeks later someone corrects a count of the first check: it is **to validate** again, because its counts are part of it.

The project's goals have validation switched off. Their forms and filters never mention it.

## What was asked

| Requirement | How this proposal meets it |
|---|---|
| Owners, designers and appointed validators choose **if** and **what** to validate | Whole tables or existing table views per place level; a separate project switch for observations. **Off by default.** The database enforces who can change the settings |
| Rows awaiting validation are **easily visible** | A chip in the form, a **count** in the navigation tree, a **filter** and one review list across places |
| Users **filter** by validation state | The state is a column, so the normal filter, table views, exports and charts can use it |
| Switched off: **hidden** from forms and filters | Where the switch is off, no validation column is drawn anywhere |
| New matching rows start as **to validate** | The same enrollment trigger runs in PostgreSQL and in the local database. Applying a sync snapshot preserves the state from the server |
| Validators work efficiently: **single rows, all rows, a filtered set** | *Validate* in the form; *Validate all shown* in lists and the cross-place review queue, with a count to confirm |

## Words

| | English | Deutsch | Français | Italiano |
|---|---|---|---|---|
| the process | validation | Validierung | validation | validazione |
| a row that needs a decision | to validate | zu validieren | à valider | da validare |
| an accepted row | validated | validiert | validé | validato |
| a row sent back | returned | zurückgegeben | renvoyé | restituito |
| the person | validator | Validator / Validatorin | validateur / validatrice | validatore / validatrice |

The German, French and Italian words are proposals for the owner to review. *Validierung* is also what Info Flora, the national data centre, calls this step, so Swiss users know it. Words the app already uses for something else, and so not these: *check* / *Kontrolle* (a visit), *quality control*, *pending* (the offline queue), *accepted* / *refused* (the desktop companion's verdicts), *assessed* (observations), *status* (apflora's population status).

## Which rows

Validation belongs to **recorded data**: what people enter in the field and in the office, and a lead wants to look at before relying on it. From the subproject downward, never configuration.

| Rows | Validated? | Switch |
|---|---|---|
| Places, on each level | yes | `validate_places` on the place level |
| Checks, actions | yes | `validate_checks`, `validate_actions` on the place level |
| Check reports, action reports | yes, phase 2 (implemented; quantities are part of their report) | `validate_check_reports`, `validate_action_reports` on the place level |
| Goals, goal reports, subproject reports | yes, phase 2 (implemented; independently reviewed) | `validate_goals`, `validate_goal_reports`, `validate_subproject_reports` on the project |
| Quantities, taxa and files of a row above | **part of that row** | follows the row |
| Observations | yes | `validate_observations` on the project; review is independent of assessing and assigning an observation |
| The subproject itself | no | only designers create it |
| Projects, lists and their values, taxonomies, units, fields, layers, quality controls, exports, table views, form designs, users, roles, map templates | never | configuration: a mistake there is a design decision, not a datum to accept |

## What "validated" means

A validator accepts **a row as it was when they looked at it**. If it changes afterwards, the acceptance no longer holds, and the chip would say *validated* about data nobody has seen. So the database sends it back. Two consequences:

- **A row's parts count.** A check is mostly its quantities, taxa and files. Adding, changing or deleting one of them sends the check back to *to validate*, unless a validator did it. A place's checks and actions are rows of their own with their own state; they do not change the place.
- **The server decides, not the interface.** The GIS companion, imports, the API and offline devices all reach the database. The rules live in triggers, like the existing [write checks](../backend/db/init/12_writePermissionTriggers.sql). The client shows a new state once it has synced; an offline edit to a validated row shows the old state until then.

## What a row stores

Four columns on each table above, and on its history table:

| Column | Meaning |
|---|---|
| `validation_state` | `NULL` = outside validation · `to_validate` · `validated` · `returned`. A check constraint, and a partial index on `to_validate` for cheap counts |
| `validation_comment` | the validator's remark: shown with `returned`, kept when the row is edited, cleared by *Validate* unless the validator writes a note |
| `validation_by` | who made the last decision (an e-mail, like `updated_by`) |
| `validation_at` | when |

The server sets `validation_by` and `validation_at` itself and ignores what a client sends. It is not called *status*: apflora's populations already have a "Status". A side table was considered and rejected. Filters, table views, exports, OGC collections and charts all work on a table's own columns, so a column makes all of them work without further code.

## Who may do what

A project designer or owner may appoint **any project member**, including a reader, by setting `project_users.is_validator`. This is a responsibility on the directory entry, not a new level in the role hierarchy. A validator may configure validation and review rows they already have the roles to read. Designers and owners can also review in their existing scope. For observations, a writer in the **importing subproject** can review visible records even before assignment. Reviewers may validate their own work. Neither appointment nor a decision grants access to other rows or lets a reader edit their contents.

| Event | Who | Result |
|---|---|---|
| A row is created, its switch is on | anyone who may write | `to_validate`. A value the client sent is replaced. A validator's own rows too: four-eyes is a later option |
| A row is created, its switch is off | anyone who may write | `NULL` |
| *Validate* | a validator | `validated`, with who and when |
| *Return…* | a validator | `returned`; the comment is required |
| *Reopen*, taking a decision back | a validator | `to_validate` |
| Edit of a `validated` or `returned` row, or of one of its parts | a writer who is not a validator | `to_validate`; the comment stays |
| *Submit again* | a writer | `returned` → `to_validate`, without an edit |
| Edit of a `to_validate` row, or of a row with no state | anyone who may write | unchanged, except when the edit brings a previously nonmatching row into a selected view: then it becomes `to_validate` |
| Edit of a `validated` or `returned` row | a validator | unchanged: the validator answers for it |
| Setting a state, comment, who or when directly | a writer who is not a validator | refused with `42501` and a hint |

A `returned` row goes back to *to validate* **on its own** when its recorder edits it. Otherwise a corrected row sits in *returned* until someone remembers a button, and an offline recorder has one more step. *Submit again* covers the recorder who disagrees and changes nothing.

## Where to switch it on

The **Configure validation** dialog in the project header is available outside design mode. Appointing the first validator offers this dialog if no scope is configured; it does not switch on a table or mark rows. Removing the last validator does not change settings or decisions.

At each place level, choose all places, checks or actions, or individual **existing table views** enabled there. A selected view uses its existing filter; there is no separate validation filter to maintain. A row matching overlapping scopes has one state, not one decision per view. Observations have one project-wide switch. Turning on a scope never queues existing rows.

## What the switch does, and does not

- **On.** New rows start `to_validate`; the state is drawn in forms and offered in filters.
- **Existing rows stay `NULL`**, outside validation, until someone decides otherwise. **Implemented:** the configuration dialog offers *Submit for validation* and *Mark as validated* per enabled table/level and for observations, with a count and confirmation. Only matching, locally available records the user may validate are included. A record with a state is never enrolled again, including when it received that state on another device while enrollment waited offline. It is explicit because it writes history for every row.
- **Off.** New rows get `NULL`, and the columns vanish from forms and filters. States already set **stay**, and still protect themselves: editing a validated row still sends it back. Switching on again shows the truth.

## Making it visible and efficient

Phase 1:

- **In the form,** a block above the fields: the state, the comment, who and when. Validators get *Validate*, *Return…* and *Reopen*; a writer gets *Submit again* on a returned row. The form draws the block itself rather than leaving it to a form design, so a design can neither hide nor misplace it. The [check form](../src/formsAndLists/check/Form.tsx) is the pattern, and the filter pages reuse the record form: draw the block only where the switch is on.
- **In filters,** a radio for the state (to validate · validated · returned), written as `{ "$eq": … }` like the other radio filters. A text field would filter with ILIKE, which is wrong for a state.
- **In the tree,** a count of rows to validate on each subproject and place, like the observations to assess the [tree already counts](../src/components/NavDataProvider.tsx). It is one query per table over the partial index.
- **In lists,** *Validate all shown*, for validators: no filter is *all rows*, a filter is *a filtered set*. The confirmation shows the count and the states of the rows ("37 rows: 34 to validate, 3 returned"). It writes one operation per row through the normal queue, so it works offline and the server checks every row.

Phase 2:

- **Implemented: one list across places** at the subproject's `validation` route, reachable from its header and, while work is open, its tree. Places, checks, actions and observations share one list, using `ps_validation.records` so overlapping scopes produce one entry. Filters cover pending/returned, table and label/place text. Labels show the place path and configured view or place-level name. Bulk validation rechecks scope and the user's permission per row; filtered-out rows stay untouched. Form links preserve the queue's filters and offer *next to validate* and *back to validation queue*. The next cursor uses table and row ID, remaining stable when the current record leaves the queue after a decision. Writers can filter the visible returned records; there is no claim that `updated_by` identifies an assignee.
- **State icons in lists** were included in the core.
- **Implemented: automatic *To validate* nodes** for every enabled table or view, including places at both levels. They use the scope's current name and filter, include returned rows, and share the scoped queue's bulk review and next/back navigation. The owner chose automatic nodes instead of separate visibility switches on 13 December 2026. The view form's filter editor also offers the validation state. A view filtering on the state is not offered as a validation scope: a new row has no state when its scope is decided.

## Readers and outputs

**First version: a marker, not a gate.** Rows to validate are visible to everyone who can read the table today, and they sync as today. The alternative, hiding unvalidated rows from readers, would put the state into the sync shapes' `where`: every decision would move a row in or out of each reader's data. That is the most delicate part of the app to change, and it is not needed for a lead to look at what came in.

**Implemented: *validated only* outputs.** Exports, OGC collections, charts and reports show every record by default. Each can leave out records still *to validate* or *returned*, as an output filter rather than an access barrier; records outside validation count as validated. The owner first declined this phase, then decided on 13 December 2026 to build it as follows:

- **Exports:** a checkbox per run. The export's SQL reads every validatable table it names already filtered, so a join to a pending parent also leaves out the parent's validated children: the SQL is free, and a table that only qualifies others cannot be told apart. An export that reads a narrowed table around that filter — by its schema name (`public.checks`) or through a view — is refused with a message instead of delivering the records it should leave out; the app's current filter is held to the same rule.
- **Charts:** a saved `validated_only` column on the chart.
- **Reports:** a root setting of the report design (Puck), for its tables, lists and charts. A project report applies it to the subproject reports it contains; a chart or subproject report design with its own setting on keeps applying it.
- **OGC:** a `validated_only` column on the publication, for places, checks and actions.

Each record counts by its own state. A place that only qualifies other records still qualifies them; it is left out only where places are counted. Quantities, taxa and files follow their check or action. The options appear only in projects that validate something, and stay visible while turned on. No output excludes automatically.

## Sync, history and rollout

- **Columns.** Four per table above and the switches, added to the live table, the history table and the partman template, as [`08_rowOrder.sql`](../backend/db/init/08_rowOrder.sql) did. A from-scratch build takes them from `04_createTables.sql`.
- **Shapes.** Tables whose [shape](../backend/auth/shapeDefinitions.mjs) lists its columns (checks, actions, place levels and the report tables) get the new ones in the same change. `tests/shapeScopeIntegrity.test.ts` fails by name if one is missing.
- **Order of release: backend first, then the frontend and companion.** A narrower column list remains accepted, but shapes with no column list (`projects`, `places`, `observations`, `goal_reports`) deliver new columns to old clients too. Those clients need updating before they can apply those messages. Coordinate migrations and client releases; a new browser asking for columns an old server lacks gets a 403. Each client downloads a changed table once.
- **Companion.** Nothing to change in phase 1. A geometry edit of a validated row in a GIS sends it back, like any other edit.
- **History.** Decisions and state changes show in the time machine. Restoring an old version never restores a state: the columns go on `excludedRestoreFields`, and the restore counts as an edit.
- **Production.** Migrated by hand, with the owner's separate go-ahead, as with the role and map-template changes.

## Details to settle while building

- **A decision is not an edit.** Ideally it leaves `updated_at` and `updated_by` alone, so *last edited by* still names the recorder. The history list and the map's edit version both read `updated_at`; check them first.
- **What counts as content.** Every column except a short list: label, bounding box, sort and row-order columns, timestamps, `updated_by`, the validation columns. A write made by another trigger, such as recalculating a label, never resets (`pg_trigger_depth()`). A new column counts by default, so forgetting it errs towards *to validate*.
- **Parts send the parent back through a narrow door:** a `SECURITY DEFINER` function that can change the validation columns only, on one row by its key. Deleting a validated check with its parts must not fail.
- **Offline races.** A validator offline may decide on a stale copy. **Implemented:** a decision carries the `updated_at` the validator saw of the record and of each part its form shows, and [`apply_operations`](../backend/db/init/14_applyOperations.sql) refuses it as `stale` when someone else changed, added or removed one of them since; the browser shows the server's state again and asks for a new review. The validator's own edits and decisions do not count.

## Tests, documents and translations

- **Unit tests** on the real schema in PGlite: the default at insert with the switch on and off; every transition above, including the refusals; an edit of each part table sending the parent back; every ignored column leaving the state alone; a cascade write not resetting it; switches changing for designers only; history rows; `apply_operations` accepting the columns; shape integrity.
- **E2e:** a recorder creates a check offline, it reconciles as *to validate*, the validator validates, the filter finds it. Plus [`e2e/sync-shape-change.spec.ts`](../e2e/sync-shape-change.spec.ts), since shapes change.
- **Documents,** in four languages: a new page `/docs/validation`; the configuration page, whose line "quality controls are not an approval workflow" needs a pointer, and whose roadmap line becomes real; the onboarding page and the user-role page, for who validates; a chapter in `dev-documentation.md`.
- **Translations:** every label, button and message through the usual extraction, in German, English, French and Italian.

## Phases

1. **Core, on places, checks and actions.** Switches with server enforcement; columns, migration and shapes; the triggers (default, transitions, edit and part resets); the form block and filter; the tree count; *Validate all shown*; documents, translations, tests.
2. **Working efficiently.** The list across places and *next to validate* are implemented. The stale-decision guard, the *To validate* view, explicit enrollment of existing records, check and action reports, goals, goal reports and subproject reports are implemented. Open-state icons in ordinary lists were included in the core. The conversation extension below is implemented.
3. **Implemented.** Explicit *validated only* output options for exports, OGC, charts and reports (see *Readers and outputs*). There is no automatic exclusion and no four-eyes requirement.

Not proposed: **notifications** (the count and the filter are the signal) and **locking** (writers can still edit and delete a validated row; an edit sends it back and a deletion shows in the history. A lock would block offline edits for little gain).

**Additional phase-2 extension, implemented:** a conversation stored as a JSONB array on each reviewed record, not in a separate table or as a client-replaced array. Writers and validators can use *Reply* without changing the state, or *Reply and resubmit* on returned records, storing the reply and transition atomically. The server locks the parent and appends each message, so concurrent replies do not overwrite one another; stable message IDs make retries idempotent. The discussion follows the record's existing read and sync scope, is retained in history, and is not overwritten by restoring an older version. Existing comments are migrated from the record, available history and the prototype message table. A stale resubmission changes neither the state nor the thread and retains the unsent reply for editing. A new reply by someone else also invalidates an older offline decision.

A pilot first: one project, checks only, one place level, one validator, a few weeks of real recording. Count how many rows come back and why, and how long a validator needs per row. If it works for checks, switch on actions and places.

The choice of a first pilot project remains separate from building the feature.
