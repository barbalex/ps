# Validation

_Last updated: 12 December 2026_

Validation can ensure data quality meets expectations. It is a marker, not a gate: even a **Returned** record remains visible and can be edited and synced offline as usual.

## Configure validation

1. To delegate reviews, open **Users** in the project, open the member and turn on **Validator**. Only a project designer or owner can appoint validators. A validator may review records they can already read, including their own. If a reader becomes a validator, they can only validate, not edit contents.
2. Open **Configure validation** in the project header. Designers, owners and appointed validators can do this without entering design mode. Appointing the first validator offers this dialog if nothing is configured; closing it leaves validation off. Removing the last validator does not erase the settings or pending work.
3. Choose places, checks or actions at each place level, or select individual table views already enabled at that level. For example, select **Surveys** under level 2 to review only checks matching that view, not every check. A record matching two selected views is reviewed once. Like the tree, the list follows the project's configuration: each level carries its configured name, and only the tables and views enabled there appear. If validation is still on for a table that has since been switched off, it stays visible with a note so you can switch it off. **Validate observations in this project** is a separate, project-wide switch.

Switching validation on does not send existing records for review. New matching records start **To validate**; an edit that brings a record into a selected view can also mark it. Switching validation off hides the marker and filter without erasing past decisions.

## Review a record

Open the record. A validator, or a designer or owner responsible for it, can:

- mark it **Validated** when it is ready;
- **Return** it with a comment explaining what needs to change.

The decision shows who made it and when. If someone who can edit but not validate the record corrects it, a returned or validated record goes back to **To validate**. Quantities, taxa and attached files count as part of their parent record.

A writer can also resubmit a returned record without changing its contents. Currently, this keeps the validator's comment but does not let the writer add a reply.

## Find records awaiting validation

The navigation tree and the lists show what is still open with icons:

- **Grey clock:** to validate
- **Orange arrow pointing back:** returned

On a subproject, a place and a folder of checks, actions or table views, a number next to the icon counts the records inside. Hover over an icon to see its text. Navigation does not mark validated records; in the form, the state **Validated** has a **green check mark**.

Filter by **To validate**, **Validated** or **Returned**. In a check or action list, **Validate all shown** confirms how many pending or returned records you are about to validate; filtered-out records are left alone.

**Observations:** anyone with write access to the importing subproject may review its observations, even before they are assigned to a place. A decision does not assign an observation or mark it “not to assign”. To work only with observations the team trusts, choose **Validated** in the observation list. Other states are not automatically excluded from maps, exports or reports.

## Quality controls vs Validation

Quality controls are queries designed to find inconsistencies in data. Validation is a manual quality control step performed on newly edited data. Neither one blocks data entry.
