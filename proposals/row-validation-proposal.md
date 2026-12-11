# Proposal: validate recorded rows

**Status: proposal only, 11 December 2026.** A project chooses which kinds of recorded rows go through validation. A new row says **to validate**; a validator **validates** it or **returns** it with a comment; whoever edits a validated row sends it back to *to validate*. Validation is a **marker, not a gate**: it never blocks saving, offline included. It is **off by default and invisible wherever it is off**.

## What this could feel like

A volunteer records a check at *North meadow → Plot B3* on a phone, without a connection. The check shows a grey chip, **To validate**. Back online it syncs, and Mara Keller, the species lead, sees **3** beside her subproject in the navigation tree. This example uses invented data.

She opens the first check. Above the form: **To validate**, and two buttons, **Validate** and **Return…**. The date, the counts and the photo look right, so she presses *Validate*. The chip turns green: **Validated · mara.keller@example.org · 12 June 2026**.

The second check records a ground cover of 125 %. She presses *Return…*, writes "125 % is impossible. 12.5?" and confirms. The chip says **Returned**, with her comment. The volunteer filters their checks by *Returned*, corrects the value and saves. The chip goes back to **To validate** and the comment stays, so Mara sees what she asked for. Weeks later someone corrects a count of the first check: it is **to validate** again, because its counts are part of it.

The project's goals have validation switched off. Their forms and filters never mention it.

## What was asked

| Requirement | How this proposal meets it |
|---|---|
| Owners and designers choose **if** rows are validated and **what** rows | One switch per kind of row, and per place level where a kind exists on two levels. **Off by default.** Only designers and owners can change it, **enforced by the database**, not only hidden in the interface |
| Rows awaiting validation are **easily visible** | A chip in the form, a **count** in the navigation tree, a **filter**; phase 2 adds one list across places |
| Users **filter** by validation state | The state is a column, so the normal filter, table views, exports and charts can use it |
| Switched off: **hidden** from forms and filters | Where the switch is off, no validation column is drawn anywhere |
| New rows start as **to validate** | The server sets it at creation, and it is the authority: imports, the GIS companion and the API reach the database too. The create functions set it as well, so the chip shows at once |
| Validators work efficiently: **single rows, all rows, a filtered set** | *Validate* in the form; *Validate all shown* in lists, with a count to confirm; phase 2 adds one list across places |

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
| Check reports, action reports | yes, phase 2 | `validate_check_reports`, `validate_action_reports` on the place level |
| Goals, goal reports, subproject reports | yes, phase 2 | `validate_goals`, `validate_goal_reports`, `validate_subproject_reports` on the project |
| Quantities, taxa and files of a row above | **part of that row** | follows the row |
| Observations | no | they already have their own assess-and-assign path |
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

A **validator** is, in the first version, anyone with the `design` or `own` role covering the row: the same people the database already lets manage the members of that subproject or place (`user_can_manage_subproject_roles`, `user_can_manage_place_roles`). The interface mirrors this with a small hook like [`useMayDesignProject`](../src/modules/useMayDesignProject.ts); the server decides.

| Event | Who | Result |
|---|---|---|
| A row is created, its switch is on | anyone who may write | `to_validate`. A value the client sent is replaced. A validator's own rows too: four-eyes is a later option |
| A row is created, its switch is off | anyone who may write | `NULL` |
| *Validate* | a validator | `validated`, with who and when |
| *Return…* | a validator | `returned`; the comment is required |
| *Reopen*, taking a decision back | a validator | `to_validate` |
| Edit of a `validated` or `returned` row, or of one of its parts | a writer who is not a validator | `to_validate`; the comment stays |
| *Submit again* | a writer | `returned` → `to_validate`, without an edit |
| Edit of a `to_validate` row, or of a row with no state | anyone who may write | unchanged: a row with no state stays outside validation |
| Edit of a `validated` or `returned` row | a validator | unchanged: the validator answers for it |
| Setting a state, comment, who or when directly | a writer who is not a validator | refused with `42501` and a hint |

A `returned` row goes back to *to validate* **on its own** when its recorder edits it. Otherwise a corrected row sits in *returned* until someone remembers a button, and an offline recorder has one more step. *Submit again* covers the recorder who disagrees and changes nothing.

| Who validates | For | Against |
|---|---|---|
| **A. `design` or `own` covering the row** (proposed for the first version) | No new role. The species lead who designs their subproject validates it. Reuses the existing probes; role policies, shapes and member screens stay as they are | A validator can also manage members, wanted or not |
| B. A separate "may validate" flag on role rows | A writer can validate without any design right | The flag must cascade like roles do, between general and specific roles. New column on three role tables, the member screens, new probes, docs |
| C. A new level between `write-all` and `design` | Clear in the docs | Touches every policy, shape, trigger and the role docs: the heaviest |

Start with A. Move to B if a project wants validators who are not designers.

## Where a designer switches it on

**Proposed:** boolean switches next to the existing ones, in the **place-level form** (`place_levels`, where `checks`, `check_reports` and `actions` already are) and the **project form** (where `goals` and `subproject_reports` are). All default **off**. A *Validation* group appears in both forms, only while designing, like the other switches. The pattern exists, there is no new table, and so no new shape, row-level policy or history.

*Server enforcement.* Today a [`place_levels` write](../backend/db/init/12_writePermissionTriggers.sql) passes for anyone who may write the project, and design mode hides the switches in the interface only. That is not enough here: a writer could switch validation off through the API, or on for everybody. A trigger on `place_levels`, and a rule in `enforce_projects_write` like the one that already makes the project area designer-only, refuse a changed `validate_*` column unless the user designs the project.

*Alternatives.* A jsonb column `validation`: flexible, but with no defaults or types, and every consumer must know its keys. A configuration table: room for "which rows, by filter" later, but a new shape, policy row, history and docs. One switch per kind of row for the whole project, without levels: simplest, but a project cannot validate checks on level 2 only.

*What rows.* The proposal answers it by kind of row and place level. Choosing rows by filter is a possible later step; see the questions below.

## What the switch does, and does not

- **On.** New rows start `to_validate`; the state is drawn in forms and offered in filters.
- **Existing rows stay `NULL`**, outside validation, until someone decides otherwise. Phase 2 adds one explicit action, *put the existing rows into validation*, to mark them *validated* (you trust what is there) or *to validate* (you want to look). It is explicit because it writes history for every row.
- **Off.** New rows get `NULL`, and the columns vanish from forms and filters. States already set **stay**, and still protect themselves: editing a validated row still sends it back. Switching on again shows the truth.

## Making it visible and efficient

Phase 1:

- **In the form,** a block above the fields: the state, the comment, who and when. Validators get *Validate*, *Return…* and *Reopen*; a writer gets *Submit again* on a returned row. The form draws the block itself rather than leaving it to a form design, so a design can neither hide nor misplace it. The [check form](../src/formsAndLists/check/Form.tsx) is the pattern, and the filter pages reuse the record form: draw the block only where the switch is on.
- **In filters,** a radio for the state (to validate · validated · returned), written as `{ "$eq": … }` like the other radio filters. A text field would filter with ILIKE, which is wrong for a state.
- **In the tree,** a count of rows to validate on each subproject and place, like the observations to assess the [tree already counts](../src/components/NavDataProvider.tsx). It is one query per table over the partial index.
- **In lists,** *Validate all shown*, for validators: no filter is *all rows*, a filter is *a filtered set*. The confirmation shows the count and the states of the rows ("37 rows: 34 to validate, 3 returned"). It writes one operation per row through the normal queue, so it works offline and the server checks every row.

Phase 2:

- **One list across places** for a subproject: every row to validate, filterable, with the same bulk action and *next to validate* in the form. Recorders get the same list for the rows **returned to them**, with the validator's comment, so they need not look through every place, as Info Flora's *Stand der Validierungen* page does for observers.
- **State chips in lists,** and a *To validate* table view offered with one click. A designer can already make one by filtering on the state; its count then shows under each place.

## Readers and outputs

**First version: a marker, not a gate.** Rows to validate are visible to everyone who can read the table today, and they sync as today. The alternative, hiding unvalidated rows from readers, would put the state into the sync shapes' `where`: every decision would move a row in or out of each reader's data. That is the most delicate part of the app to change, and it is not needed for a lead to look at what came in.

What *accepting recorded data into the dataset* means for **outputs** is a separate step, phase 3: **validated only** for exports, OGC collections, charts and reports. The state is a column, so a designer can already filter on it in an export or a view. At Info Flora the validators have the last word on whether a record is used, and unvalidated records can be left out of maps, exports and analyses; the same idea fits here, as an output filter, not an access barrier.

## Sync, history and rollout

- **Columns.** Four per table above and the switches, added to the live table, the history table and the partman template, as [`08_rowOrder.sql`](../backend/db/init/08_rowOrder.sql) did. A from-scratch build takes them from `04_createTables.sql`.
- **Shapes.** Tables whose [shape](../backend/auth/shapeDefinitions.mjs) lists its columns (checks, actions, place levels and the report tables) get the new ones in the same change. `tests/shapeScopeIntegrity.test.ts` fails by name if one is missing.
- **Order of release: backend first, then the frontend.** The server accepts a narrower column list than it defines, so older browsers and companions keep syncing. A new browser asking for columns an old server lacks gets a 403. Each client downloads a changed table once.
- **Companion.** Nothing to change in phase 1. A geometry edit of a validated row in a GIS sends it back, like any other edit.
- **History.** Decisions and state changes show in the time machine. Restoring an old version never restores a state: the columns go on `excludedRestoreFields`, and the restore counts as an edit.
- **Production.** Migrated by hand, with the owner's separate go-ahead, as with the role and map-template changes.

## Details to settle while building

- **A decision is not an edit.** Ideally it leaves `updated_at` and `updated_by` alone, so *last edited by* still names the recorder. The history list and the map's edit version both read `updated_at`; check them first.
- **What counts as content.** Every column except a short list: label, bounding box, sort and row-order columns, timestamps, `updated_by`, the validation columns. A write made by another trigger, such as recalculating a label, never resets (`pg_trigger_depth()`). A new column counts by default, so forgetting it errs towards *to validate*.
- **Parts send the parent back through a narrow door:** a `SECURITY DEFINER` function that can change the validation columns only, on one row by its key. Deleting a validated check with its parts must not fail.
- **Offline races.** A validator offline may decide on a stale copy, and [`apply_operations`](../backend/db/init/14_applyOperations.sql) has no base-version check. Phase 2: a decision carries the `updated_at` the validator saw, and the server refuses a stale one with a clear message.

## Tests, documents and translations

- **Unit tests** on the real schema in PGlite: the default at insert with the switch on and off; every transition above, including the refusals; an edit of each part table sending the parent back; every ignored column leaving the state alone; a cascade write not resetting it; switches changing for designers only; history rows; `apply_operations` accepting the columns; shape integrity.
- **E2e:** a recorder creates a check offline, it reconciles as *to validate*, the validator validates, the filter finds it. Plus [`e2e/sync-shape-change.spec.ts`](../e2e/sync-shape-change.spec.ts), since shapes change.
- **Documents,** in four languages: a new page `/docs/validation`; the configuration page, whose line "quality controls are not an approval workflow" needs a pointer, and whose roadmap line becomes real; the onboarding page and the user-role page, for who validates; a chapter in `dev-documentation.md`.
- **Translations:** every label, button and message through the usual extraction, in German, English, French and Italian.

## Phases

1. **Core, on places, checks and actions.** Switches with server enforcement; columns, migration and shapes; the triggers (default, transitions, edit and part resets); the form block and filter; the tree count; *Validate all shown*; documents, translations, tests.
2. **Working efficiently.** The list across places, *next to validate*, chips in lists, the *To validate* view, *put the existing rows into validation*, the stale-decision guard; then the report tables, goals and goal reports.
3. **Downstream.** *Validated only* for exports, OGC, charts and reports; a validator flag (option B); optionally a lock and four-eyes.

Not proposed: **notifications** (the count and the filter are the signal) and **locking** (writers can still edit and delete a validated row; an edit sends it back and a deletion shows in the history. A lock would block offline edits for little gain).

A pilot first: one project, checks only, one place level, one validator, a few weeks of real recording. Count how many rows come back and why, and how long a validator needs per row. If it works for checks, switch on actions and places.

## Decisions for the owner

1. **Who validates:** `design` or `own` (proposed), or a separate flag from the start?
2. **What *to validate* means for readers:** a marker (proposed); also excluded from outputs (phase 3); or hidden from readers (the heaviest)?
3. **Existing rows at switch-on:** left outside validation (proposed), with the explicit action later?
4. **Returned rows:** back to *to validate* on the recorder's edit, plus *Submit again* (proposed)?
5. **A validator's own rows:** validated by themselves (proposed: a one-person project must work), or never by the author?
6. **What rows:** by kind and place level (proposed), or also by filter, for example only checks of one type?
7. **Observations:** outside (proposed, they have their own flow), or inside?
8. **Names:** *validation*, *to validate*, *validated*, *returned*, *validator*, and the columns `validation_*`.
9. **First pilot project and species.**

After the answers: phase 1 on a branch `feat/row-validation`, backend first.
