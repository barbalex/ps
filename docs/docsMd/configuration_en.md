# Configuration

_Last updated: 3 December 2026_

---

## Why?

- [apflora.ch](https://apflora.ch) has been [developed since 2005](https://apflora.ch/Dokumentation/geschichte) and demonstrates the value of such a tool. Some nature conservation professionals involved wanted to be able to use it in other projects too
- There is no 'one size fits all' for nature conservation projects: most projects could/should not use apflora.ch unchanged
- Very few public institutions or ecological consultancies can or want to afford the development of a tailor-made product such as https://apflora.ch, https://vermehrung.ch or https://arteigenschaften.ch

Different organisations can therefore use the same application with different project configurations. The common foundations — data storage, access control, synchronisation and ongoing development — do not need to be built and maintained separately for every project.

## Who configures a project?

You need the **Designer** or **Owner** [role](/docs/user-roles) on the project. Enable design mode using the pencil button on the project. Changes to fields, views and form designs apply to the project and its collaborators, not just to your own display.

## What?

The following options are available today.

### Structure and working style

- Free naming of subprojects (e.g. as 'species' or 'habitats')
- Choice of which features are used and how they are displayed
- Choice of the number of levels for places (1 or 2)
- Free naming of place levels
- In each place level, row labels can combine built-in and custom fields with separator text. Check and action views can each define their own row labels; existing rules appear in the editor. Clearing a place recipe uses the ID; clearing a view recipe uses the year.
- Changing the place label recipe recalculates existing labels and synchronizes changed places to devices. This can cause substantial work and data traffic in a large project. Plan the design early and coordinate later changes with collaborators.
- Choice of which features are used in which place levels (actions, checks, reports etc.)
- Under **Order** in the project configuration, choose how checks, actions, reports, goals and observations are sorted in the navigation tree and in the lists. By default the newest entry is on top. Pick fields with a direction, for example the date descending. Observations are ordered by their label, which starts with the date, or by one of their fields. The same order applies when moving on in a form. A view of checks or actions can have an order of its own; without one it follows the project. Projects imported from apflora keep the order of apflora.ch.
- Named table views for checks and actions: select records with a filter and/or select custom fields with a field group. For example, show volunteer checks separately from professional checks. Field groups can also provide separate forms on a subproject or place, such as a habitat description.
- Work primarily through the navigation tree, through the map, or using both. This is a choice of working style, not a separate project type.

A view presents existing records; it does not create a separate copy of the data. Views and hidden fields are not access controls. Use [roles](/docs/user-roles) to determine who can read or change data.

### Fields and forms

- Ability to add custom fields to many tables
  - Add plain-text **Instructions for this field** to guide data entry. Under **Show as a follow-up to**, choose another field on the same form, then choose **answered**, **unanswered**, or **matches a specific value**. For a coded list enter the code; for a multiselect any selected matching code qualifies. **No** and zero are answers. Clearing the source selector makes the field unconditional again. Hiding a follow-up never deletes its answer. Filters and the designer still show all fields.
  - For a boolean, choose **boolean-buttons** when **No** must be distinct from **Not assessed**. New records start as not assessed. In filters, **Not assessed** finds unanswered records; **All** removes the restriction. Use a coded list if more states are needed.
  - For integer or decimal entry fields, designers can set a unit, minimum, maximum and step. All are optional. Bounds are inclusive; steps start at the minimum, or at zero if no minimum is set. For example, a minimum of 0.5 and a step of 1 allow 0.5, 1.5, 2.5 and so on. The unit is displayed, not stored with the number. Changing settings does not rewrite existing records.
  - For a single choice from a long list, use **options-many**. Type part of a label or code, then select a match. Searching does not change the saved value.
  - For several choices from a controlled list, choose **multiselect-few** (checkboxes) or **multiselect-many** (search). Pick a list matching the field type: text, integer or decimal (numeric list). Both widgets store the same array of codes. Filters match any selected value by default; enable **Match all selected values** to require every choice. Geometry exports include codes and a parallel `_label` column in selection order.
  - In a Markdown field, select text and use the formatting bar for headings, bold, italics, lists or links. On narrow screens, open **More formats**. Ctrl (Mac: ⌘) + B, I or K applies bold, italics or a link.
  - Choose **text → rich-text** to see formatting as you type. The toolbar offers headings, bold, italics, lists, links, undo and redo. Pasting retains supported formatting. Notes save as Markdown even offline and print with their formatting.
  - Choose **text → markdown** to edit the Markdown source directly, including tables. **Preview** shows the formatted result.
- Use automatically generated forms or create your own layout. In design mode, choose **Design form** on a supported project form. Arrange the available standard and custom fields in grids, with headings, images, spacing and page breaks. A design applies to a table or a particular table view within the project and can be printed. **Custom form** switches between the designed and automatically generated form for everyone; switching it off does not delete the recorded data.

### Lists, taxonomies and outputs

- Free definition and import of taxonomies
- Free definition and import of lists
- Choice of default units from self-defined lists
- Selection of ready-made charts, ability to build custom ones
- Ability to build custom reports at project and sub-project level, incorporating charts
- Selection of ready-made [quality controls](/docs/quality-controls) and [exports](/docs/exports), ability to build custom ones. Writing your own queries requires SQL knowledge. Quality controls flag suspicious records; optional [validation](/docs/validation) records a review decision. Neither blocks data entry.
- In the project header, **Configure validation** lets designers, owners and appointed validators choose whole tables or selected views per place level, plus observations for the project. Nothing is enabled by default.
- Available in 4 languages: German, French, Italian, English

### Maps and data exchange

In the map’s **Layers → Map template** menu, designers in design mode can save the current map as the project’s starting view. It keeps the background, visible layers and their order, subproject and project-area filters, and geographic extent. Layer styles stay linked to the project. New members start with the template in effect when they were added; saving another version does not reset existing members. Any member can choose **Apply project template** while online and confirm to replace their own map view with the latest version. Access rights do not change.

- Ability to import observations from any source
- Inclusion of various sources for map layers (WMS, WFS, imports...)
  - For split geometries, select the files together, check the source layers to include, and choose the UUID field separately for each layer (not needed for a single target object). Append or replace runs once per matched object across all selected layers. If any layer fails, nothing is changed.
  - Open a project, subproject or place and choose **Import or export child table geometries** in its list or form header. Choose a place level and an enabled table or named view. A project includes all its subprojects; a subproject includes all its places. A level‑1 place includes its own actions and checks, its child places and their actions and checks. A level‑2 place includes only its actions and checks. Both operations use all accessible matching rows, regardless of temporary list or map filters. Named views apply their saved filter. Observations are excluded.
  - **Export geometries** downloads the matching objects with non-empty geometries in WGS84. Choose GeoPackage, GeoJSON, CSV (WKT) or KML. Each feature retains its UUID and attributes. Dropdowns retain their codes with readable `_label` columns where available; custom fields use `data_<key>`. Conflicting names gain a numeric suffix. To import edited geometries, match the original UUID column; other attributes are not rewritten.
  - To share a GIS file, choose **Upload** on a project vector layer. Select a GeoPackage, zipped Shapefile (include its sidecars), GeoJSON, KML/KMZ, GPX, CSV or zipped File Geodatabase. Choose the source layer and, for CSV, the X and Y columns. Check the source EPSG code when prompted; coordinates are converted to WGS84.
  - To update one project, place, action or check without an ID, choose **Import geometries** in the object's own geometry menu. For a bulk import, each UUID must match an object in the chosen scope, even if it has no geometry yet. The same formats and CRS options apply. Geometries are appended by default. Replace affects only matched objects. Imports require an online connection and write access; project areas require polygons and designer or owner access. An invalid match cancels the entire import.
  - Importing requires a connection and project write access. **Append** keeps the existing features; **Replace** removes them only if the import succeeds. After sync, activate, style and inspect the layer on the map, including offline. Limits: 64 MiB per file, 256 MiB uncompressed per archive.
- Free choice of coordinate reference system, ability to define your own
  - Use the globe beside “Show map center” to switch between WGS84 and the project's configured systems. In design mode, this changes the project default; otherwise, the choice is saved only for your account on this device.

## When configuration is not enough

Configuration has limits. Requirements such as the following may need development rather than another setting:

- A specialised input tool, a multi-step field survey or a form that the existing layout components cannot express
- A client-specific scoring method or calculations involving several records
- A mandatory submission and approval workflow with notifications or steps that block further work
- Automated exchange with another organisation's system

The proposed approach is to check the existing configuration first, then add reusable functionality to the common application where it would help other projects too. Genuinely project-specific behaviour could be implemented as a small code extension, keeping the common data model, permissions and synchronisation.

**Project-specific code extensions are currently a proposal, not a feature that designers can enable or upload.** Their scope, cost and maintenance would need to be agreed. Changing one form does not by itself require a copy of the whole application or a new server.

Separate operation is a different question: requirements for data residency, a client's own infrastructure or independent update dates may justify it. Those requirements should be discussed before onboarding, independently of form design.

## How?

You need to think at the very beginning about how to best organise your project and how to use arten-fördern.app for it.

Start with a few representative records:

1. Define the hierarchy, place levels and required child tables.
2. Agree on fields, lists, views, labels and form layouts.
3. Try data entry with future collaborators, including on a phone and [offline](/docs/offline), and check their roles.
4. Check whether charts, reports, quality controls and exports produce the results you need before importing large amounts of data.
5. Coordinate later redesigns: test the changes on a small example first and [export the existing project](/docs/exports) before major changes. Changes can affect existing data, outputs and every collaborator's next synchronisation.

For this, you have three options:

### 1 "I'll just get started and deal with configuration when it becomes necessary"

I’m glad if you take out a subscription for that. But it is likely that things could have gone much better for you all. Retroactive configuration changes can be very time-consuming and affect everyone involved.

If a project is successful, it develops over the years. Later adjustments and extensions are therefore rarely avoidable even with good preparation. But they can be minimised.

### 2 “I’ll take time at the start and configure it myself”

Good idea. Please let me know what I should document better, and what is missing or should work differently for your project.

### 3 “I’ll take time at the start and get support”

I do develop software today, but I also [know a thing or two about nature conservation](https://gabriel-software.ch/kontakt). If I think along with you, you can probably reduce your effort — and the likelihood or extent of later changes.

Your project and its optimal configuration in arten-fördern.app interests me. I would therefore be happy to help with planning from the start for free or at modest rates, and write off the effort as continuing education, networking and marketing.
