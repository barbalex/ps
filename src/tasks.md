---
---

---

---

---

---

---

---

---

---

---

---

---

---

---

---

---

---

---

---

---

---

downloading all own data: files are not. their links go to uploadcare. how to deal with this?

---

Two tables are never synced to the browser: project_qc_assignments (which project quality control runs on which subproject) and action_report_quantities. Rows written on another device never arrive, so they are missing from the export too. This looks like a bug in its own right; I left it alone because it changes sync.

---

Map templates (map_preferences.*) are server-only and not in the export. Minor.

---

normal ordering of dates: down, thus newest above? Would be helpful once only 'last x' are shown
I guess we should have the ability to design ordering.

Places where this is relevant:

- goals
- observations (to assess, not to assign, assigned)
- action reports

---

---

---

---

DOING:

**Validation**: continue with phase 2

---

Validation happens once. After that a forms data might be visited several times. Issue: Validation (especially with a discussion) takes up prime space at the top. That prime space makes sense while validating, but no more later. Once status is validated, the validation should move to the bottom of the form (above its subforms) where it can live as a closed area that can be opened.

---

'xxx to validate':

I said:
"Some tables/views? can be set to be rendered as subforms in configuration (project, place levels). Their 'xxx to validate' should follow the configuration setting of xxx itself. I saw it for 'Subproject Reports to validate': It appeared in the nav tree but without 'Reports'."

You changed and answered:
"Validation tree nodes now appear only beside their visible source list, so inline reports no longer show up as orphaned “to validate” nodes. Their records remain available in the validation queue."

What I meant was: If a table or view is rendered as a subform and thus not in the nav tree, not only should the validation node not be rendered in the nav tree. but: the validation list should be rendered as an additional subform under the table's subform in the parent's form.

---

The validation area/card now moves top or bottom depending on validation state. that is great. when it is at the bottom: the title needs not be: 'Validation: (icon) Validated'. Nicer would be: '(icon) Validated'

---

---

We need the ability to export all data of an account. done.

---

Account form (/data/users/018cf95a-d817-7000-92fa-bb3b2ad59dda/accounts/018cf958-27e2-7000-90d3-59f024d467be) vs setttings (/data/settings): I feel that 'Your data' in settings belongs in the account form. Is there a good reason to leave it in settings?

---

Coupled with the ability to export all data of an account is the ability to _import_ it.
Is this only possible on an empty account or can the import add its data to the existing? I _think_ that would be good.

Hard part: Data migrations. Not sure if that can be handled. Of course tables and columns that were added _since_ the export will receive no data. And tables and columns that were removed since as well (the import should prevent an error and instead inform the user). Does this cover most cases? I realize that this can not cover 100% of cases. The only way to cover them would be to re-install the data model that existed at the export date. Which is not possible for this project. correct? Maybe there is a way to document migrations and run them on the data that is being imported?

---

We need the ability to:

- remove all data from the server while deleting the account. In this case lokal data should remain and the app still work for all functions not needing the server. Minimum requirement: Exporting ones data. Not sure if this is even possible. Maybe we need a specific account type to enable this.
- remove all data from the server without deleting the account?

---

---

---

---

Upstream reports
I have not filed anything; these are drafts if you want to.

PGlite — "PGliteWorker can miss the worker's leader-now: isLeader stays false in a single tab" In packages/pglite/src/worker/index.ts, init() awaits acquireLock(tabCloseLockId) at line 154 before adding the leader-now listener at line 184. The worker posts ready and leader-now back to back (lines 541–571). If the main thread is busy across both, the second message is dropped and isLeader never flips, while queries work. Seen on 0.6.0; the same order is on main. Fix: register the listener before the first await, or have the worker re-announce on tab-here. Workaround on our side: post a custom message from init().

Electric — "1.8.1: Materializer crashes in Casting.uuid_to_string on move-out of a binary uuid parameter" When a parameter value moves out of a subquery dependency, Materializer.process_move_event/6 (materializer.ex:839) calls Casting.uuid_to_string/1 (casting.ex:51) with a binary uuid and fails with {:badmatch, :error}. Electric removes the shape and about 80 dependents ("Materializer shape invalidated"). Clients recover via 409. materializer.ex is unchanged since September.

---

---

---

---

error_reports

---

---

---

---

---

---

finish table_views:

- manually create the ones for 'Art Idealbiotop' and "Biotop" Feldgruppe to test how it works. then have them be created as part of the import. NB (2026-11): Feldergruppen are now per table (like Ansichten: tables list → table → groups), and the view form links to them when the table has none yet
- children: where do we choose which to use? place children in places config (exists for checks), rest in project config? Is it implemented to add this to the respective configs once a table_view was created?

---

---

done but to test and enhance:

new feature: design an own form to replace auto-generated one

similar as done for reports?

- simplest way to design would be a menu in the regular form when project is in editing mode
- enable toggling between autogenerated and self designed form
- enable building a grid
- enable using images
- printable
- can it also work offline (images?)

---

placement of 'Design form'?

---

soft deletes? Syncing can get fucked up without...

On soft deletes
Your instinct is right in general. Sync systems need tombstones, and physical deletes combined with replaying history is exactly where this bites. I would still not take on soft deletes for this bug alone:

- It is a whole-schema change with a long tail. Every list, count, report, export and sync filter must exclude deleted rows. Unique keys such as layer names per project collide with deleted rows. Cascades stop working, so children must be flagged too. Real erasure needs a separate path, and storage never shrinks.
- Half of it already exists. Deleted rows are archived in the *_history tables, and the undo bar captures the deleted rows and their cascade before the delete.
- This bug was narrow. It came from new clients replaying the whole log, and it now has a contained fix in one client-only SQL file.

The cheaper root-cause fix is on the reading side: start a new client from a current snapshot instead of the beginning of the log. The sync client requests the full log today. I have not checked whether the current sync client and Electric support that.

If you want soft deletes for product reasons, such as a recycle bin or longer undo, treat it as its own project.

---

completing apflora functionality:

- dropdown lists:
  - all _werte tables
  - ae_taxonomies
- EKF form ui
- EKF login and work
- beob
- biotop in check form
- exports
- export checks as observations
- re-import observations while upserting and recognizing own checks
- prepare and print EKF-Kontrollen
- plan checks
- maps: symbology?
- maps: layers (wms, ...)
- files
- quality controls
- more?

---

later:

---

enforce two-factor auth?

Where it does make sense is for privileged accounts: project owners, app admins, and anyone handling confidential data. I would build that as a gate: such a user signs in with a password and is asked to set up a passkey or an authenticator before going further.

Recommendation
Leave it optional during the preview and point users to passkeys, which I am about to get working on promote-species.app. Decide on enforcement for owners and admins when the first real organisations come on board, with the preview account exempt.

---

---
