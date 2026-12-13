# Validation

_Last updated: 13 December 2026_

Validation can ensure data quality meets expectations. It is a marker, not a gate: even a **Returned** record remains visible and can be edited and synced offline as usual.

## Configure validation

1. To delegate reviews, open **Users** in the project, open the member and turn on **Validator**. Only a project designer or owner can appoint validators. A validator may review records they can already read, including their own. If a reader becomes a validator, they can only validate, not edit contents.
2. Open **Configure validation** in the project header. Designers, owners and appointed validators can do this without entering design mode. Appointing the first validator offers this dialog if nothing is configured; closing it leaves validation off. Removing the last validator does not erase the settings or pending work.
3. Choose places, checks, actions, check reports or action reports at each place level, or select individual table views already enabled at that level. Reports are reviewed as a whole: they have no table views. For example, select **Surveys** under level 2 to review only checks matching that view, not every check. A record matching two selected views is reviewed once. Like the tree, the list follows the project's configuration: each level carries its configured name, and only the tables and views enabled there appear. If validation is still on for a table that has since been switched off, it stays visible with a note so you can switch it off. **Validate observations in this project** is a separate, project-wide switch.

Switching validation on does not send existing records for review. New matching records start **To validate**; an edit that brings a record into a selected view can also mark it. Switching validation off hides the marker and filter without erasing past decisions.

### Goals and subproject reports

**Goals**, **Goal Reports** and **Subproject Reports** have separate project-wide switches, off by default, with the same enrollment options for existing records. The ordinary subproject permissions determine who may review them. A goal and each of its reports are reviewed independently: changing a report does not reopen the goal. Validation reviews the stored record, not a frozen copy of a generated report or its underlying source data.

Their forms, list icons and **Validate all shown** work like those of checks and actions. When reports are shown inside a subproject or goal form, open **Reports to validate** (in a subproject) or **Goal Reports to validate** (in a goal) directly below the reports section. When reports are shown in the navigation tree instead, their validation list follows them there. These lists include returned records, follow their source list's order and support next/back navigation. All three types also appear in the subproject's **Validation queue**.

### Include existing records

In **Configure validation**, each enabled table/level and the observations switch show how many existing records have no validation state and you may validate. Choose **Submit for validation** to review them later, or **Mark as validated** if you trust the existing data. Confirm the count and scope before anything changes. Only matching records currently on this device are included, once even if several selected views overlap. Existing pending, validated and returned records are left untouched.

Each changed record creates a history entry. This also works offline: decisions and permissions are checked again on synchronization. If a record has acquired a state meanwhile, even through your own decision on another device, enrollment cannot replace it; the app restores the server's state and notifies you. A revoked permission or disabled scope can also prevent synchronization.

## Review a record

While a record needs review, the **Validation** section at the top of the form shows its current state. After validation, look for the green checkmark and **Validated** below the record’s fields, before any subforms. Select that heading to read the discussion or revisit the decision.

Open the record. A validator, or a designer or owner responsible for it, can:

- mark it **Validated** when it is ready;
- **Return** it with a comment explaining what needs to change.

The decision shows who made it and when. If someone who can edit but not validate the record corrects it, a returned or validated record goes back to **To validate**. Quantities, taxa and attached files count as part of their parent record, as do the quantities of a check or action report.

If someone else changed the record – or its quantities, taxa or files – after you looked at it, the server does not accept your decision. This happens mostly when working offline. The app then shows the server's state again and asks you to review the record anew. Another validator deciding in the meantime counts as a change too.

### Reply and resubmit

The **Validation discussion** keeps return comments and replies, with their authors and dates. Writers and validators can **Reply** without changing the record's state. Ordinary readers can read the discussion but cannot reply.

On a returned record, write your explanation and choose **Reply and resubmit** to request another review without changing the contents. The server saves the reply and changes the state to **To validate** together, or neither. For example: “The count includes seedlings; the photograph confirms it.”

Offline replies appear as **Waiting to sync** and survive a reload. The state changes only after the server accepts the resubmission. If the record, decision or discussion changed meanwhile, the app keeps your unsent reply with an explanation: read the latest version, then edit and send your reply again. New replies also invalidate an older offline validation decision.

Messages cannot be edited or deleted once sent. They remain after validation and follow the record's read permissions; deleting the record deletes its discussion. Existing comments are retained, including those available in its history.

## Find records awaiting validation

The navigation tree and the lists show what is still open with icons:

- **Grey clock:** to validate
- **Orange arrow pointing back:** returned

On a subproject, a place and a folder of checks, actions, reports or table views, a number next to the icon counts the records inside. Hover over an icon to see its text. Navigation does not mark validated records; in the form, the state **Validated** has a **green check mark**.

Filter by **To validate**, **Validated** or **Returned**. In a list of checks, actions or reports, **Validate all shown** confirms how many pending or returned records you are about to validate; filtered-out records are left alone.

### A view of what is left to validate

In the navigation tree, each list with validation enabled is followed by its validation node, including places and individual table views: for example **Populations to validate**, **Checks to validate** or **Surveys to validate**. The same configured name appears in the breadcrumbs and list header. The list includes both **To validate** and **Returned** records, with their return comments. Place lists appear under their subproject or parent place; check, action and report lists under their place. No separate show/hide switch or duplicate table view is needed. Renaming a scope or changing its filter updates the node and list; disabling it removes the node. **Validate all shown** and next/back navigation work within that scope.

In the form of a table view, checks and actions can also be filtered by **Validation state**. Such a view is not offered as a validation scope: a new record has no state yet when its scope is decided.

### Review across places

Open **Validation queue** in the subproject header, or in its navigation tree while reviews are open. It brings together places, checks, actions, their reports and observations across the subproject's place levels. Only records in enabled validation scopes appear; overlapping table views do not duplicate a record.

Filter by **To validate**, **Returned**, or both, choose a table, and search by label or place. Each entry shows its place path and any return comment. **Validate all shown** acts only on the filtered records you may validate; its confirmation gives the count. It also works offline, with the server checking permissions when the decisions sync.

Open a record to review it in its usual form. **Next record to validate** follows the same filtered queue, including after you validate the current record. It does not validate or skip over a record automatically. **Back to validation queue** returns with your filters intact. Once no other matching records remain, the next button is disabled. Writers can use the **Returned** filter to find corrections across places.

**Observations:** the importing subproject has an **Observations to validate** node when observation validation is enabled. Anyone with write access to that subproject may review its observations, even before they are assigned to a place. A decision does not assign an observation or mark it “not to assign”. To work only with observations the team trusts, choose **Validated** in the observation list. Other states are not automatically excluded from maps, exports or reports.

## Use validated records only

Exports, charts, reports and GIS publications show every record by default, whatever its state. In a project that validates anything, each of them can leave out records that are still **To validate** or were **Returned**. Records outside validation count as validated.

- **Exports:** tick **Validated records only** before running an export. It applies to that run only.
- **Charts:** turn on **Validated records only?** in the chart's form. The chart keeps the setting.
- **Reports:** in a report design, with no block selected, the properties panel shows **Design settings**. Turn on **Validated records only** there. It applies to the report's tables, lists and charts. A project report also applies it to the subproject reports it contains. A chart or subproject report design with its own setting turned on keeps applying it.
- **GIS publications:** in a publication of places, checks or actions, turn on **Validated records only** under **Rows**.

Each record counts by its own state: a validated check of a place still to validate counts. A place that only decides which other records to include, such as a population whose actions are listed, still does so. It is left out only where places themselves are counted. Quantities, taxa and files follow their check or action.

Exports work differently: an export reads every table already filtered. If its SQL joins checks to their place, a place still to validate also leaves out its checks.

The options appear only in projects that validate something. An option already turned on stays visible.

## Quality controls vs Validation

Quality controls are queries designed to find inconsistencies in data. Validation is a manual quality control step performed on newly edited data. Neither one blocks data entry.
