# Proposal: enter repeated records in a list

**Status: proposal only, 8 December 2026.** Start with the values of **one check at a time**. Keep the check visible, enter several measurements without opening a form for each one, and keep the full form one click away. Make list entry an option a project can enable, not a replacement for every list.

## What this could feel like

A surveyor opens an existing check. At the top, even after scrolling, they see **North meadow → Plot B3 · Check of 8 June 2026 · Quadrat survey**. Below is their team's recording sheet. This example uses invented data:

| Unit | Value | What the app has recorded |
|---|---|---|
| Flowering stems (count) | 0 | A count was made: no flowering stems. |
| Ground cover (%) | 12.5 | A measurement was made. |
| Browsing class | *Choose a class…* | Nothing yet. This is a prompt, not a record. |

The surveyor selects a browsing class and presses **Save and next**. The first two measurements and the check are untouched. They can add another measurement or open the full form for an exception. If they leave the third line unanswered, nobody downstream sees a zero, an absence, or even a third measurement.

The parent heading is part of data entry, not decoration. Use the project's place and check labels, the date, and enough context to tell two visits on the same day apart. A designer might add protocol or observer **if it belongs to the check**. A counting method that can vary from row to row belongs beside the value instead. Parent fields are read-only here: correcting the date means opening the check once, not editing what looks like one cell on one child.

## Where a list earns its space

| Candidate | Why, and for whom |
|---|---|
| **Values of a check** (`check_quantities`) | Best small pilot: one visit, a few project-defined units, short answers. Useful on a tablet in the field and for someone transcribing paper sheets with a keyboard. |
| **Taxa recorded during a check** (`check_taxa`) | Often the bigger saving for a species survey: taxon, unit, value and perhaps counting method on one line. These are **not** interchangeable with check quantities: the [apflora importer](../backend/db/generate_apflora_example_sql.mjs) puts its counts here. If the pilot team records taxa, trial this sheet rather than asking them to change their data model. |
| **Values of an action or report** | A crew records several outputs of one intervention; a project lead transcribes several indicators for one reporting year. The same interaction could work, but the heading must identify the action or report and use its own units and defaults. |
| **Several sibling checks or actions at one place** | Useful later for an office user entering dates and a few short fields. Here each row **is a visit or action**, not a measurement. Use the place as the heading and open the row for its children; don't mix both levels in the same editable row. |

Use the form for a single complex record, geometry, attachments, long notes, or answers with many conditional follow-ups. If the records already exist in a spreadsheet, consider the [existing file import](../src/components/shared/ListRecordImport.tsx) for the lists it supports. Inline entry solves a different problem: capturing or correcting individual records as you go, including offline.

## What a designer or owner would configure

In the **place-level settings**, next to the existing check-quantity switches, offer **Configure list entry**. Start with one shared layout per project, place level and kind of child. If quantities are disabled at that level, a layout cannot turn them back on. With no enabled layout, the current list and forms behave exactly as today.

1. **Choose what identifies the parent.** Place and check identity stay visible. Pick at most a few extra fields from those normally shown in that check or table view. Don't expose a field reserved for another view just because a designer can see it in design mode.
2. **Choose what the recorder moves through.** The quantity sheet starts with *Unit → Value*. Let the designer order the entry columns, mark context as read-only, and put the first input where work starts. A team measuring the same three indicators can pin three unit shortcuts in paper-sheet order. Another team can leave the unit picker open and start with the project's usual unit. A shortcut proposes a **new** row; it never creates data by itself or replaces an existing measurement with the same unit.
3. **Reuse field definitions rather than creating a second form designer.** The unit determines whether *Value* is an integer, decimal, text, or a choice from its configured list. On a later taxon sheet a designer could choose *Taxon → Counting method → Value*, with the default unit still visible. Bind custom fields by field ID and units by unit ID, not by translated label or column position. Respect field groups, conditional visibility and validation. If a necessary field can't be entered, offer the form rather than saving an incomplete row.
4. **Preview, publish, or turn it off.** Preview the layout with sample rows at phone and desktop widths; preview must never write observations. Publishing changes presentation for the team, not existing records. Only project designers and owners publish. A writer can use the layout within their normal scope or choose the form; a reader cannot edit through it.

Don't start with multiple named layouts for every list. If the same project genuinely needs different sheets for, say, volunteer and professional checks, add an override on the **existing check table view**: view layout first, then place-level layout, then ordinary list. Reuse its filters and labels; don't invent a second way to define which checks belong to a view.

## Where lists differ from forms

- **One active row, explicit save.** Tab and Shift+Tab move between controls; Enter in a completed value can save and start the next row. In an open picker, Enter selects the option first. Provide visible Save, Save and next, and Cancel buttons. Escape cancels the unsaved row, not a previous save. Focusing a blank row, scrolling, or tabbing through defaults writes nothing. On a parent switch or navigation with a dirty row, offer Save, Discard or Stay; never carry the draft to another check.
- **Keep the cursor attached to the record.** Identify edits by parent and child IDs, never row index. A live label change, sort, filter or incoming sync must not move the next keystroke to a different measurement. Keep the active row in place until the edit ends. If a value changed underneath the draft, show both before saving; if the parent disappeared or is no longer readable, stop editing rather than reattaching it elsewhere.
- **Make errors local and units explicit.** Keep an invalid entry visible, focus the failing cell and explain the correction with its unit. Accept a measured `0`; don't turn a blank into zero, silently round a count, or treat a decimal comma as a thousands separator. A list-backed unit accepts only current choices for new entries. Show an old, retired choice as recorded. Changing unit must not silently reinterpret an existing value. Never carry the previous row's measured value into the next.
- **A phone should not need a spreadsheet.** Use labelled, stacked controls for the active row on a narrow screen, large touch targets and a compact parent heading that remains visible above the software keyboard. On desktop use a table with proper headers, visible focus and a keyboard path out. A screen reader should announce the measurement, unit, error and save result without depending on colour. The full form remains available on either device.
- **Don't multiply mistakes.** Clearing an input is not deleting a record. Leave deletion to the existing record action in the pilot. Defer multi-row paste, fill-down and bulk delete; any later bulk action needs a preview of the target rows and validation before writing. Likewise, don't start with a matrix of checks × units: two measurements with the same unit can belong to one check. One cell would have no unambiguous record to update.

## How it fits the app

The [check screen](../src/formsAndLists/check/WithAll.tsx) can already show its quantities and taxa beneath the parent. The [quantity list](../src/formsAndLists/checkQuantities.tsx) currently shows linked labels; Add [creates a child](../src/modules/createRows.ts) with the project's default unit, then opens its form. Put the optional editor in that child list so it also works when quantities open separately. Query one check's rows and its unit choices together for the sheet, not one live form and subscription per cell.

- **Recording:** Keep a new line in UI state until it is valid and saved. Extend the existing create path to accept the completed row: one child ID, one local insert and one queued insert, not an empty insert followed by updates. Share unit/value handling with the [quantity form](../src/formsAndLists/checkQuantity/index.tsx); an edit writes the intended typed fields for that child together, not a copy of the whole visible list. Use the normal PGlite write, [operation queue and aggregation](../src/modules/operationAggregation.ts), permissions and history. Say **saved on this device** while offline, not **synced**. On a server refusal use the normal rollback, identify the affected row and leave the other rows alone. Checking a draft against local changes does not guarantee two offline devices cannot conflict.
- **Configuration:** For a deployable pilot, a small synced configuration table keyed by place level and child kind would suffice: one validated layout with allowed field references, ordered unit shortcuts and parent context. It holds **no measurements**. Scope reads to the project and enforce `design`/`own` on configuration writes in the database as well as in the [design UI](../src/modules/useMayDesignProject.ts); the ordinary [project write check](../backend/db/init/12_writePermissionTriggers.sql) is not a designer check. Follow the normal schema, [shape](../backend/auth/shapeDefinitions.mjs) and policy process. A stale layout referencing a removed field or unit should name the problem and offer the ordinary form, never guess a replacement.

## A pilot worth running

First, have a recorder show one actual recording sheet and a designer reproduce its order and context in a mock-up. Confirm whether each paper line is a quantity, a taxon count, or a whole check. This choice matters more than which grid component to use.

Then compare the current forms with the proposed sheet on **the same task**, using invented records: two easily confused checks, ten values, a measured zero, one deliberately unmeasured unit, a wrong unit to correct, and an interruption halfway through. Try a keyboard, a phone and the field team's usual device. Time to **correctly saved** results, including corrections; count wrong parents, wrong units and phantom rows, not just taps.

Proposed decision gate, not a benchmark result: aim for **at least 25% less median entry time** on the target device, no more incorrect values than with forms, and **zero wrong-parent or unintended records**. A designer should be able to set up the second team's layout without a developer. Before extending to another list, test keyboard and screen-reader entry, Cancel and parent switching, two measurements with the same unit, concurrent edits, reader versus writer versus designer access, and an offline save → reload → reconnect verified in Postgres. If compact entry only wins on desktop, offer it there without making phone users give up their form.
