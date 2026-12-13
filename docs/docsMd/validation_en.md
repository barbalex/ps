# Validation

_Last updated: 13 December 2026_

Validation can ensure data quality meets expectations. It is a marker, not a gate: even a **Returned** record remains visible and can be edited and synced offline as usual.

## Configure validation

1. To delegate reviews, open **Users** in the project, open the member and turn on **Validator**. Only a project designer or owner can appoint validators. A validator may review records they can already read, including their own. If a reader becomes a validator, they can only validate, not edit contents.
2. Open **Configure validation** in the project header. Designers, owners and appointed validators can do this without entering design mode. Appointing the first validator offers this dialog if nothing is configured; closing it leaves validation off. Removing the last validator does not erase the settings or pending work.
3. Choose places, checks or actions at each place level, or select individual table views already enabled at that level. For example, select **Surveys** under level 2 to review only checks matching that view, not every check. A record matching two selected views is reviewed once. Like the tree, the list follows the project's configuration: each level carries its configured name, and only the tables and views enabled there appear. If validation is still on for a table that has since been switched off, it stays visible with a note so you can switch it off. **Validate observations in this project** is a separate, project-wide switch.

Switching validation on does not send existing records for review. New matching records start **To validate**; an edit that brings a record into a selected view can also mark it. Switching validation off hides the marker and filter without erasing past decisions.

### Include existing records

In **Configure validation**, each enabled table/level and the observations switch show how many existing records have no validation state and you may validate. Choose **Submit for validation** to review them later, or **Mark as validated** if you trust the existing data. Confirm the count and scope before anything changes. Only matching records currently on this device are included, once even if several selected views overlap. Existing pending, validated and returned records are left untouched.

Each changed record creates a history entry. This also works offline: decisions and permissions are checked again on synchronization. If a record has acquired a state meanwhile, even through your own decision on another device, enrollment cannot replace it; the app restores the server's state and notifies you. A revoked permission or disabled scope can also prevent synchronization.

## Review a record

Open the record. A validator, or a designer or owner responsible for it, can:

- mark it **Validated** when it is ready;
- **Return** it with a comment explaining what needs to change.

The decision shows who made it and when. If someone who can edit but not validate the record corrects it, a returned or validated record goes back to **To validate**. Quantities, taxa and attached files count as part of their parent record.

If someone else changed the record – or its quantities, taxa or files – after you looked at it, the server does not accept your decision. This happens mostly when working offline. The app then shows the server's state again and asks you to review the record anew. Another validator deciding in the meantime counts as a change too.

A writer can also resubmit a returned record without changing its contents. Currently, this keeps the validator's comment but does not let the writer add a reply.

## Find records awaiting validation

The navigation tree and the lists show what is still open with icons:

- **Grey clock:** to validate
- **Orange arrow pointing back:** returned

On a subproject, a place and a folder of checks, actions or table views, a number next to the icon counts the records inside. Hover over an icon to see its text. Navigation does not mark validated records; in the form, the state **Validated** has a **green check mark**.

Filter by **To validate**, **Validated** or **Returned**. In a check or action list, **Validate all shown** confirms how many pending or returned records you are about to validate; filtered-out records are left alone.

### A view of what is left to validate

Where checks or actions of a level are validated, **Configure validation** offers **Show the view «To validate» in the tree** below them. One switch creates a table view that lists only the records to validate and enables it on that level: under each place, the tree then shows **To validate** with its count beside the checks or actions, and the list offers **Validate all shown**. Returned records are not listed there – they wait for a correction. Switching it off hides the view on that level and leaves the other levels alone. The switch changes the project's configuration, so only those who may write the project see it, not a validator who only reads.

In the form of a table view, checks and actions can also be filtered by **Validation state**. Such a view is not offered as a validation scope: a new record has no state yet when its scope is decided.

### Review across places

Open **Validation queue** in the subproject header, or in its navigation tree while reviews are open. It brings together places, checks, actions and observations across the subproject's place levels. Only records in enabled validation scopes appear; overlapping table views do not duplicate a record.

Filter by **To validate**, **Returned**, or both, choose a table, and search by label or place. Each entry shows its place path and any return comment. **Validate all shown** acts only on the filtered records you may validate; its confirmation gives the count. It also works offline, with the server checking permissions when the decisions sync.

Open a record to review it in its usual form. **Next record to validate** follows the same filtered queue, including after you validate the current record. It does not validate or skip over a record automatically. **Back to validation queue** returns with your filters intact. Once no other matching records remain, the next button is disabled. Writers can use the **Returned** filter to find corrections across places.

**Observations:** anyone with write access to the importing subproject may review its observations, even before they are assigned to a place. A decision does not assign an observation or mark it “not to assign”. To work only with observations the team trusts, choose **Validated** in the observation list. Other states are not automatically excluded from maps, exports or reports.

## Quality controls vs Validation

Quality controls are queries designed to find inconsistencies in data. Validation is a manual quality control step performed on newly edited data. Neither one blocks data entry.
