# Edit geometries with your own GIS

_Last updated: 21 December 2026_

---

The **PS GIS companion** keeps a copy of your promote-species.app data on your computer as a PostGIS database, kept synchronized. QGIS or another GIS connects to this database. So you edit the geometries of your places, checks and actions directly in the GIS, with your roles and permissions. The companion sends every change to promote-species.app.

The program exists for Windows, macOS and Linux. It needs neither a container nor a database server.

## Download

| System                                | File                                                                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Windows (x64)                         | [ps-gis-companion-win-x64.exe](https://github.com/barbalex/ps/releases/latest/download/ps-gis-companion-win-x64.exe)           |
| macOS on Apple Silicon, from macOS 13 | [ps-gis-companion-mac-arm64.dmg](https://github.com/barbalex/ps/releases/latest/download/ps-gis-companion-mac-arm64.dmg)       |
| Debian and Ubuntu (x64)               | [ps-gis-companion-linux-amd64.deb](https://github.com/barbalex/ps/releases/latest/download/ps-gis-companion-linux-amd64.deb)   |
| Fedora and openSUSE (x64)             | [ps-gis-companion-linux-x86_64.rpm](https://github.com/barbalex/ps/releases/latest/download/ps-gis-companion-linux-x86_64.rpm) |

The links always lead to the current version. There is no installer for Macs with an Intel processor. Older versions and the checksums of every file (`SHA256SUMS`) are on the [releases page](https://github.com/barbalex/ps/releases).

The [code signing policy](/docs/code-signing-policy) says more about signing.

When a new version is available, the companion notifies you at the bottom of its window and provides a download link.

## Install

- **Windows:** Run the installer. It installs the companion for your user account, without administrator rights. As long as the companion is not signed, Windows warns (SmartScreen): under **More info** you can run it all the same.
- **macOS:** Open the disk image and drag “PS GIS companion” to the Applications folder. Since version 0.1.12 the installer is signed and notarized by Apple, and macOS opens the companion without a warning. Earlier versions are not signed: for them, macOS refuses the first opening, and in the System Settings, under **Privacy & Security**, you can choose **Open Anyway**. macOS may ask for your keychain's password when the companion keeps your sign-in there.
- **Linux:** Install the deb (Debian, Ubuntu) or the rpm (Fedora, openSUSE). Both ask for the administrator password once, because their install script sets up Chromium's sandbox. Then you start “PS GIS companion” from the applications menu.

## Sign in

1. Start the companion. Choose **Sign in** in its window.
2. The browser opens promote-species.app: sign in there and allow the companion.
3. The companion downloads your data. Its window says how far it is — **Syncing — 3 of 7 stages** — and, once the copy is current: **Up to date**.

How long the first download takes depends on how much data you have. From then on the companion keeps the copy up to date.

The sign-in stays on this computer where the system has a secure place for it. In the settings of promote-species.app you see the companions of your account and can end their sign-in.

**Start with the computer:** Under the buttons of the window you can turn on that the companion starts at every login and synchronizes in the background. Its window stays closed then; you open it from the companion's icon.

The companion downloads every project your user roles allow you to access. Which of a project's subprojects your GIS offers is yours to choose: in the window, under **Local data**, **Choose subprojects…** below a project — in apflora, the species you work with. The other subprojects' layers leave the GIS; their data stays.

## Connect QGIS

Prefer a table to a map? See [Analyse your data in your tool of choice](/docs/spreadsheet-analysis) for a chart you can refresh after each field season.

1. The companion's window shows the database's values under **Connections**: host, port, database, user and password. **Copy connection string** gives them as one string, for programs that expect them so.
2. In QGIS: **Layer ▸ Add Layer ▸ Add PostGIS Layers…**, then **New**. Give a name, enter host, port and database, and under **Authentication**, on the tab **Basic**, user name and password — with **Store** ticked beside both, or QGIS asks for them at every start. **Test Connection**, then **OK**.
3. **Connect**, open the schema `gis`, tick the layers, **Add**.

The companion's window shows the same steps under **In QGIS**, with every field of QGIS's connection window, and names every layer of the database with its key.

For each project, subproject and place level, the `gis` schema offers up to three layers each for places, actions and checks: one for points, one for lines and one for polygons. Only geometry types present in the data appear. Project areas are listed separately. QGIS selects a layer's key automatically; where it asks for a primary key, it is the one the companion's window names beside the layer.

Tested is QGIS 3.40. ArcGIS Pro could not be tested because no licenses were available. A [guide to testing ArcGIS Pro](https://github.com/barbalex/ps/blob/main/companion/testing/arcgis-pro_en.md) leads through in ten steps.

## Exchange geometries as files

You can also work in your own GIS without connecting it to the companion. In promote-species.app, open the project, subproject or place you want to exchange and choose **Import or export child table geometries** in its header. Select an enabled table or named view and export a **GeoPackage**. The export contains the matching rows that already have geometries, along with their UUIDs and attributes.

Open the GeoPackage in your GIS, edit the geometries, and export the edited layer again as a GeoPackage. Then choose **Import geometries** for the same table or view in promote-species.app and upload that file. Keep the original UUID field: it matches each feature to its object. The import checks that every UUID belongs to the selected scope and updates geometries only; other attributes are not written. You need an internet connection and write access to the matching objects.

The chosen scope and any saved filter on a named view apply to both export and import. Temporary list and map filters do not. For details on the supported formats and append or replace behavior, see [Maps and data exchange](/docs/configuration).

## What you can edit — and what not

- **Geometries only.** In the GIS you edit the geometry of places, actions and checks. Everything else you change in promote-species.app: creating and deleting rows, editing other fields. A write to another field is refused by the database, which says where it belongs.
- **What your user roles allow.** What you may see and edit in promote-species.app holds in the database just the same. A change the server refuses is listed in the window under **Edits**, with the server's words — for example when your role does not allow the edit. There you can discard it.
- **The last change wins.** If the same geometry is edited in the companion and in the app, the edit that reaches the server last is kept.
- **A copy stays until you remove it.** The companion automatically removes data deleted in promote-species.app or no longer accessible to you because your user roles have been restricted. A computer that is switched off keeps its state until the next synchronization. You remove the copy on this computer in the window under **Local data**; changes that still wait you can keep in a file first.

## When it does not work

- **Update needed** stands in red in the window: the companion and the server are not on the same stand. Download the current version and install it over the old one. Any data changes that have not yet synced are preserved.
- **QGIS does not connect:** Is the companion running — **Up to date**, **Catching up** or **Paused**? When it is stopped, the database cannot be reached. Make sure the port and password match the values shown in the companion window.
- **The companion does not start because another one uses the same data directory:** the window says so, and starts again by itself once it is free.
- **Diagnostics for support:** At the bottom of the window, **Copy diagnostics for support** copies a report to the clipboard: versions, the state of the sync and the end of the log. It holds no token, no geometry and no row of your data.
- Otherwise: [Feedback and Issues](/docs/issues).

## What is tested

Tested is the companion with QGIS 3.40 on Linux. By hand it was checked on Linux and macOS; on Windows the sign-in was checked. Not checked with a GIS are Windows and ArcGIS Pro.
