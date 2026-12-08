# ArcGIS Pro against the GIS companion — a test in ten steps

**For whoever tries it.** You need to know ArcGIS Pro; you need to know
nothing of this project. It takes about half an hour. Write down what you
see at every step — a screenshot and the exact wording of any message — and
send it all to us at the end.

> **Status of this page.** Written on 5 December 2026, before the companion
> had an installer for Windows. The two things listed under "What you get
> from us", and where the log lies, are filled in when it has.

## What you are testing

promote-species.app is a web application for nature conservation: projects
with places, actions and checks. The **GIS companion** is a small program for
your computer. It keeps a copy of your data from the app in a database on
your computer, up to date by itself. A GIS program can connect to this
database. You see your places, actions, checks and project areas as layers,
and you can move or redraw their geometry. Every change goes back to the app.

This works with QGIS. **Whether it works with ArcGIS Pro is what this test
finds out.**

## What you need

- Windows. ArcGIS Pro runs on Windows only.
- ArcGIS Pro. Note its version: _Project → About_.
- The companion's installer for Windows. **You get it from us.**
- A test account for promote-species.app, with a few projects and places.
  **You get it from us.**
- About 30 minutes.

## What we know already — and what we do not

- The companion's database calls itself **PostgreSQL 19.0 with PostGIS 3.7**.
- Esri supports, with ArcGIS Pro 3.6 (December 2026): **PostgreSQL 18.4,
  17.10, 16.14 and 15.18**, each with PostGIS 3.6.4. Our version is newer
  than all of them.
- So ArcGIS Pro may refuse the connection, may warn, or may work all the
  same. **That is the first thing we want to know.**
- We do not know either whether ArcGIS Pro lists our layers, whether it
  accepts their key, and whether an edit reaches the app. Steps 4 to 9 find
  that out.

## The ten steps

### 1. Start the companion

Install it and start it. Click **Sign in**. The browser opens: sign in with
the test account and allow it. Back in the companion's window, wait until the
badge at the top says **Up to date**.

_Write down:_ how long the first download took, and everything else the
window said.

### 2. Note the connection

In the card **Connections** note the **Port** (for example `55432`). The rest
is always the same: host `127.0.0.1`, database `postgres`, user `postgres`,
password `postgres`.

### 3. Connect from ArcGIS Pro

Open ArcGIS Pro with a new, empty project. In the **Catalog** pane
right-click **Databases** → **New Database Connection**:

| Field                       | What to enter                                           |
| --------------------------- | ------------------------------------------------------- |
| Database Platform           | PostgreSQL                                              |
| Instance                    | `127.0.0.1,55432` — the port from step 2, after a comma |
| Authentication Type         | Database authentication                                 |
| User name                   | `postgres`                                              |
| Password                    | `postgres`                                              |
| Save user name and password | ticked                                                  |
| Database                    | `postgres`                                              |
| Connection File Name        | any name                                                |

Click **Validate**, then **OK**.

_Write down:_ whether Validate succeeded. Every message word for word, with
a screenshot.

### 4. Look for the layers

In the Catalog pane expand the new connection. Is there a schema named
`gis`? It holds one layer per project, subproject and place level, named as
the app names them — the project, then the subproject, then the level, then
the shape —, and the project areas: for example
`apflora_migrated_pulsatilla_vulgaris_sub_populations_points` or `projects`.
In apflora a subproject is a species, with layers of its own; a database
with many species has more than a thousand layers, and a GIS takes some
seconds to list them. The companion's window lists the layers of your
database, each with its key, under **In QGIS**.

_Write down:_ whether the layers the window lists are the ones you see. If
not: what you see instead. A screenshot of the expanded connection.

### 5. Put one layer on the map

Drag a layer of places onto the map: one whose name ends in `_points`.

_Write down:_ Did a dialog open? Which one, and what did it ask? If a unique
identifier or an ObjectID is asked for: choose the key the window names beside
the layer — `place_id` for places. Was the layer drawn, with its points? A
screenshot.

### 6. The other kinds of layers

The same with `projects` (key `project_id`), and with a layer whose name has
`_actions_` in it (key `action_id`) or `_checks_` (key `check_id`), where your
database has one.

_Write down:_ for each: added or not, and with which dialog.

### 7. Change one geometry

Select one place, start editing (_Edit → Modify_), move it a little way,
save your edits.

_Write down:_ could you edit at all? If not, the exact message.

### 8. Look at the companion

A few seconds after saving, look at the card **Edits** in the companion's
window.

_Write down:_ what the three lines say. A screenshot.

### 9. Look at the app

Open promote-species.app in the browser with the test account. Find the
place you moved.

_Write down:_ did it move there too? A screenshot.

### 10. The way back

In the app, move the place back to where it was. In ArcGIS Pro take the
layer off the map and put it back on.

_Write down:_ does ArcGIS Pro show the place where the app has it now?

## What you send us

1. The version of ArcGIS Pro, and of Windows.
2. For each of the ten steps: did it work, what did you see — screenshots,
   and messages word for word.
3. The companion's log file. **We tell you where it lies together with the
   installer.**
4. Everything else that surprised you.

With this we know whether ArcGIS Pro can be claimed for the companion — and
what has to change if it cannot.
