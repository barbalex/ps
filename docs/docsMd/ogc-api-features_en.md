# Publishing layers for a GIS

_Last updated: 13 December 2026_

---

As a project designer or owner, you can make a map layer available to a GIS such as QGIS or ArcGIS Pro. The GIS reads the layer over the internet as an **OGC API – Features** service.

You can publish your own layers of places, actions, checks and the project area, as well as uploaded layers. Observations cannot be published: they are imported data.

## Publish a layer

1. Open the layer's form. Below the displays you find **Publications**.
2. Click **+**. The new publication opens.
3. Give it a name. The name is pre-filled with the project and the layer, so that your collections can be recognised in the GIS.
4. Under **Access**, create a credential. You get a username and a password. **The password is shown this once only**: copy it now.
5. Add the service address in your GIS as an OGC API – Features connection, with the username and the password.

One layer can be published several times. Each publication is its own collection.

## What a publication contains

- **Rows:** which rows the collection serves. With **Apply current filter** you take over the filter you currently have on that table's list. The filter holds for the whole project, for every subproject. Without a filter, all rows are served. In a project that validates records, **Validated records only** leaves out rows still to validate or returned, each row by its own state (see [Validation](/docs/validation)).
- **Properties:** what the collection gives with every feature. Everything is selected at first. A property that the layer gains later is published only once you select it here.

## Good to know

- Whoever has the credential sees the published data without an account in promote-species. Each credential opens every published collection of the project. Under **Access** you can revoke a credential at any time.
- Changes to your data reach the GIS with the next load.
- Deleting a layer deletes its publications with it. You are asked first.
- Publishing works offline too: the collection is served once the change has synced.
- Would you rather read the data straight from a database on your computer, and edit the geometries there? See [Edit geometries with your own GIS](/docs/desktop-gis).
