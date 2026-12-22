# The desktop companion

A local PostGIS database on the user's own computer, synced with the signed-in
user's data, served on loopback for a GIS — with views through which the user
edits geometries in QGIS or another GIS, under their own roles. The proposal
is [local-postgis-sync-proposal.md](../proposals/local-postgis-sync-proposal.md); this
package is its §12 so far: phase A, the headless agent, as a script against
the development stack, and the four parts of phase B — the Electron shell
around it (a tray, a window, and the agent in a process of its own), the
desktop sign-in, made in the browser, the window that says what it is for,
lists the edits one by one, and shows and removes the local data, and the
installers: deb and rpm for Linux, a dmg for macOS on Apple Silicon and an
installer for Windows on x64 — made by the repository's workflow; from
`companion-v0.1.12` on the one for macOS is signed, notarized and stapled,
and the others are unsigned (Installers); the first release is
`companion-v0.1.0`, of 7 December 2026, a pre-release as the five first
were.

## Status

**Phase A, complete, working against the development stack.** QGIS 3.40 reads
and edits through it (see below). The local database is PGlite — decided by
the owner on 2026-12-04, after step 0; a native PostgreSQL is not built
(proposal, §12).

**Phase B, part 1: the Electron shell**, from this checkout against the
development stack (`npm run desktop`, below). A GIS keeps its connection
while the sync is paused and after the window is closed; QGIS's run-through
passes against the agent the shell started. The tray was seen on the owner's
desktop (KDE Plasma). An installer's Electron is meant to start with its
Chromium sandbox on, and the deb's install script makes that possible
(Installers); installed by the owner on Linux, it works (Open, "Installed
by hand").

**Phase B, part 2: the desktop sign-in**, from this checkout against the
development stack. Sign in opens the browser on the auth server's consent
page; allowed, the companion holds a credential of its own — kept for the
computer where the operating system has a secure place, and for the session
only where it has none, which the window says. The app's settings list the
companions and end their sign-in. The shell's check plays the browser's part
with requests (Tests); the sign-in was seen once as a person makes it, with
the real shell and a real Chromium — the run that found what requests could
not. The owner's hand on a Mac found one more: signed out of the app in the
browser, its Google button sent the auth server a callback it refuses —
fixed in the web app, deployed as 0.1.200 the same day (Open). Since, by
the owner's hand with Google on a Mac and on Windows: signed in — and on
the Mac no agent, for its database was asked for in a directory with
"Application Support" written `Application%20Support`; fixed the same day
(The shell), and released as `companion-v0.1.1` the same day (Installers).
The server's side is on production since 5 December 2026 — the table applied
by hand, in one transaction, before the image that reads it was deployed
(dev-documentation.md, chapter 23, "Production"); from a checkout the
companion still reaches the development stack only, an installed one
reaches production (Installers).

**Phase B, part 3: the window.** It says what the companion is for — in three
short paragraphs above the buttons, in the owner's words — and, under the
connection values, the way from QGIS in five steps: the connection window
field by field, and each layer's key, since a view has none and QGIS takes it
by itself. A card across the window, open at first and then as it was left.
The Edits card lists the edits one by one, newest first: what was changed and
where, since when, the server's words for a refused one; a pending or refused
geometry can be copied, a refused edit discarded. A card of the local data —
its size, the projects and their places — names whose data it is where that
is not the signed-in user's, and removes it, asked about, signed in or out
(The shell). ArcGIS Pro has not been tested: the window says so and asks
whoever has it to tell how it fails, with a link to the tester's guide
(Connect a GIS). It speaks German, English, French and Italian, the desktop's
language (The shell). Not by hand yet: the window's QGIS steps in QGIS's own
dialogs, and a removal clicked once by a person (Open).

**Phase B, part 4: the installers** (Installers). `npm run dist` makes a deb
here; the rpm needs `rpmbuild`, which this machine has not. The repository's
workflow makes both, a dmg for macOS on Apple Silicon and an installer for
Windows on x64, and attaches them to a release when a tag
`companion-v<version>` is pushed — run on 7 December 2026, on the three
systems; `companion-v0.1.0` is the first release, a pre-release as the five
first were. None was signed until the thirteenth (Installers). An
installed companion differs from a checkout in three things: it speaks to
the app itself, it keeps its database where the system keeps a user's data,
and it looks for a newer release — the window says so, with the way to the
installer. Here, the deb was built and unpacked, and its app ran the shell's
check against the development stack; the workflow's deb carries the same
files. Read here too, none installed: the rpm inside out, the app on the
dmg, the files in the exe (Installers). Then installed by the owner, on
7 December 2026, on all three systems: the deb on Linux, the dmg on
macOS — Gatekeeper lifted by a command —, the exe on Windows (Open,
"Installed by hand"). It works on Linux and, with `companion-v0.1.3`, on
macOS — by the owner's hand on both ("works fine"), and the tray's image on
the Mac is right by the owner's eye. On Windows the sign-in works since the
deploy, and no agent came up after it in 0.0.1; the reason is fixed since
(above, part 2), and what it does there by the owner's hand is still to see.

**Phase C, the companion's side** (proposal, §12 C), from this checkout
against the development stack, on 8 December 2026 — four of the five parts,
released the same day as the pre-release `companion-v0.1.4` (Installers);
installed by nobody yet. The fifth, the narrowing of the download, is not
built: by the owner's word the download is fast enough, and what a topos
manager needs is fewer of a project's subprojects in the GIS. That is _the
working set_, built the same day, after the release, and shipped — with the
page and the tile — as `companion-v0.1.5`, the first regular release, by the
owner's word (The shell, Installers). (1) _Update needed_: where the server
refuses a shape — 403,
which it answers only to a request that is not what its shape definitions
allow —, the sync ends its attempt for good, every stream unsubscribed and
nothing tried again; the badge says so in red, and the line under it names
the table and ends with the way to the newest release (The shell). Before,
the refused stage was subscribed anew every five minutes. (2) _Diagnostics
for support_: a button in the window copies a report — versions, the
sign-in, the state, the sync with its last apply and its errors by kind, the
cursors, the rows of every table, the edits, the log's end —, and no token,
no geometry and no row is in it. (3) _The waiting edits, kept in a file and
brought back_: every pending and refused edit as a document of its own,
written where the desktop is asked for; read back whole or not at all, and
waiting again as pending — the removal's ask offers the file first. (4)
_Start with the computer_: off by default, a switch in the window of an
installed companion — an autostart entry on Linux, the login item on macOS
and on Windows —, and a start by the system leaves the window closed while
someone is signed in and there is a tray. The page and the tile built for
the fifth part went in with it, and are on the home page since the web
app's 0.1.201 (Installers, Open).

From `companion-v0.1.12` on, the installer for macOS is signed, notarized
by Apple and stapled, so that Gatekeeper takes it as it is (Installers); an
installer from before, it refuses at first. Windows installers stay
unsigned for now, by the owner's decision of 15 December 2026 — and until
the app has launched and the companion is in regular use (the owner, 21
December 2026) — (Installers, Open). The docs page says what Windows and macOS make of an unsigned
installer.

## Requirements

- Node 26 (the repository's `.nvmrc`)
- The development stack running (`cd backend-dev && docker compose up -d`) and
  Caddy's local certificate where the stack is HTTPS
- QGIS, to work with the database from a GIS
- For the shell: a desktop, and — for the tray — a place to show one
- For the shell's sign-in: a browser, and a secure place to keep it in — a
  secret service on Linux (KWallet, GNOME Keyring); without one it is kept
  for the session only (The shell)
- For the rpm: `rpmbuild` (Debian's and Ubuntu's `rpm` package). The deb needs
  nothing beyond the install: the packaging tool brings what it needs
  (Installers)

## Run

```bash
cd companion
npm install                 # its own install: the same PGlite and Electric
                            # versions as the root, the repository's sync patch
PS_PASSWORD=<the preview user's password> npm start -- --fresh
```

`npm start` runs `src/agent/main.ts`, the agent without the shell: it signs
in with a password, so `PS_PASSWORD` is required (of `PS_EMAIL`,
`test@test.ch` by default — CLAUDE.md, "Dev login"). The shell signs in in
the browser and needs neither (The shell). Options:

| Option            | What it does                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `--fresh`         | removes the local database first: a new download. Refused while edits wait, unless `--discard-edits` |
| `--sign-out`      | removes the local database: synced rows, the workspace, and the edits not accepted yet               |
| `--discard-edits` | with one of the two above: drop pending and refused edits too                                        |
| `--inspect-data`  | prints what the data directory holds as one JSON line and exits — the window's own run               |
| `--remove-data`   | the same as `--sign-out`, then prints what is left                                                   |
| `--status`        | prints the status file and exits                                                                     |
| `--data-dir DIR`  | where the database lives — `companion/data` by default (not committed)                               |
| `--port N`        | the port for GIS clients — 55432 by default, remembered; a free one if that is taken                 |
| `--tables a,b,c`  | sync only these shapes, for a quick run                                                              |
| `--no-send`       | do not send edits: to watch them wait while "offline"                                                |
| `--debug`         | the socket server's and PGlite's debug output                                                        |

The addresses default to the development stack; `PS_ELECTRIC_URL`,
`PS_POSTGREST_URL`, `PS_AUTH_URL` and `PS_APP_ORIGIN` change them.

Only one agent serves a data directory (`agent.lock` in it, with the pid). The
database is served on `127.0.0.1` only. Stop the agent with Ctrl-C or SIGTERM.
Started against the development stack, the agent starts itself again at once
— with the certificate of the stack's sync proxy, which Node reads at its
start only (`src/agent/caddy.ts`) —, and the process started first only waits
for it: a script that ends that one leaves the agent running on its port. It
ends the child (`pgrep -P`), or gives `NODE_EXTRA_CA_CERTS` itself, as the
shell does (`src/main/index.ts`). The script's `--sign-out` removes the
local database; the shell's Sign out keeps it, and its window removes it
under its own choice (The shell).

`--inspect-data` and `--remove-data` are the window's: the main process
starts the agent once more, with one of them, where no agent serves the
directory — the agent alone opens the database (`src/agent/localData.ts`,
`src/main/dataRemoval.ts`). One at a time: a run holds the directory until
it ends, so the next starts only then. By hand they print one line, the
report the window gets:

```bash
node src/agent/main.ts --inspect-data
```

## The shell

Phase B of the proposal (§6 and §8): Electron around the agent — the tray,
the window, the sign-in, and the agent in a process of its own. From this
checkout:

```bash
npm run build                   # the shell: the main process, the preload and the window → dist/
npm run shell                   # starts it, as an installer would
npm run desktop                 # the same from the sources, rebuilt and reloaded as they change
PS_DATA_DIR=…                   # another data directory; PS_AUTH_URL, another auth server
PS_LANGUAGE=de                  # the language the companion speaks: en, de, fr or it — the desktop's by default
```

Both take Electron's arguments after a `--`. The agent takes the rest from
the environment as `npm start` does, and runs under the Node that Electron
brings (24.23, which strips TypeScript itself): from its files, as the script
does — nothing of it is bundled, and `npm start` is unchanged.

- **The tray** shows the state in its tooltip and has: Show window, the state,
  Sign in… or Sign out, Pause syncing or Resume syncing, Restart agent, Quit.
  Closing the window is not quitting — the agent goes on serving a GIS. It
  ends with Quit — the tray's, the desktop's own, or the signal a logout
  sends — and that ends the agent first.
- **On a Mac, the tray's image is the menu bar's size.** Linux's and Windows'
  trays scale an image themselves; a Mac's menu bar draws it at its own
  size, in points, and with the tray's 64 pixels the rose stood nearly three
  times the bar's height (the owner, 7 December 2026). There it is 16 points
  — a round item's weight next to the system's own —, with 32 pixels for a
  Retina display; elsewhere the image as it is (`src/main/tray.ts`,
  `trayImage`).
- **In the task manager, on Linux, it is "PS GIS companion", not "electron".**
  A window manager titles a window by the desktop entry its class matches,
  and a checkout's Electron asks for its binary's name. The main process
  names the entry `ps-gis-companion` (`app.setDesktopName`,
  `src/main/index.ts`) — the window's class and Wayland app id since, and
  nothing else changes: not where the user data lives (`app.setName` would
  move it, and is not used). An installer ships an entry of that name, made
  by the packaging tool from `desktopName` in `package.json` — the file, the
  class and the icon are that name (`build/electron-builder.yml`). From a
  checkout, put a copy where the desktop looks, once (`build/ps-gis-companion.desktop`,
  by `npm run desktop:entry -- --no-sandbox`, the arguments being the
  shell's — it starts the built shell); `npm run desktop:entry -- --remove`
  takes it away. Without the entry, the task manager says "ps-gis-companion".
  On macOS and Windows a checkout's window is still the Electron's; the
  installers are meant to name it, in the application's own name and its
  version information — to see on the first install (Open).
- **The window** says what the companion is for, shows who is signed in, or
  why nobody is, and the state and, where there is one, the agent's own
  reason; the sync's progress, errors, the service when it was not reached,
  the last scope reconciliation and whether a GIS client holds the sync back;
  the edits, one by one; what a GIS connects with, the connection string for
  the clipboard, and the way from QGIS under them, across the window; the
  local data; the agent's last lines. It signs in and out, pauses and resumes
  the sync, restarts the agent, opens the data directory and removes the
  local data; keeps the waiting edits in a file and brings them back; copies
  the report for support; and turns the start with the computer.
- **It speaks German, English, French and Italian**, as the app does: the
  window, the badge and its reasons, the tray's menu and tooltip, and every
  notice the main process writes itself. The desktop's language decides —
  Electron's `app.getLocale()`, by its first part; Swiss German reads
  German, and every other language reads English —, said once per process
  before anything else (`src/main/state.ts`: `speak`), and `PS_LANGUAGE`
  overrides it. The window starts in what its own browser says, so that no
  desktop is shown English first, and follows the main process with the
  first view. The words are the app's own where it has them (its message
  catalogs), and it says _du_, _tu_, _tu_ as the app does; the English is
  the source (`src/renderer/texts.ts`), and the other three are typed
  against it in full — a word missing does not compile. The steps for QGIS
  name QGIS's own labels in each language, read off its translations (3.40).
  The name stays "PS GIS companion". Not translated, shown as they come:
  the agent's output and its own messages, the server's refusals,
  PostgreSQL's and the sync service's. The pages the browser is shown after
  the sign-in speak the browser's language (`Accept-Language`), as the
  consent page before them does.
- **Signed out, no agent is started.** Sign in — the window or the tray —
  opens the default browser on the auth server's consent page, and the
  window says so. Who is not signed in there signs in on the app's page
  first, and is taken back to the consent page; it names this computer as
  the computer says it is, and says what the companion gets: a local copy of
  the data it may see, with edits written back. "Sign in this computer"
  sends the browser back to the companion on its own address, `127.0.0.1`,
  and that page can be closed. Cancel, or five minutes without an answer,
  leaves the companion signed out; a sign-in started from the window says
  why there, one from the tray in the log.
- **What is kept is a credential of this companion** (`src/main/vault.ts`,
  `src/main/identity.ts`), 32 random bytes, encrypted with a key of the
  operating system — Electron's safeStorage: Keychain, DPAPI, KWallet or a
  Secret Service — in `credential.bin` under the user data directory, the
  user's alone to read; `identity.json` next to it says whose it is. It goes
  to the auth server for two things only: to be exchanged, and to be revoked
  on sign-out. Exchanged, it is the hour's access token — the token the
  browser's requests carry too — and a new credential each time, the old one
  good for ten minutes more: one that got out is worth nothing after the next
  exchange. The agent holds the hour's token and nothing else; it asks the
  main process over the channel (`src/agent/protocol.ts`), and gives up when
  the answer is that nobody is signed in.
- **No secure place, the session only.** Linux without a secret service:
  Electron's key would be the same on every computer, so nothing is kept —
  the companion is signed in until it ends, and the window says so. The same
  where the file could not be written.
- **The sign-in can be ended from elsewhere**, and the companion learns it
  when it next asks for a token: under Settings → Desktop companions in the
  app, by a password change, or after ninety days without a use. It is signed
  out, the window says why, and what was kept is gone.
- **Sign out** — the window, the tray or the settings — ends the agent and
  the sign-in, here and on the server. The local database stays where it is;
  removing it is its own action in the window, which keeps the sign-in
  (below).
- **The data directory belongs to an account.** The agent writes whose data
  it holds on its first start (`owner.json`); started by a companion signed
  in as someone else, it refuses and says whose data it is. Nothing is
  wiped. The window names whose it is and offers the way through: remove
  that data and sign in anew — asked about, by name.
- **The edits, one by one.** Under the three counts of the Edits card every
  edit is listed, the newest first and at most 200: what was changed — the
  place, the action, the check, the project area — and the row's name (its
  id where the row left the scope), waiting since when, sent at when, and
  the server's words for a refused one. Pending and refused: **Copy
  geometry**, the GeoJSON on the clipboard. Refused: **Discard**, asked
  once more — its geometry is lost unless copied. A sent edit has no action:
  it is on its way. The agent answers `overview`
  through the gate like every statement, with a limit of three seconds — a
  GIS client that keeps a transaction open cannot hold a pause or a stop
  behind it; where the limit passes the window keeps what it had, and asks
  again when the edits change.
- **The waiting edits, kept in a file, and brought back**
  (`src/agent/keptEdits.ts`, `src/main/keptFile.ts`). What the server has not
  accepted yet is the user's work, and there is no `workspace` in what the
  companion syncs: the outbox is the local work. **Keep them in a file**,
  under the list, where edits wait, asks the desktop where and writes one
  document — `ps-companion-edits-<day>.json`: its kind, its form, when it
  was kept and by which companion, then every pending and refused edit, not
  only the two hundred the window lists, each with its geometry as GeoJSON
  and the row's `updated_at` it was made over. It is written in one step, a
  temporary file renamed. **Bring edits back from a file…** asks which: an
  edit is read whole or not at all — its table, its row, its base, its
  geometry, which is checked here, for PostGIS reads a broken one without a
  word: letters for coordinates become a point at 0 0 —, and what is read
  waits again as pending over the same base; a refused one too, for the
  server decides anew, and an edit of a row that waits already gives way to
  it. What could not be read is counted and said. The window names no path,
  and no copy is made by itself. Where the removal's ask would lose edits and
  an agent serves, it offers the file first; where none serves, it says how
  to get there — sign in, or start the agent.
- **Update needed, where the server refuses a shape.** The sync service
  answers 403 only to a request that is not what the server's shape
  definitions allow: a companion out of step with the server. The agent
  knows the refusal by the error the library raises, reads the table from
  the request's address, says one line, and ends the attempt for good —
  every stream unsubscribed, the retry timer cleared, nothing subscribed
  again when the next stage's five minutes run out (`src/agent/sync.ts`).
  The badge says **Update needed** in red, and the line under it says that
  this companion asks for the data in a form the server does not give, that
  the waiting edits stay, and ends with the way to the newest release — the
  update's address where one is known, else the repository's releases.
  Nothing else is taken for it: a 401 signs out, and every other error is
  counted and tried again as before.
- **Diagnostics for support** (`src/agent/diagnostics.ts`,
  `src/main/diagnostics.ts`). **Copy diagnostics for support**, above the
  footer, puts a report on the clipboard, in English whatever the window
  speaks — support reads it. Of the agent, in one transaction: the committed
  cursor of every stage and table — handle, offset, the last LSN —, when a
  change was last applied, the errors by kind (refused, apply, timeout,
  other) with the last one's words, the rows of every synced table, the
  edits' counts. Of the main process: the versions, the platform, installed
  or a checkout, the language, the data directory, the state, who is signed
  in by id, the switch for the start with the computer, the tray, the
  refusal, the connections in use, the port, and the log's last hundred
  lines. What could not be had is said in it, and the rest is written all
  the same. **The report holds no token and no position**: a JSON Web Token
  is masked wherever it stands, in the log too, and so is every pair of
  numbers that is a position — and no row of any table goes in: counts only.
- **Start with the computer** (`src/main/startUp.ts`). Off by default, and
  the user's choice (proposal, §6): a checkbox under the window's buttons,
  in an installed companion only — a checkout is started by no desktop. On
  Linux the companion writes an entry of the freedesktop autostart
  specification, `ps-gis-companion.desktop` in `$XDG_CONFIG_HOME/autostart`
  — `~/.config/autostart` where the desktop names none —: the executable in
  quotes, for an installer's path holds spaces, and `--hidden`. It reads
  the entry as the desktop left it: one the user turned off in the desktop's
  own settings carries `Hidden=true` or `X-GNOME-Autostart-enabled=false`,
  and is off; on from here writes it anew. Off removes that one file and
  nothing else. On macOS and on Windows it is the app's login item, as
  Electron keeps it — with `--hidden` on Windows; a Mac opens the app, and
  says in its login item whether it did. The switch is read at the start and
  said in the view; a platform that takes it silently not — a Mac is said
  to, while the app is not signed — moves it back, and the window says so.
  A start by the system — `--hidden` on the command line, a Mac's
  `wasOpenedAtLogin` — leaves the window closed where there is a tray and a
  sign-in is kept: the companion works on, and the window opens from the
  tray, from a second start, or from the dock. Where nobody is signed in
  once the kept sign-in was read, or where it could not be read, the window
  is opened: it is the way on. Without a tray it is shown at the start, as
  ever. An uninstall leaves the entry on Linux and the login item on Windows
  where they are: the installers have no uninstall hook.
- **Local data, and its removal.** A card of its own shows what is on this
  computer: the size of the data directory, how many projects, subprojects
  and places, and the projects by name. Where the data is not the signed-in
  user's — another account's, or nobody is signed in — the card says whose
  it is. **Remove local data…** asks in the card:
  what goes (every project and place, and the edits the server has not
  accepted yet — the data of X, named, where the directory holds another
  account's), what stays (the sign-in), and
  that a GIS connected to this database loses its connection. Where edits
  wait, the button says it discards them. Signed out, the removal works all
  the same: the main process starts the agent once more for it, with
  `--remove-data`, where no agent serves the directory. Signed in, the
  agent ends first and starts anew over the empty directory — a new
  download. The card is not shown where nothing is there.
- **The working set** (`src/agent/workingSet.ts`): which of a project's
  subprojects the GIS offers. The layers are one per subproject — in apflora
  a species —, and a project of six hundred of them makes more than a
  thousand (Connect a GIS, Many views). So each project's line in the card
  ends with how many of its subprojects are in the GIS — `all in the GIS`,
  or `1 of 2 in the GIS` —, and where an agent serves and the project has
  two subprojects at least,
  **Choose subprojects…** opens a picker under the line: every subproject by
  name with its count of places, ticked where the GIS offers it; a search
  that keeps the names holding each of its words, with **Choose the N
  found**; **All** and **None**; and **Paste names, one a line** — the way
  for a species list copied out of a document. Each line is matched to a
  whole name, letting case and the space about and between the words go; two
  that read alike are both named, and the lines that named no subproject are
  said back. **Apply** sends the choice; the agent writes it and brings the
  layers in line in one transaction, and answers once they are as chosen —
  the notice says how many subprojects are in the GIS and how many layers
  left or came. **Cancel** leaves everything as it was. A project is whole
  — every subproject offered, as every companion before offered them —
  until it is reduced; where every subproject is ticked, Apply makes it
  whole again rather than choosing them all, so that a subproject new in the
  app is offered too. A layer no subproject carries — the project areas — is
  nobody's to choose, and stays. The choice lives in the database, with the
  data: it outlives the agent, the shell and a sign-out, and goes when the
  data is removed. The round reads it in the word it compares first
  (`ps_gis.in_working_set`), so it never depends on who wrote it: a GIS
  client may write the two tables, and the next round follows. Nothing is
  downloaded less and nothing is deleted — the other subprojects' rows stay
  synced, and their edits are sent all the same. A QGIS project saved with
  the layers of a subproject that is not chosen shows them missing until it
  is chosen again. Where more than twenty views go or come at once, the log
  says how many, not every name.
- **Paused, the database stays served.** The agent reads no shape and sends
  no edit until resumed; the database and the socket stay, so a GIS keeps its
  connection. Resuming subscribes the shapes anew.
- **The agent is started again when it goes away unexpectedly** — after a
  second, then two, four, eight and sixteen; after the fifth time it is left
  alone. One that said why it dies (the data directory held by another agent,
  the data of another account) or could not be started is not tried again:
  the reason is shown, and Restart agent is the way out. A stop is asked for,
  then SIGTERM after 15 s, SIGKILL after 5 more.
- **The agent's output** is kept in memory for the window and in
  `agent.log` under the user data directory (`~/.config/ps-companion/` on
  Linux): 5 MB at most, with one copy of what was.
- **The window has no Node, no file system and no database.** It is sandboxed,
  with context isolation, and reaches the main process through nineteen
  calls and nothing else — the allowlist is `src/main/bridge.ts`, and
  `src/main/preload.ts` is the only bridge. Each call does one fixed thing;
  none takes anything from the window but a number of log lines, the id of a
  refused edit to discard, whether a removal may discard the edits that
  wait, whether the companion is to start with the computer, the id of a
  project, and the ids of the subprojects chosen for the GIS — or nothing,
  for all of them. The
  page's policy fetches nothing, and two links lead out of it: to the
  tester's guide, in this repository, and to the repository's releases
  where a newer companion exists — the desktop's browser opens either, and
  the main process hands it those addresses and no other
  (`src/main/outside.ts`). It keeps one thing of its own between its starts,
  in the storage a window has and nowhere else: whether the way from QGIS
  stands open (`src/renderer/remember.ts`). The main process holds no
  database either: the agent alone opens it, and the main process names the
  data directory (`PS_DATA_DIR`, else the package's `data/` in a checkout —
  in an installed companion, the system's place for a user's data,
  Installers) and hands it to the agent on every start. The agent gives it
  to PGlite as the path it is, never as a `file://` address: PGlite cuts
  the seven characters off and decodes nothing, so a space — in
  "Application Support", where a Mac keeps a user's data — stays `%20`,
  and the directory cannot be made; the agent then ends at once, and the
  window says why (Tests). ESLint and the parity
  test hold both lines (CLAUDE.md, "Desktop companion").
- **The preload is CommonJS, the main process ESM.** A sandboxed window takes
  no ESM preload (Electron's documentation, "Process Model: Preload Scripts"),
  and the sandbox is not given up for it.
- **Chromium's sandbox on Linux.** Electron wants it on, and an installed
  companion has it: the deb's and the rpm's install script makes the helper
  setuid root where the kernel denies unprivileged user namespaces (Ubuntu
  24.04 and later), and installs an AppArmor profile that allows them
  (Installers). On macOS and on Windows it starts with the sandbox on. A
  checkout's has none of that, and where the kernel denies the namespaces the
  shell then dies at start. For development, start it with the sandbox off —
  and not on a machine you do not trust:

  ```bash
  npm run desktop -- --no-sandbox
  npm run shell -- --no-sandbox
  PS_DESKTOP_NO_SANDBOX=1 npm run test:desktop
  ```

## Installers

Phase B's fourth part (proposal, §12, §13 and §14): the companion as it is
installed — one product, "PS GIS companion", its executable, its desktop
entry and its window's class named `ps-gis-companion`.

```bash
npm run dist                   # builds the shell, then the installers → release/
npm run dist -- --linux deb    # one of them; --mac dmg --arm64 and --win nsis --x64
                               # on macOS and on Windows
```

The configuration is `build/electron-builder.yml`. **The agent is not
bundled**: it ships as its files (`src/agent`, `src/shared`) beside the
shell's build, with its packages, and nothing is packed into an asar — the
Node it runs under reads none. `test/packaging.test.ts` holds the decisions.

| System               | File                                | Needs                        |
| -------------------- | ----------------------------------- | ---------------------------- |
| Debian, Ubuntu (x64) | `ps-gis-companion-linux-amd64.deb`  | administrator rights, once   |
| Fedora, openSUSE     | `ps-gis-companion-linux-x86_64.rpm` | administrator rights, once   |
| macOS, Apple Silicon | `ps-gis-companion-mac-arm64.dmg`    | none                         |
| Windows (x64)        | `ps-gis-companion-win-x64.exe`      | none; installed for the user |

The names carry no version: a guide can link to
`github.com/barbalex/ps/releases/latest/download/<file>`. deb and rpm need
the administrator once because their install script makes Chromium's sandbox
work; a plain archive could not, and on Ubuntu 24.04 and later the companion
would die at start.

**An installed companion differs from a checkout in three things**
(`src/main/installation.ts`, `update.ts`), and in nothing else:

- it speaks to the app itself — the web application's addresses, which the
  repository's parity test holds to the web application's own text;
- it keeps its database in the system's place for a user's data:
  `~/.local/share/ps-companion/data`, `~/Library/Application Support/ps-companion/data`,
  `%LOCALAPPDATA%\ps-companion\data` — on Windows the local one, not the
  roaming profile's, for a database can grow to gigabytes;
- it asks the repository's releases at startup and then every five minutes (after a failed check, it waits fifteen minutes)
  whether a newer companion exists; where one does, the window's footer says
  so with the version and the link to the installer of this system — on
  Linux to the release's page, where deb and rpm both are. It installs
  nothing itself.

`PS_AUTH_URL`, `PS_ELECTRIC_URL`, `PS_POSTGREST_URL`, `PS_APP_ORIGIN` and
`PS_DATA_DIR` override all of them wherever the companion runs — which is
how the shell's check runs a packaged app against the development stack:

```bash
npm run dist -- --linux deb
dpkg-deb -x release/dist/ps-gis-companion-linux-amd64.deb /tmp/ps-companion
PS_DESKTOP_EXECUTABLE="/tmp/ps-companion/opt/PS GIS companion/ps-gis-companion" \
  PS_DESKTOP_NO_SANDBOX=1 npm run test:desktop
```

Unpacked so, the helper is not setuid — hence the sandbox off, as for a
checkout. What the user data is — the kept sign-in, the log — stays under
`ps-companion`, as a checkout's does: an installed companion and a
checkout's shell share it, so only one of the two runs at a time, and a
second start shows the first's window.

**A release comes from a tag only**:
`.github/workflows/companion-installers.yml`. A manual run builds on the
three systems and offers the installers as the run's artifacts — a trial,
published nowhere. A pushed tag `companion-v<version>`, with the version
that `package.json` names, makes a release on the repository's releases
page: the four installers, `SHA256SUMS` and the update metadata. From
`companion-v0.1.5` on the releases are regular — by the owner's word of
8 December 2026 —, so each counts as "latest" (proposal, §14). The five
before were pre-releases for the pilot, which do not count as latest: the
pilot's guides link to the release's page.

**The workflow's actions run on Node 24** (21 December 2026): the four it
uses — `actions/checkout`, `setup-node`, `upload-artifact` and
`download-artifact` — are at v7, v7, v7 and v8, as they are in `ci.yml` and
`deploy-backend.yml`. Until then they were at v4, built for Node 20, which
GitHub's runners force onto Node 24: every job carried a warning for each.
`test/packaging.test.ts` refuses a Node 20 major of the four in any workflow
of the directory. Seen on GitHub since (21 December 2026): `ci.yml` on the
push, and run 21 of this workflow by hand from `main` — `checkout`,
`setup-node` and `upload-artifact` at v7 on every job, with no warning left,
where run 20 on the old ones carried one on each job. `download-artifact` at
v8 first runs at the next tag.

**The page and the tile went in with the first regular release** (proposal,
§14). `companion-v0.1.5`, of 8 December 2026, is regular by the owner's
word, so it counts as "latest": the docs page `desktop-gis` — in the four
languages, saying since how a project's subprojects are chosen — and the
home page's tile after "Zeitmaschine" were merged the same day and deployed
with the web app's 0.1.201. The page's four links lead through
`releases/latest/download/<file>`, which led nowhere while every release was
a pre-release; since, all four answer to a visitor who is not signed in.

The first is `companion-v0.1.0`, of 7 December 2026:
`github.com/barbalex/ps/releases/tag/companion-v0.1.0`. What was read of
it, none of it installed:

- The deb carries the same files as the one built here, on which the
  shell's check ran — all but two: the version in its `package.json`, and
  the changelog.
- The rpm: `ps-companion` 0.1.0-1, 538 files, every one agreeing with the
  digest in its header; its install script is the deb's, and its desktop
  entry validates. Its payload is in rpm's own format: rpm 4.12 (2014) and
  later read it.
- The dmg: one volume, with the app — `app.promote-species.companion`,
  "PS GIS companion", 0.1.0, its four helpers under the same identifier —,
  all fifteen of its binaries arm64, for macOS 13 and later.
- The exe: an installer of NSIS 3, which unpacks the app's archive —
  `PS GIS companion.exe` and the agent's files beside the shell's build —;
  its uninstaller names 0.1.0.

The Windows installer of it carries CRLF in its text files, the Linux and
the macOS ones LF: Windows checks a text file out with its own ending. So
the repository is checked out with LF on every system since
(`.gitattributes`: `* text=auto eol=lf`) — all of it, for the SQL mirrored
into the companion is held to the app's byte for byte —, and
`test/packaging.test.ts` holds the line. Seen twice: in a checkout made
here the way Windows makes one — its files are this checkout's, byte for
byte —, and in the workflow's first run since, whose Windows build carries
the same 456 app files as its Linux one. The next release's app is the same
bytes on all three; this one's Windows installer keeps its CRLF.

The second is `companion-v0.1.1`, of 7 December 2026: the agent's data
directory given to PGlite as the path it is (The shell). What was read of
it, none of it installed:

- The dmg holds the agent's `database.ts` as this checkout's, byte for
  byte — the fixed line once, the address form nowhere —, and its app says
  0.1.1.
- The exe holds the same file, byte for byte, and its app says 0.1.1.
- The same bytes on every system, seen in a release: the Windows app's 456
  files are the Linux deb's, byte for byte. No text file of the app's own
  carries CRLF; seven of one package do — `@microsoft/fetch-event-source`
  —, as the package ships them, on every system alike. (Until 0.1.2 was
  read, this said that no text file of them did.)
- The rpm: `ps-companion` 0.1.1-1, 538 files, every one agreeing with the
  digest in its header; the database file as this checkout's.
- Every checksum in `SHA256SUMS` agrees with its file, and the sha512 in
  `latest-mac.yml` is the dmg's.
- The main process's release check — its module, run by a script here —
  finds nothing newer for 0.1.1, and for a 0.1.0 companion the release's
  page on Linux, the dmg on Apple Silicon and the exe on Windows on x64;
  each address answers.

The third is `companion-v0.1.2`, of 7 December 2026: a layer per project,
subproject and place level (Connect a GIS), and the tray's image at the menu
bar's size on a Mac (The shell). What was read of it, none of it installed:

- The deb holds every file under the agent's and the shell's `src/` — 44 —
  as this checkout's, byte for byte, and its build of the main process, of
  the preload and of the window is this checkout's; its app says 0.1.2. In
  the schema shipped, the rule is the new one — three functions and the
  state table —, and the three-argument function of before only in the
  line that drops it.
- The dmg holds the same three agent files, the main process's build and
  the window's script, byte for byte, and its app says 0.1.2.
- The exe holds the same app as the deb: 456 files, byte for byte, none
  only on one side; its app says 0.1.2.
- The rpm: `ps-companion` 0.1.2-1, 538 files, every one agreeing with the
  digest in its header; the agent's files and the build as this checkout's;
  its install script is the deb's.
- Every checksum in `SHA256SUMS` agrees with its file, and the sha512 in
  each of the three update files is its file's.
- The main process's release check finds nothing newer for 0.1.2, and for
  a 0.1.1 companion the release's page on Linux, the dmg on Apple Silicon
  and the exe on Windows on x64; each address answers, with the published
  file's size.

**0.1.2 does not start on a database that 0.1.1 made** — found by the owner
on Linux the evening it was published. The window said `cannot change name
of view column "level" to "subproject_id"`, and the agent was not started.
The three views the layers read (`ps_gis.places_current`, `actions_current`,
`checks_current`) had gained a column, the row's subproject, in the middle
of two of them — and `CREATE OR REPLACE VIEW` adds a column at the end only
(Connect a GIS). Every check before the release ran on an empty data
directory, and the one test of an earlier companion wrote its rows onto the
new views: no check had applied the file over what the release before left.
The database is as 0.1.1 left it, for the file's statements hold in one
transaction; `companion-v0.1.3` starts over it.

The fourth is `companion-v0.1.3`, of 7 December 2026: the companion starts
on a database an earlier companion made (above), and the shell's check asks
the development stack before it starts (Tests). What was read of it, none
of it installed:

- The deb holds every file under the agent's and the shell's `src/` — 44 —
  and its whole build — five files — as this checkout's, byte for byte, and
  its app says 0.1.3. In the schema shipped, the three views the layers read
  are made through `ps_gis.replace_view`; in the generator, a view is
  dropped with `IF EXISTS`. No text file of the app's own carries CRLF;
  seven of one package do, as before.
- The exe holds the same app as the deb: 456 files, byte for byte, none
  only on one side.
- The dmg holds the agent's `gis-schema.sql`, `fieldViews.ts`, `main.ts`,
  `database.ts` and the shared shape definitions, the main process's build,
  the preload and the window's script, byte for byte; its app says 0.1.3.
- The rpm: `ps-companion` 0.1.3-1, 538 files, every one agreeing with the
  digest in its header; six files of the agent's as this checkout's; its
  install scripts have the deb's lines.
- Every checksum in `SHA256SUMS` agrees with its file, and the sha512 in
  each of the three update files is its file's.
- The main process's release check finds nothing newer for 0.1.3, and for a
  0.1.2 and a 0.1.1 companion the release's page on Linux, the dmg on Apple
  Silicon and the exe on Windows on x64; each address answers, with the
  published file's size.
- The agent as shipped — the deb's files, under the Electron it ships with
  — opened a directory that the agent of 0.1.1 had synced on the development
  stack: `schema: exists`, the layers of 0.1.1 dropped and a subproject's
  made, listening 2.1 seconds after the start; a GIS connection read its 22
  layers. And the shell's check on the extracted app: ten of ten.

The fifth is `companion-v0.1.4`, of 8 December 2026: the companion's side of
phase C (Status). What was read of it, none of it installed:

- The deb holds every file an installer ships under `src/` — the agent's 20
  and the 26 shared — and its whole build — five files — as this checkout's,
  byte for byte, and its app says 0.1.4. No text file of the app's own
  carries CRLF; seven of one package do, as before.
- The exe holds the same app as the deb: 458 files, byte for byte, none
  only on one side.
- The dmg holds the same 51 files, byte for byte; its app says 0.1.4, for
  macOS 13 and later, and all fifteen of its binaries are arm64.
- The rpm: `ps-companion` 0.1.4-1, 540 files, every one agreeing with the
  digest in its header; the agent's files and the build as this checkout's;
  its install scripts have the deb's lines.
- Every checksum in `SHA256SUMS` agrees with its file, and the sha512 and
  the size in each of the three update files are its file's.
- The main process's release check finds nothing newer for 0.1.4, and for a
  0.1.3, a 0.1.2, a 0.1.1 and a 0.1.0 companion the release's page on
  Linux, the dmg on Apple Silicon and the exe on Windows on x64; each
  address answers, and the dmg's and the exe's serve the published files —
  fetched whole, their checksums are `SHA256SUMS`'.
- The agent as shipped — the published deb's files, under the Electron it
  ships with — opened a directory that the agent of 0.1.3 had synced on the
  development stack: `schema: exists`, listening 1.9 seconds after the
  start, no layer dropped or made anew; the real QGIS passes on it. And the
  shell's check on the extracted app: fourteen of fourteen.

The sixth is `companion-v0.1.5`, of 8 December 2026: the working set, and
the first regular release — marked "Latest", so `releases/latest` leads to
it. What was read of it, none of it installed:

- The deb holds every file an installer ships under `src/` — the agent's 21
  and the 26 shared — and its whole build as this checkout's, byte for
  byte, and its app says 0.1.5; `workingSet.ts` is among the agent's, the
  working set's function in the schema, and its two calls in the preload.
  No text file of the app's own carries CRLF; seven of one package do, as
  before.
- The exe holds the same app as the deb: 459 files, byte for byte, none
  only on one side.
- The dmg: the agent's schema, generator, entry and database module, the
  shape definitions and the whole build are this checkout's, byte for byte;
  its app says 0.1.5, for macOS 13 and later.
- The rpm: `ps-companion` 0.1.5, 541 files, every one agreeing with the
  digest in its header.
- Every checksum in `SHA256SUMS` agrees with its file, and the sha512 in
  each of the three update files is its file's.
- The four addresses `releases/latest/download/<file>` answer to a visitor
  who is not signed in. The main process's release check finds nothing
  newer for 0.1.5, and for a 0.1.4 and a 0.1.3 companion the release's
  page on Linux, the dmg on Apple Silicon and the exe on Windows on x64.
- The agent as shipped opened a directory that the agent of 0.1.4 had
  synced on the development stack: `schema: exists`, listening 2.2 seconds
  after the start, no layer dropped or made anew; the real QGIS passes on
  it. And the shell's check on the extracted app, the owner's companion
  running beside it: fourteen of fifteen at once — the fifteenth, the run
  of the kept edits, failed on a fault of the test's own and passed on its
  second run (Tests).

The seventh is `companion-v0.1.6`, of 8 December 2026: a running companion
hears of a newer release within five minutes.

The eighth is `companion-v0.1.7`, of 12 December 2026: the companion's side
of row validation, row order and the subpopulations' inherited roles. On
an existing database, `setupSchema` applies `placeRoleInheritance.sql`,
`rowOrder.sql` and `rowValidation.sql` (`src/agent/database.ts`), as the
browser does. The release was needed, not optional: `places`, `projects`
and `observations` sync without a column list, so the server's new
validation columns reach every companion. A fresh 0.1.6 on the development
stack, already migrated, stopped its first sync at stage 5 with `column
"validation_at" of relation "places" does not exist` and failed the same
way on every retry. An installed 0.1.6 fails on such a row too. A failed
apply keeps no offset, so nothing is lost: 0.1.7 resumes. What was read:

- Before the release, this checkout's agent over the directory that 0.1.6
  had left (scratch data and port): `schema: exists`, listening 1.4 seconds
  after the start, all seven stages applied, 20 layers made. A place
  inserted on the server arrived with the four validation columns and left
  when it was deleted, with no sync error. The real QGIS's browser listed
  and loaded every layer of `gis`. `npm run verify`: 538 tests passed, and
  the root's `tests/companionParity.test.ts` passed.
- The deb: `ps-companion` 0.1.7, and its app says 0.1.7. Its 50 files under
  `src/agent` and `src/shared` are this checkout's, byte for byte.
- The deb's checksum agrees with `SHA256SUMS`, and its sha512 and size
  with `latest-linux.yml`. The three update files say 0.1.7.
- The release is regular and "latest". Its four
  `releases/latest/download/<file>` addresses answer to a visitor who is
  not signed in, with the published sizes.
- Not run: the shell's check (`npm run test:desktop`), for the shell is
  unchanged since 0.1.6.

The ninth is `companion-v0.1.8`, of 14 December 2026: the report and goal
validation columns, JSONB discussions and validated-only output settings,
with the matching sync shapes. Existing databases also drop the obsolete
project-level assignment keys and regenerate the stale-unique guard, so
two subprojects' assignments of the same project QC or export both survive
sync. Update with the backend: the no-column-list shapes carry the new
columns to older companions too.

Before release, a persistent scratch database created by `0.1.7` was opened
by the new `setupSchema`: the existing project stayed, the new columns were
present and both obsolete keys were gone. The companion's 539 unit tests,
type checks and shell build passed; the app's 1,498 tests and three
offline-sync/changed-shape browser tests passed. The shell itself is
unchanged; its desktop suite was not run.

The tenth is `companion-v0.1.9`, of 14 December 2026: the assignment sync
shapes and narrowed scopes, released with that day's backend.

The eleventh is `companion-v0.1.10`, of 15 December 2026: root quality
controls and exports carry the account that made them, so a companion
applies the root ones made since the web app's 0.1.214. An existing
database gets the column at its next start — without the key the server
has, for the companion syncs no account: with it, a row of another account
would fail at commit and stop the sync (`src/shared/sql/accountOwned.sql`).
PGlite is 0.6.3 now, postgis for it 0.3.3. That release's installers were
not signed.

Before release, a persistent scratch database made as `0.1.9` makes one —
its schema files, its PGlite 0.6.1 — was opened by the new `setupSchema`:
the existing project and its root quality control stayed, the column was
on both tables, no key led to accounts, and a row of an account the
database has not got was written as the sync brings it. The companion's
548 unit tests, type checks and shell build passed, and the app's 1,532
tests with the parity between the two. By hand too, a browser database
made from the files of 0.1.213 and brought up to date by the statements a
later run makes now: making a root quality control failed on it before, as
on 0.1.214, and worked after.

The twelfth is `companion-v0.1.11`, of 20 December 2026: a project's order
of its dated collections, designed per project since 16 December 2026 —
nine `*_order_by` columns on `projects`, which an existing database gets at
its next start (`src/shared/sql/rowOrder.sql`) —, on a fresh database the
sync's duplicate-insert guard on exactly the tables a sync delivers, and,
for a checkout's agent on macOS, the sync proxy's root where Caddy keeps
it (`src/agent/caddy.ts`). The release was needed, not optional: `projects`
syncs without a column list, so every project row carries the nine since
the row order reached the server, and a 0.1.10 cannot apply one — made
fresh on the development stack today, it stopped its first sync at the
third stage with `column "action_reports_order_by" of relation "projects"
does not exist` — and an installed 0.1.10, which asks for the same
shape, fails the same way. A failed apply keeps no offset, so nothing is
lost: 0.1.11 resumes. The sync library is 0.7.4 now, as the web app's
0.1.221; the socket's is 0.3.4, Electron 45.7.0, and PGlite 0.6.3 as
before.

Before release, a persistent scratch database made as `0.1.10` makes one —
the agent of its tag, its sync libraries 0.7.1 and 0.3.1, its first sync
stopped at the third stage as above — was opened by the new `setupSchema`,
on macOS and with no certificate given: `schema: exists`, listening 1.2
seconds after the start, the nine columns on `projects`, and all seven
stages applied within eight seconds; 13 layers were made, with the four
projects and their 1,545 places. The companion's 551 unit tests, type
checks and shell build passed, and the app's 1,626 tests with the parity
between the two.

The thirteenth is `companion-v0.1.12`, of 20 December 2026: the first
release whose installer for macOS is signed, notarized by Apple and stapled
— the app, and the image made of it —; and the companion's agent knows an
expired shape handle by its status (`src/agent/sync.ts`). It had taken an
error for one as soon as `409` or `Conflict` was among its words, and the
client library's words are "HTTP Error <status> at <address>": where the
address held those digits — a port, a user's id —, every error of a stream
went untold and uncounted, a refusal too: the window said "Update needed",
and nothing more. The one 409 the library hands on — a snapshot stuck in a
loop of them —, it throws as a 502, and that one is told. No table changes
since 0.1.11, and the libraries are the same.

Before this release, the companion's 557 unit tests, type checks and shell
build passed, and the app's tests of the parity between the two; the signed
build was tried by hand on the Mac and, on GitHub, twice — the second time
with the image signed: below.

**Signing** — from `companion-v0.1.12` on, the installer for macOS is
signed, notarized by Apple and stapled. Windows installers stay unsigned
for now (the owner, 15 December 2026). Currently Windows shows
SmartScreen's "unrecognized app" (More info → Run anyway). An installer for
macOS from before, Gatekeeper refuses at first — System Settings → Privacy &
Security → Open Anyway is the way —, and macOS may ask for the keychain's
password when the companion keeps its key. Where the system offers
no such way, the quarantine can be lifted by hand instead, as the owner's was
on 7 December 2026 — with `xattr`, for instance:
`xattr -rd com.apple.quarantine "/Applications/PS GIS companion.app"`.

- **macOS: signed and notarized, as the person who develops the companion.**
  electron-builder takes the identity from `CSC_LINK` and
  `CSC_KEY_PASSWORD`, and notarizes where the App Store Connect key is:
  `APPLE_API_KEY` (the `.p8`, as base64 — a step writes the file, for
  notarytool's `--key` takes one), `APPLE_API_KEY_ID` and
  `APPLE_API_ISSUER` (`build/electron-builder.yml`: `notarize: true`; the
  entitlements are electron-builder's own for Electron). It finds the
  identity by itself, in the keychain it makes of `CSC_LINK` — so the job
  leaves `CSC_IDENTITY_AUTO_DISCOVERY` alone: `false`, electron-builder
  signs nothing and says so as a warning only —. It notarizes without
  stapling, and signs an image only when told to (`dmg.sign`): two hooks of
  ours finish it (`build/notarization.mjs`). `afterPack` staples the ticket
  to the app before the installer is made of it; `afterAllArtifactBuild`,
  once everything is made and the keychain is gone, has the signed image
  notarized — by the same key — and staples its ticket too. For Gatekeeper
  refuses to open a downloaded image that is not all three: on 20 December
  2026 its assessor rejected one that was notarized and stapled, but not
  signed. Where the identity is, a release is
  signed — `-c.forceCodeSigning=true` on a tag — or not made. The
  certificate was issued on 20 December 2026 and expires on 19 January
  2028: a release after that day is not made until a new one is requested
  and the two signing secrets are replaced. After the
  build the job reads both back: `codesign --verify --deep --strict`,
  `spctl --assess --type execute` saying _Notarized Developer ID_, `xcrun
stapler validate` — and starts the app for twenty seconds under the
  hardened runtime, on a directory of the run's and addresses that reach
  nothing, for an Electron without its entitlements dies at once. Its agent
  is asked for less: nobody is signed in there, and it writes its port only
  once somebody is — started once by hand, as the script, it has to run as
  far as its sign-in, and to say why that failed. The image is read back the
  same way, with `spctl --assess --type open --context
context:primary-signature`; `latest-mac.yml` is written anew first
  (`scripts/refreshUpdateMetadata.mjs`), for electron-builder measured the
  image before its ticket was in it. What was read is `signed-macos.txt`,
  which travels with the installer.
- **Windows:** the workflow builds the installer unsigned and warns on a
  release — for now, by the owner's decision of 15 December 2026: Certum's
  open-source certificate is for software that is not distributed
  commercially, and the app is a paid service. Signing for Windows takes a
  certificate without that condition. It waits until the app has launched
  and the companion is in regular use (the owner, 21 December 2026); then
  most likely Certum's certificate in the cloud, for Gabriel Software is not
  a registered entity and Microsoft's Artifact Signing validates
  organisations — the routes read that day are in dev-documentation.md,
  chapter 26.
- **A release** needs all three builds. Its notes say what is signed, read
  from the two files; the run warns about unsigned installers.
- **The code signing policy** —
  `docs/docsMd/code-signing-policy_*.md` in the web app, at
  `/docs/code-signing-policy`: linked from the home page's card _Open
  Source_ under that term, and from the companion's page. It describes the
  current signing status.
- **Two trial runs, without secrets** (15 December 2026, by hand from `main`;
  a manual run publishes nothing). The first built Linux and Windows as
  before, and failed on macOS: a secret that does not exist is _empty_ in a
  job's `env`, and electron-builder takes an empty `CSC_LINK` for a set one —
  `⨯ …/companion not a file`. So the secrets come under names of their own
  (`CSC_LINK_SECRET`, …), and a step hands them to electron-builder under
  theirs where the identity is; `test/packaging.test.ts` holds it. The second
  built all three, each with its file saying _not signed_ beside it.
- **The first build with the secrets** (20 December 2026, by hand from
  `main`) came out of the step that builds in 47 seconds, and the job's own
  check refused its app: `code has no resources but signature indicates they
must be present`. electron-builder had looked for no identity —
  `CSC_IDENTITY_AUTO_DISCOVERY` was `false` in the job's `env` —, signed
  nothing and notarized nothing, and warned where a manual run does not
  fail. So the job leaves the discovery to electron-builder; and since
  electron-builder never staples, `afterPack` does. The check of the
  hardened runtime asked for the agent's port, which nobody signed in can
  have written: it asks now for the agent's run as far as its sign-in.
- Tried by hand on the Mac the same day, with the workflow's steps and the
  same material: built, signed, notarized and stapled in 405 seconds —
  `codesign --verify --deep --strict`, Gatekeeper's _Notarized Developer ID_
  and `stapler validate`, on the app and on the app inside the dmg —; the
  shell lived twenty seconds under the hardened runtime, the agent ran as
  far as its sign-in, and the signed executable, as Node, ran WebAssembly.
- **Run 18 on GitHub** (the same evening, by hand from `main`) built all
  three green with the secrets: the macOS build in 3 min 55 s, the app read
  back signed, notarized and stapled, the shell and its agent under the
  hardened runtime — the image then still unsigned, which the check did not
  ask for yet.
- **The image**, tried by hand on the Mac the same night, with `dmg.sign`
  and the two hooks: the build took 640 seconds, and the workflow's two step
  scripts, taken verbatim from the workflow file, passed — the image valid
  on disk, accepted by Gatekeeper's assessor as _Notarized Developer ID_,
  its staple valid, `latest-mac.yml` saying it as it is with its ticket.
  The assessor says the same of a copy carrying the download flag, and the
  app inside the mounted image is accepted and stapled.
- **Run 19 on GitHub** (the same night, by hand from `main`) built all
  three green with the image signed: the macOS build in 5 min 1 s, the app
  and the image read back — _Notarized Developer ID_ from the assessor,
  both staples valid —, and `latest-mac.yml` written anew. Windows remains
  unsigned; SmartScreen may show a warning for its installer.
- **The release's run, 20 on GitHub** (from the tag, pushed at 23:48 on 20
  December 2026) built all three green — the macOS job in 6 min 23 s, the
  Linux one in 2 min 49 s, the Windows one in 1 min 46 s — and published the
  release at 23:55: the four installers, `SHA256SUMS`, the update metadata
  and what the builds wrote of their signatures. Its notes say that the
  installer for macOS is notarized by Apple, signed as
  `Developer ID Application: Alexander Gabriel (B7NWU4227V)`, and that the
  one for Windows is not signed. The image, downloaded anew from the release's
  page: its checksum as `SHA256SUMS` says, `latest-mac.yml` saying it as it
  is, and with the download flag on it accepted by the assessor as
  _Notarized Developer ID_ — its staple and the app inside's valid. By the
  owner's hand that night, on the Mac: downloaded, installed — "works
  fine" —, and the app in `/Applications` is the release's, by its code
  directory hash. Not yet seen: the kept sign-in after the signer changed,
  and start with the computer.

## Connect a GIS

A PostgreSQL connection — host `127.0.0.1`, port `55432`, database `postgres`,
user and password `postgres`. `psql` connects with its default settings.

The `gis` schema holds one layer per **project, subproject and place level**,
in WGS 84, each row under its UUID — so that a user recognises their data at
once, and never sees every project and level mixed. In apflora a subproject is
a species, and each has layers of its own:

- Places, named by the level's plural: `…_populations_points` (`place_id`).
- Actions, by the singular: `…_population_actions_points` (`action_id`).
- Checks, by the singular: `…_population_checks_polygons` (`check_id`).
- The project areas: `projects` (`project_id`).

The name is the project's, then the subproject's, then the level's **as that
project configured it** — in English first, then German, French, Italian —,
then `_actions` or `_checks` for those, then the shape. The project's part is
the same in every layer of a project, the subproject's in every layer of a
subproject: in a list sorted by name, a project's layers stay together, and a
species' too. Where the plural or the singular is missing, the other is used;
a level without a name yet is `level N` (`scope_a_level_1_points`).

The name is lower case and ASCII — umlauts as ae, oe, ue, ß as ss, other
accents dropped, anything else `_` — and at most 63 characters, what
PostgreSQL takes. Each part is cut at a word's end where that leaves twelve,
else in the middle of a word: the project's and the level's at 24, the
subproject's to what the view's own ending leaves of the rest — 53 characters
for the three parts beside `_points`, 44 beside `_checks_polygons` — and never
under 8; for less than that, the level's part gives way. So a species is named
whole wherever it fits:

- `apflora_migrated_pulsatilla_vulgaris_mill_populations_points`
- `apflora_migrated_pulsatilla_vulgaris_sub_populations_points`

and cut only beside a long ending, where the second word would not fit:

- `apflora_migrated_pulsatilla_vulg_population_checks_polygons`

Two layers that read alike get `_2` on the second, `_3` on the third — in
apflora, species of one genus whose names cut alike: of apf2's 600 species, 43
read alike at the second level. A view's rows carry the subproject's full name
(`subproject`). The rule lives once, in the database (`ps_gis.layer`,
`src/agent/sql/gis-schema.sql`).

A layer is made when the first row of that project, subproject, level and
shape arrives — a species without places of a shape has no layer — and stays
while its level is still configured and its subproject is still there, or a
row carries it, and while its subproject is in the working set: a subproject
the sync takes away takes its layers with it, and so does one chosen away in
the companion's window — which brings them back when it is chosen again (The
shell, The working set). A
project, a subproject or a level renamed in the app renames its layers in the
sync's next round: a QGIS project saved with the old name shows that layer as
missing until it is added anew. Which view holds what — its table, project,
subproject, level and shape — is written down in `ps_gis.gis_layers`. The
companion's window lists the layers of the database, each with its key, under
"In QGIS".

**Many views.** A layer per subproject makes many: `apflora_migrated`, with
the 586 species of apf2 that have data, has more than a thousand. The agent
brings the views in line on every round, every two seconds, inside the gate —
so the round (`src/agent/fieldViews.ts`) asks first whether anything the views
depend on changed, a word per table kept in `ps_gis.field_views_state`, and
stops where nothing did. With 1,177 views and 32,000 places (7 December 2026):
a round where nothing changed takes 12 ms, where one row arrived 0.35 seconds,
and the first, which makes the views, 2.3 seconds — a round that looked at
every view whatever had changed took 1.7 seconds each time. The window's list
of the layers is read from the system catalogs: through `information_schema`
it took a quarter of a minute. The working set is the way with a project of that
size (The shell): with 20 of the 586 species chosen, 44 layers remain,
which the browser lists in a second (Tests).

**The views the layers read.** Every layer reads one of three views of
`ps_gis` — `places_current`, `actions_current`, `checks_current` —, a synced
row next to its edit. The schema file is applied over the database as it is
on every start, and makes these three through `ps_gis.replace_view`: a view
is replaced, and made anew only where its columns would change — then with
the layers that read it, which the first round makes again under their
names. A new column goes last, so a database of the companion before is
replaced in place and keeps its layers (Installers).

A view has no declared primary key, so name the key column when adding the
layer (in QGIS: the connection dialog's "Primary key", or the layer's data
source).

**In QGIS 3.40's connection window** (Layer ▸ Add Layer ▸ Add PostGIS
Layers… → New), field by field — read off the window's own source
(3.40.15), and the owner connected so by hand: Service empty; Host, Port and
Database as above; SSL mode left at `prefer`, its default — it connects so;
Session role empty; Authentication → the tab **Basic** with `postgres` twice
and **Store** ticked beside both — unticked, QGIS asks for them at every
start; the checkboxes as they are, in particular "Only look in the 'public'
schema" off, or the `gis` schema is not listed. Test Connection, then OK.
The window of the companion lists the same under "In QGIS".

The views for places, actions and checks also have one typed column per
configurable field of the app — `f_` and the field's name, e.g. `f_bemerkung`
— made from the field definitions the sync delivered, and following them when
they change: a field gained is a column appended, so a saved QGIS project
keeps working. `SELECT * FROM gis.field_columns` says which column of which
view is which field. A multi-select is its values joined with commas.

The `public` schema holds the synced tables as the browser keeps them. They
are read-only: a write there is refused, since the sync overwrites it. Edit
geometries through the `gis` views; change anything else in
promote-species.app.

- **Editing:** only the geometry. A change to another column, an insert or a
  delete is refused with a message that says where it is made, in
  promote-species.app. QGIS shows an edit at once; `edit_state`
  is `pending` until the agent sent it, `sent` until the server's row arrived,
  `rejected` when the server refused it — then the view shows the server's
  geometry again, and `ps_gis.geometry_edits.message` says why. A refused edit
  stays until it is discarded — from the window, asked about, or from a GIS:
  `DELETE FROM ps_gis.geometry_edits`.
- **A pending edit wins** over the synced row: a change made on the server
  meanwhile does not overwrite local work. The later write wins, as in the web
  app (proposal, §9).
- **One connection underneath.** While a GIS keeps a read open, every other
  client waits — for milliseconds when a layer is drawn, for as long as a
  large attribute table loads. A read nested in another read hangs, as some
  tools and scripts do (proposal, §4).
- **A row that leaves the user's reach goes with the sync.** Deleted on the
  server, moved out of reach, a role revoked — a place deleted in the web
  app, for instance: the service reports it as a `move-out` event, and the
  sync keeps what it needs to act on it, the tags of every row
  (`ps_sync.shape_tags`, `src/shared/syncMoveOuts.ts`, proposal, §4). A row
  left without a tag goes in the sync's next commit, in a tenth of a second
  on the dev stack. A database from before the tags is read anew, once, on
  its first start with this version. A safety net stays on top: projects,
  subprojects and places outside the server's scope are removed by a
  reconciliation, five seconds after the sync has settled and then every ten
  minutes.

- **ArcGIS Pro has not been tested**, and the window says so — in the owner's
  words: it is assumed to work, and whoever owns it is asked to tell whether
  it does or how it fails. The window links the tester's guide, by language;
  that is one of the window's two links out, and the desktop's browser opens
  it.
  What is known is from Esri's documentation (ArcGIS Pro 3.5/3.6): the
  connection is made in the Catalog pane under Databases → New Database
  Connection, as PostgreSQL with the instance `127.0.0.1,55432` and database
  authentication; and Pro 3.6 supports PostgreSQL 18.4, 17.10, 16.14 and
  15.18 with PostGIS 3.6.4. This database reports **PostgreSQL 19.0 with
  PostGIS 3.7** (PGlite 0.6.1) — newer than any version Esri supports — and
  its views are keyed by a UUID. Whether ArcGIS Pro connects all the same,
  lists the layers and edits a geometry is for a test to find out:
  [testing/arcgis-pro_en.md](testing/arcgis-pro_en.md), ten steps for
  someone who knows ArcGIS Pro and nothing of this project (German:
  [arcgis-pro_de.md](testing/arcgis-pro_de.md)). It needs the Windows
  installer (Installers) and a test account. The window's links lead to the
  two files on GitHub, at `main`.

## What it does

1. Sets a PGlite database on disk up the way the browser's first run does
   (`src/agent/database.ts`, the mirrored SQL of `src/shared/sql`).
2. Subscribes the user's shapes in the browser's FK-safe stages, with the same
   patched sync library, and takes the rows that leave them
   (`src/agent/sync.ts`, `src/shared/syncShapes.ts`, `src/shared/syncMoveOuts.ts`).
3. Adds the fixed part of the `gis` schema and `ps_gis` — the outbox
   `ps_gis.geometry_edits`, the trigger function, the read-only guard on every
   synced table (`src/agent/sql/gis-schema.sql`, `src/agent/gis.ts`) — anew on
   every start.
4. Makes the typed views for places, actions and checks — one per project,
   subproject and place level — from the field definitions the sync
   delivered, and brings them in line on every round in which anything they
   depend on changed (`src/agent/fieldViews.ts`).
5. Serves the database through `@electric-sql/pglite-socket`.
6. Every two seconds, sends pending edits to `import_own_geometries` — groups
   of 50, a refused group again row by row — and removes the sent ones whose
   row arrived (`src/agent/edits.ts`).
7. As a safety net, reconciles the scope with the server's `sync_scope` — five
   seconds after the sync has settled, then every ten minutes — and removes
   the projects, subprojects and places outside it (`src/agent/scope.ts`).

**The gate** (`src/agent/gate.ts`) is what makes 2 and 5 go together. PGlite has
one connection, and a statement the agent runs through the JavaScript API does
not go through the socket server's queue: it would run inside whatever
transaction a GIS client has open. Step 0 saw a sync apply fail inside QGIS's
read-only transaction, its rollback destroy QGIS's cursor, and a QGIS edit get
lost with it. So every statement of the agent runs inside a gated transaction:
it waits until no client statement is running and no client transaction is
open, the statements of other clients wait meanwhile — except those of the
connection whose transaction is open — and nothing of a client passes while
the agent's transaction runs. The wait has no timeout: a client that keeps a
transaction open pauses the agent for exactly that long (`gate.waitingSince` in
the status file), where giving up would fail a sync apply.

The status file is `status.json` in the data directory: sync, gate, the last
scope reconciliation, edits and connections.

## Tests

```bash
npm run verify               # both type-checks + the build + the unit tests
npm test                     # the unit tests only
npm run test:desktop         # the shell's check, on the built app — see below
```

They run on in-memory PGlite with the browser's real schema, with real
socket connections for the gate (`test/gate.test.ts`), and — for the rows
that leave a shape — with the real, patched sync library against a stand-in
for the service (`test/moveOuts.test.ts`): **bump
`@electric-sql/pglite-socket` or `@electric-sql/pglite-sync`, or change
`scripts/patch-pglite-sync.mjs` → they have to pass**, the gate and the hooks
work with the packages' internals.

The shell's parts are tested without Electron: the supervisor over an agent
process of the test's, with the clock in the test's hand; the sign-in over a
vault and an auth server of the test's (`test/main/`); the agent's side of
the channel, whose data a directory is, and its database kept in a
directory whose path holds a space (`test/database.test.ts`); the layers,
one per project, subproject and place level — made where rows are, kept
while the app still names them, cut to what each view's ending leaves,
numbered where they read alike, brought in line by a round that asks
first whether anything changed, and offered only where their subproject is
in the working set — the project areas stay, a subproject new in a reduced
project gets no layer, and a round that only dropped views rebuilds the
column list (`test/fieldViews.test.ts`); the working set itself — the list
of a project's subprojects, the choice of whole, some or none, an id of
another project's refused whole, and the answer of a choice
(`test/workingSet.test.ts`); the schema
applied over a database an earlier companion made — as 0.1.1 left one, and
as 0.1.2 left one on empty data —, over one of this companion's own,
which it leaves as it is, and over one without the working set's tables
(`test/gis.test.ts`); the refusal of a shape —
told once, with its table, then nothing again — and what the sync knows
of itself (`test/sync.test.ts`); the report for support, and what it never
holds (`test/diagnostics.test.ts`, `test/main/diagnostics.test.ts`); a
file of kept edits, read strictly — what PostGIS would take without a
word is refused before (`test/keptEdits.test.ts`,
`test/main/keptFile.test.ts`); the entry that starts the companion with
the computer, and which starts count as the system's
(`test/main/startUp.test.ts`); the window's
cards rendered in Node (`test/renderer/`); what an installed companion is
told, and whether a newer one exists (`test/main/installation.test.ts`,
`update.test.ts`, and the asking in `app.test.ts`); the image the tray is
given on a Mac, over stand-ins for Electron's (`test/main/tray.test.ts`);
and what the installers are decided to be, held on the text
(`test/packaging.test.ts`). The whole suite passes under the Node that
Electron brings, as it has to — the agent runs there:

```bash
ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron node_modules/vitest/vitest.mjs run
```

Vitest transforms what it loads, so that run does not say whether the agent's
files are _loadable_ there: they run unbundled, and Electron's Node — 24.23 —
strips TypeScript's types and transforms nothing else. A parameter property
passed every unit test on Node 26, and the agent the shell started died at
parse time, five times over (part 3). `test/agentUnderElectron.test.ts` now
runs the entry as the shell starts it — its one run over an empty directory
(`--inspect-data`) — under Electron's binary, and ESLint refuses a parameter
property and an enum in `src/agent/` by the line.

What ties the companion to the app runs with the repository's tests, without
this package's install: `tests/companionParity.test.ts` (CLAUDE.md, "Desktop
companion"). The auth server's side of the sign-in runs there too:
`tests/desktopSignIn.test.ts`.

Run-throughs against the development stack, by hand:

```bash
npm run test:desktop                                     # the shell as built, on your desktop
python3 scripts/qgis-check.py --port 55432               # the real QGIS, against a running agent
python3 scripts/qgis-browser-check.py --port 55432       # what QGIS picks for each layer, read only
```

The third is the check behind what the window tells a user about QGIS: that
it takes each layer's key by itself. It asks the model of QGIS's Browser
panel for every view of `gis` — the key and the geometry type QGIS puts into
the layer, and whether the layer loads, with the connection's SSL mode left
at its default. Of more than fifty layers it tries the first and the last
five and every fiftieth between them; and it waits for a schema to be
filled, for QGIS shows nothing for seconds while it asks about a database
of more than a thousand views (Open).

The first is Playwright on the real Electron app. It builds first, then
starts the shell over data directories and profiles of its own — every
name with a space in it, as a Mac's has (The shell) —, and plays the
browser's part with requests as the preview user: signed out at first;
signed in, with the agent up and a GIS connected on the port the window
shows; pause and resume; the window closed with the agent still serving;
signed out, the agent ended and the companion gone from the account's
companions on the server; the sign-in kept for the computer, back after a
quit, and gone once it was ended on the server; kept for the session only
where there is no secure place, nothing written; the data of another account
refused, nothing wiped; the data directory held by another agent, and started
anew once it is free; a signed-out shell that ends on the signal a logout
sends. Each test ends the companion it made on the server. It opens the
window on the desktop while it runs.

With `PS_DESKTOP_EXECUTABLE` the same runs are made on a packaged companion
instead of the checkout's Electron — against the same development stack
(Installers).

Part 3 made it eight runs. The first gained what the card of the local data
says — signed in, and signed out with the data still there, removed from
the window — and that the way from QGIS, closed once, stays closed after the
window was loaded anew. The run of another account's data ends by removing
that data from the window, asked about and by whose it is, and by the agent
coming up to date over the empty directory. Two runs are new: a refused
edit, made through a GIS connection, is listed with the server's words, its
geometry copied, and it is discarded only when asked; and a removal with an
edit waiting is asked about, then made, the agent up anew.

Playwright starts Electron with `--password-store=basic`, so that no test
touches the desktop's key store — as it is, every shell would come without
one. The check asks for Electron's own choice instead (`PS_PASSWORD_STORE`,
`src/main/index.ts`): the shells write the key Electron gives them into the
desktop's store, and read nothing of the desktop's own sign-in, which lives
in another profile. Where the desktop has no secret service, the test that
needs one is skipped.

Once, as a person makes it: the shell as `npm run shell` starts it, and a
real Chromium where the default browser opens — the app's sign-in page, the
German consent page, allowed, back on the companion's own address; the
credential in the desktop's KWallet, and the shell back after a quit without
a browser; signed out from the window, ended on the server, the database
kept. That run found three faults the requests had passed over: two in the
auth server's consent page (dev-documentation.md, "The desktop companions'
sign-in") and one in the shell — a signed-out shell did not end on the
signal a logout sends. All three are fixed and have their tests.

The second moves one place and moves it back; both go through the server.

Both ran once more on 7 December 2026, with a layer per subproject, against
an agent of the development stack's preview user, started by hand on a
directory and a port of its own: the run-through in full — the layer it
reads is the largest,
`apflora_migrated_pulsatilla_vulgaris_sub_populations_points` —, and the
browser check over the 22 layers the preview user has, each looked at and
loading. With 1,178 views, in a database of a script's, the browser lists
them in 11 seconds (Connect a GIS).

A third ran for the start over an earlier companion's database (7 December
2026, Installers): the agent of `companion-v0.1.1`, from a worktree at the
tag, signed in as the preview user and synced into a directory of a
script's, and was stopped; the agent of this checkout opened the same
directory — the layers of 0.1.1 dropped, a subproject's made, listening 2.3
seconds after the start —, and the browser check passed over its 22 layers.
The owner's own database was opened too, as a copy and with counts printed
only: the first round took 141 ms there, for that directory holds five
subprojects. With 586 species and 1,177 layers, in a database of a script's
— made by the 0.1.1 code itself —, the first round takes 2.5 seconds on a
disk.

The shell's check passed too, ten of ten, on the build with the fix — after
eight of ten had timed out at "Syncing — 0 of 7 stages" for want of the
development stack's sync proxy (`npm run caddy:proxy`), which nothing starts
for the check. Since, the check does not start where the stack does not
answer: before anything is launched it asks the auth server, PostgREST and
the sync proxy, and names each that does not answer, with how it is started
(`test/desktop/setup.ts`, the configuration's `globalSetup`). Seen with the
proxy down — it names only the proxy, in a second — and with it up.

With `PS_DESKTOP_EXECUTABLE`, the same ten runs were made on the app the
0.1.3 deb unpacks: ten of ten (Installers).

Phase C made it fourteen runs (8 December 2026). Four are new: the waiting
edits kept in a file — the desktop's two dialogs replaced by answers of the
check's — and brought back once the data was removed, pending again and
sent; a start by the system, signed out, which shows its window at once; a
start by the system, signed in, which works on without a window — open
from the tray —; and the switch, on an installed companion alone: the entry
is as a desktop reads it, honours `Hidden=true` written into it, and is
gone once the switch is off. Every shell the check starts gets an
`XDG_CONFIG_HOME` of its own, so no run touches a desktop's autostart
entries. The runs found two faults in the window, each fixed with a unit
test: a choice's sentence was never shown — the one that says how many
edits were kept, and where, was returned and dropped —, and the switch's
checkbox waited for the main process's answer, which undid a click's check
for a moment. From the checkout: thirteen pass, and the switch's run is
skipped, for it needs an installed companion. On a deb of this code, built
here and unpacked: fourteen of fourteen — and on the published
`companion-v0.1.4`'s extracted app, the same. The whole suite — 37 files,
500 tests — passes under Electron's Node too.

By hand the same day, each against an agent or a shell of a script's own,
over a directory and a port of its own:

- the refusal: a stand-in of a script's, asked by an agent of its own,
  answered 403 to one table and passed the rest on to the development
  stack's proxy. One line in the agent's log, one ask of the refused table
  in six minutes and a half, and the status saying `refused` with the
  table's name;
- the real QGIS, against an agent synced up to date first: every check
  passed — it reads, moves a place, the server's row arrives, and it moves
  the place back —, and after it the sync is up to date with no error and
  no edit waiting;
- the packaged companion, started as its entry starts it, over directories
  of a script's — `XDG_CONFIG_HOME` and `XDG_DATA_HOME` on scratch, so that
  neither its entry nor its data could be the owner's; `--hidden`, signed
  out —: its window is there; turned on from the window, the switch writes
  an entry that `desktop-file-validate` accepts, and turned off, the entry
  is gone. Signed in and started by the system was run by the check alone,
  for a sign-in opens the browser of whoever sits at the machine;
- ending an agent: six agents of six, started by hand against the
  development stack, ended on SIGTERM in about a second, each logging
  "shutting down" — SIGTERM to the agent itself. Such an agent has started
  itself again as a child (Run), and the process a script holds only waits
  for it: the scripts of this day did so three times before they were
  right, and the agents stayed on the port — seen in the list of processes
  at the end, and ended by hand.

The working set made it fifteen runs (8 December 2026). The new one picks in
the real window the project with the most layers among those with more than
one subproject, opens the picker under its line — every subproject ticked
—, keeps one that has a layer and sees the notice, the line's `1 of 3 in
the GIS`, and a GIS's views fewer; pastes every name, one in capitals with
space about, and a name that is none, and sees the one said back; takes the
choice down to none; searches for what is not there and for what is;
cancels, and nothing changed; restarts the agent, and the choice is where
the data is; chooses all, which makes the project whole, and a GIS sees
every view again. The run found three faults, each fixed. The first project
with more than one subproject has no layer on the development stack's data,
and the error of a connection left open hid the reason — the run picks its
project from the registry now, and ends what it opens in a `finally`.
`gis.field_columns`, a view without a geometry, was counted as a layer. And
a race in the window: reopened, the picker was mounted at once over the
list of the time before, and where the fresh list came before the "reading"
step was drawn, it kept the old draft — three ticked where the agent said
one. The list is cleared in the click that opens the picker now, with a
unit test. Seen in a screenshot too: the button stood on projects with one
subproject. From the checkout: fourteen of fifteen pass, the new run alone
in 23 seconds — the switch's run is skipped there, for it needs an
installed companion. On a deb of this code, built here and unpacked into a
directory of its own: fifteen of fifteen, in 4.3 minutes.
On the published `companion-v0.1.5`'s extracted app, the owner's companion
running beside it: fourteen of fifteen. The fifteenth, the run of the kept
edits, failed with `ECONNREFUSED`: it connected to the port the agent had
before the local data was removed, and the agent starts anew over the empty
directory then — with the port it remembered gone, and the default taken by
the owner's companion, it takes a port of its own. The test reads the port
of the window again since, and passed on a second run. Where the default
port is free, as on a machine without another companion, the agent takes it
again after a removal.

By hand for it, the same day, against an agent of a script's own on port
55496 over a directory of a scratch's, against the development stack — the
preview user's 36 projects, 55 subprojects and 1,611 places;
`apflora_migrated` with three subprojects and six layers:

- the choice written by a client: two `INSERT`s through psql into
  `ps_gis.reduced_projects` and `ps_gis.chosen_subprojects`, nothing told
  to the agent. Its next round, a second later, dropped the four views of
  the subprojects not chosen — 22 views in `gis` before, 18 after; the
  registry 20 before, 16 after; the project areas stayed — and logged the
  four names. Two `DELETE`s made the project whole, and the round after
  made the four views, two seconds later;
- the real QGIS on the reduced set: every check passed — it read the layer
  kept, 780 features with their geometry; moved a place, and the server's
  row arrived in 3.4 seconds; moved it back —, and its browser listed 17
  layers of `gis` where it lists 21 with the project whole. Whole again,
  every check passed too. Afterwards the sync is up to date, with no error
  and no edit waiting. The subproject kept is the one whose layer has the
  most rows — the layer the check reads while the project is whole. With
  another kept, the check read a layer whose rows lie at the two ends of
  its extent, and its spatial filter — which expects rows about the middle
  — found none, while that layer's read passed. That is the data's shape
  and the check's assumption, not the reduction's;
- the agent's own functions on the data the agent synced, with no agent
  serving: the project's three subprojects listed in 5 ms; a choice — four
  views dropped — in 106 ms; the project whole again in 84 ms; reduced
  once more in 68 ms;
- a database `companion-v0.1.4` made — its agent from a worktree at the
  tag, over a directory of a scratch's, on another port; 22 views, 20
  layers —. This checkout's one run over the directory, with no agent
  serving, answers every project whole and adds no schema: asked afterwards
  by opening the database and closing it, the working set's two tables are
  not there. This checkout's agent over it logs `schema: exists`, listens
  2.1 seconds after the start, has the two tables, and moves no layer. A
  choice written by a client is followed by its round, the real QGIS passes
  on the reduced set, and whole again brings the 22 views back.

At the owner's scale, in a database of a script's — in memory, 586
subprojects with names made up, two levels and four places on each, 2,344
places —, through the agent's own functions and served to the real QGIS's
browser on a port of a script's own (8 December 2026, on a quiet machine):

- every subproject in the GIS: the first round makes 1,177 views in 2.3 to
  2.8 seconds, a round where nothing changed takes 6 to 11 ms, the picker's
  list of the 586 names 9 to 15 ms, the overview 30 to 43 ms — and the
  browser lists the 1,178 layers about 12 seconds after the connection
  opened (12 and 14 seconds in two runs; 11 on 7 December);
- 20 chosen: 44 layers remain. The choice takes 0.8 seconds — 1,134 views
  dropped, in the choice's own transaction —, the project whole again 2.2
  seconds, reduced once more 0.8 seconds; a round where nothing changed
  6 ms, the overview 9 ms; and the browser has the 44 layers a second
  after the connection's schemas came, before its first look.

## Layout

```text
src/agent/     the agent — main.ts is the entry point; protocol.ts and control.ts speak to the shell;
               overview.ts reads what a data directory holds, localData.ts inspects and removes it,
               diagnostics.ts reads what the sync committed,
               keptEdits.ts lists the waiting edits for a file and reads one,
               workingSet.ts is the working set: a project's subprojects chosen
src/main/      the Electron main process: the supervisor, the identity, the vault, the tray, the window, the log, the bridge;
               dataRemoval.ts starts the agent's one run over the data directory; state.ts puts the agent's state into words, and decides the language once per process;
               keptFile.ts writes and reads the file of kept edits,
               diagnostics.ts writes the report for support,
               startUp.ts is the start with the computer
src/renderer/  the window (React, plain CSS); texts.ts has every word in English, texts.de.ts, texts.fr.ts and texts.it.ts the same in full; remember.ts the one thing the window keeps between its starts;
               SubprojectPicker.tsx the working set's picker
src/shared/    generated: the files `npm run sync-sql` mirrors here. Never edited by hand
build/         the icons, from the application's rose (scripts/icons.py); the desktop entry a checkout puts
               where the desktop looks; electron-builder.yml — the installers (Installers)
release/       what `npm run dist` makes — not committed
scripts/       desktopEntry.mjs puts a checkout's desktop entry where the desktop looks;
               refreshUpdateMetadata.mjs writes the update metadata of a signed installer (Installers)
test/          the unit tests; test/desktop the shell's check
testing/       the ArcGIS Pro tester's guide, in English and in German
```

The agent imports from `src/shared/` only, never from the web app; a shared
file imports nothing but shared files and types (ESLint enforces both, and so
does the parity test). The main process takes from the agent its protocol and
the certificate of the dev stack only, and no database package; the window
imports React and nothing else, no Node, no Electron, and takes from the main
process the state in words and the bridge (the same two hold it).

## Open

- The tray was seen on one desktop only (KDE Plasma): on one without a host
  for it closing the window quits, by design — not seen.
- Chromium's sandbox off in a checkout (above). An installed companion
  starts with it on: the deb's, installed by the owner on Linux, works —
  which says so, for Electron does not start without a working sandbox. Its
  script found user namespaces working there and left the helper without
  setuid; the AppArmor profile is in place. The dmg's and the exe's started
  on the owner's Mac and on Windows; the rpm was installed by nobody.
- The real browser was Chromium, driven by a script. The owner's hand: the
  installed companion on Linux "works fine" (what was clicked was not
  noted); on macOS and on Windows the way with Google came, before the web
  app's deploy, to the app's sign-in page and no further, and since the
  deploy to "signed in" — then no agent ("Installed by hand", below).
  Firefox and Safari by a script, and the whole way on Windows — the agent
  up, a GIS connected —, are still to see. On macOS, with
  `companion-v0.1.3`: "works fine", the owner's words; whether a GIS was
  connected is not said.
- Removing the local database from the window is built, and was run by the
  shell's check; not yet by a person's hand, with a GIS connected while it
  happens.
- The window's languages: German, English, French and Italian are spoken
  (The shell), and the German, French and Italian words — the translations
  of the owner's three paragraphs included — were written for this step and
  are the owner's to read. The desktop's language was read by
  `app.getLocale()` on Linux only; macOS and Windows follow with an
  install on each.
- The window's QGIS steps were checked against QGIS's code, not its dialogs:
  to walk them once in QGIS's window as written is still to do.
- ArcGIS Pro: not tried (`testing/arcgis-pro_en.md` is the guide for
  whoever does).
- The sign-in's hardening, with the hardening on clean machines: sleep and
  wake, a proxy, and
  a desktop whose secret service Electron does not find — `npm run shell --
--password-store=<name>` names it.
- A column name that outlives a renamed field (proposal, §5): the column
  follows the field's name.
- A `sent` edit whose row never arrives stays `sent`; the status shows it.
- Fifteen client warnings about a 409 without a shape-handle header came in
  one run, while other clients subscribed to the same shapes; not investigated.
- **Installed by hand (7 December 2026, the owner) — on all three
  systems.** Linux: the deb built here, 0.0.1, with the package manager —
  "works fine". Read off the machine: the link `/usr/bin/ps-gis-companion`
  through alternatives, the desktop entry, and the AppArmor profile at
  `/etc/apparmor.d/ps-gis-companion`; updated to the published 0.1.0 the
  same day. macOS: the dmg installed after the quarantine was lifted by a
  command (Installers). Windows: the exe installed. On macOS and on
  Windows the sign-in with Google ended in `Invalid callbackURL` — the web
  app's doing, fixed and deployed as 0.1.200 the same day, and seen in a
  real Chromium on production as far as the providers' pages. Since, by
  the owner's hand on both: signed in with Google. And then no agent. The
  Mac's log: `ENOENT: no such file or directory`,
  `mkdir '/Users/…/Library/Application%20Support/ps-companion/data'` — the
  agent handed PGlite its data directory as a `file://` address, and PGlite
  takes the seven characters off without decoding, so the space in
  "Application Support" stayed `%20` (The shell). The path on this Linux
  machine has no space, nor had any directory a check made. On Windows the
  log ends with the sign-in; by the code the same line gives `\C:\…`
  there — whether that is all that stops the agent on Windows is to see
  with the release.
  Fixed the same day, with two checks that would have met it (Tests): the
  package's suite, seen failing with the address form put back, and the
  shell's check, whose every directory holds a space now — seen failing
  the same way, by the window's own words on this desktop, with the
  released line put back. With the fix, all ten runs pass. Found on the
  way: the check still said the companion was 0.0.1 — its pin went stale
  with the release, for no workflow runs it; it reads the package's
  version since. `companion-v0.1.1` carries it (Installers). With
  `companion-v0.1.3`, the evening of the same day, by the owner's hand: on
  Linux over the data of before — read off this machine: installed at
  22:38, the agent listening 1.9 seconds after the start, 0.1.1's layers
  dropped and a subproject's made —, and on the Mac: "works fine on Linux
  and Mac". Still to do: the agent up by the owner's hand on Windows since.
- **Signing and notarization**: the installer for macOS is signed,
  notarized and stapled from `companion-v0.1.12` on (Installers), seen as
  the workflow's checks see it — on GitHub, and by hand on the Mac. Seen
  by the owner's hand on the Mac in the night of 20 December 2026: the
  release's image downloaded, installed, and it "works fine". Not seen
  yet: the kept sign-in after the signer changed, and the start with the
  computer on macOS. Gatekeeper's the owner met on 7
  December 2026, on the unsigned dmg: no visual way found on the Mac, the
  quarantine lifted by a command; SmartScreen's waits for the first install
  on Windows. Windows stays unsigned for now (the owner, 15 December 2026),
  and until the app has launched and the companion is in regular use (the
  owner, 21 December 2026; dev-documentation.md, chapter 26).
- **A newer companion**: with `companion-v0.1.0` published, the main
  process's own check — its module, run by a script here — was run against
  the repository's real releases: it finds nothing newer for 0.1.0, and for
  an older companion the release's page on Linux, the dmg on Apple Silicon
  and the exe on Windows on x64. The window's line was not seen by anyone
  yet: it was there to see on the owner's Linux while 0.0.1 was installed
  and 0.1.0 published, until the update to 0.1.0. With `companion-v0.1.1`
  published, the installed 0.1.0 companions say so at their next ask: seen
  by the owner on macOS the same day ("it tells me of new download"); on
  Windows and on Linux still to see. With `companion-v0.1.2` published,
  the installed 0.1.1 companions say so at their next ask — on no system
  seen yet. With `companion-v0.1.3` published, the owner updated Linux and
  the Mac the same evening; whether the window's line said so first is not
  said. With `companion-v0.1.4` published, the installed 0.1.3 companions
  say so at their next ask — on no system seen yet. With
  `companion-v0.1.5` published, the installed 0.1.4 companions do — seen
  by nobody yet.
- **The tray on macOS**: its image is the menu bar's size since 7 December
  2026 — by the owner's eye too large with `companion-v0.1.1`, nearly three
  times the bar's height (The shell). Made here under Electron and looked
  at in the pictures it gives; `companion-v0.1.2` carries it; by the
  owner's eye with `companion-v0.1.3`, the same evening: "good now".
- **A layer per subproject**: made on 7 December 2026, by the owner's word
  from Windows — `apflora_migrated_populations` was offered, one layer for
  every species (Connect a GIS); `companion-v0.1.2` carries it. Measured
  here with 586 subprojects and 32,000 places, in a database of a script's;
  the real QGIS's browser lists the 1,178 views such a database has — in
  11 seconds, every layer looked at loading —, against a database of a
  script's too. By the owner's hand with `companion-v0.1.3`, on Linux and
  on the Mac: "works fine" — with what those machines' data hold; on this
  Linux machine's, five subprojects. With every species of
  `apflora_migrated` — more than a thousand in the browser's list, which
  has no way to look for one: whether that needs a search, the owner's use
  will say —, still to see.
- **The working set** (The shell) is the answer to that list, built on
  8 December 2026 after `companion-v0.1.4` and released the same day, as
  `companion-v0.1.5`. Seen on Linux
  by the shell's check, in the real window, and by hand with an agent of a
  script's — the choice written by a client, the real QGIS reading and
  editing on the reduced set, its browser listing fewer. Not seen: on macOS
  and on Windows; by a person's hand with six hundred species; a QGIS
  project saved with the layers of a subproject chosen away, and chosen
  again. The German, French and Italian words of the picker are the owner's
  to read.
- **Phase C, the companion's side** (proposal, §12 C; Status): built on
  8 December 2026 and released the same day, as `companion-v0.1.4`;
  installed by nobody yet. Not seen by a person: the switch and the start
  by the system on macOS and on Windows — there the login item is
  Electron's, and on macOS it may silently not take while the app is
  unsigned, as its documentation says; on Linux both were run by the check
  and by hand. The two dialogs — where
  a file of kept edits is written, and which one is brought back — were
  played by the check, the desktop's answers replaced. An uninstall leaves
  the Linux autostart entry and the Windows login item: the installers
  have no hook for it. The refusal was run by hand on the agent's side
  alone, against a stand-in of a script's; the badge "Update needed" is
  rendered by the unit tests, and was not seen in a window against a real
  refusal.
- **The narrowing of the download** (proposal, §8) is not built, and not
  asked for now: by the owner's word (8 December 2026) the download is fast
  enough, and what a topos manager needed was fewer subprojects in the GIS —
  the working set. What a narrowing would take is written down in the
  proposal, for if it is wanted after all: a selection kept on the server
  and a device's claim in the token, narrowed shape definitions built in the
  backend, the companion taking them from the server instead of the
  repository's mirror, SQL by hand on production and a deploy of the
  backend. What it would buy is to be measured first.
- **The docs page and the tile** (Installers): on the home page since the
  web app's 0.1.201, with `companion-v0.1.5` the first regular release — their
  links go through `releases/latest/download/<file>`, which answers since.
  The
  page's line on what is downloaded names the working set, in the four
  languages. Its fourth step departs from the proposal's outline (§14): no
  choosing of projects for the download. Seen in a real browser by a
  script's screenshots — the home page's tile and the page, on a desktop's
  width and on a phone's, in German and in English; the words of page, tile
  and window in German, French and Italian are the owner's to read.
- **What ships**: Electron with every language it comes with; the packages
  under Apache-2.0 and MIT, and PostGIS under GPL-2.0-or-later, inside
  `@electric-sql/pglite-postgis` — for the owner to look at before a
  public release. The packaging tool itself, `electron-builder`, does not
  ship: it warns of the asar left out (on purpose — the agent's Node reads
  none), and brings a dozen advisories of its own, in what it needs to
  build.
- Reading `src/shared/sql` from disk at run time: an installer ships the
  files beside the agent, as the script had them.
