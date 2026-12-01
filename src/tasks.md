---
TODO: test passkey on mobile
TODO: test verification of login via email/password: does a banner appear before I verificated?
---

Better-Auth, possible extensions:

- Last Login Method: https://better-auth.com/docs/plugins/last-login-method
- payment: https://better-auth.com/docs/plugins/stripe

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

I am missing places level 2 checks in apflora project.

Actually: an own layer should only be built, if the corresponding table has been configured in place_levels. We need to implement this. It means also: when a table with geometry has been activated in place_levels, its vector layer has to be built.

---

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

---

user menu in appbar versus user form in data (/data/users/01a22557-6907-7d95-96e4-269fb9f3b128). It could become hard to understand differences. For instance: I searched for 'Delete account' in the abbpar menu first. Maybe we should put all the settings, data and data protection stuff in the form. And auth related stuff in the menu? Plus a 'settings' menu in the user menu that links to the form? What do you think would make sense?

---

---

every visitor downloads 415 KB gzipped of icons for the handful the UI uses. Separating them would need the map's marker rendering to load the full set lazily.

---

A first visit still downloads all 1,237 files. Merging the many tiny scripts into a few would speed that up, but it is a build change with its own risk, so I would treat it as a separate task

---

---

---

---

---

---

---

---

Offline files have no user docs yet

---

the partition-maintenance worker on production logs an error each time it runs (22 times since last night's deploy), and the same appears on dev

---

---

Here comes a big feature

Goal: enable offline mapping

Users should be able to go offline and still work on/with their maps.

Main feature: use background layers.

Already working: Own layers and vector layers of type upload.

Secondary feature: use WMS and WFS layers.

I imagine the feature to work like this:

- user configures the map to render all the layers he wants to be able to work with offline
- user zooms the map to the maximal extent he wants to work in
- user chooses a menu to download all needed resources
- user goes outside and works in the pre-downloaded area. when offline, the map layers load from the pre-downloaded resources. hardest part: lie-fi (instable/slow internet connection). We need a way to ensure that the maps work well under such circumstances. Not sure what is best. Try to detect it and propose to the user to switch to the pre-downloaded maps?
- user can open a menu where he sees a list of the pre-downloaded extents and the downloaded layers. He can choose to refresh (if online) or remove them (to free up space) one by one

Is this a good way for users to be able to work offline? Or do you see an alternative way that might work better/easier for users?

Please create a proposal.

Part of the work: create docs where users can see how this works. And docs that document offline mapping for agents.

---

map providers: lets seed a bunch. also more background maps (swisstopo lk color/grey and arial)

---

---

apflora, field checks and volunteer checks: lets name the consistently to ensure the distinction is clear if a similar view exists on places level 1: always prepend the place level's name. example: field checks > Sub-Populations: field checks

---

publication default names: lets remove the account part - it is not needed as we are using the uuid internally

---

error_reports

---

The e2e suite has stale specs (charts, two layer-activation, three url-layers, one form-design-columns, one choose-geometry); I left them as they are

---

---

10 e2e failures

---

Enable changing email.

"The e-mail field works exactly as before: it writes the login address with no check of the new address. The auth server has no working verified change (better-auth's /change-email needs a verification-mail setup this server doesn't have). I moved it unchanged and documented the gap."

---

---

finish table_views:

- View form: Label rows: use the label tool as for observations?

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
