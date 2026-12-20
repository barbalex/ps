# Geometrien mit dem eigenen GIS bearbeiten

_Zuletzt aktualisiert am 21.12.2026_

---

Der **PS GIS companion** hält eine Kopie deiner Daten von promote-species.app als PostGIS-Datenbank auf deinem Computer – laufend synchronisiert. QGIS oder ein anderes GIS verbindet sich mit dieser Datenbank. So bearbeitest du die Geometrien deiner Orte, Kontrollen und Massnahmen direkt im GIS, mit deinen Rollen und Rechten. Jede Änderung sendet der Begleiter an promote-species.app.

Das Programm gibt es für Windows, macOS und Linux. Es braucht weder einen Container noch einen Datenbankserver.

## Herunterladen

| System                               | Datei                                                                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Windows (x64)                        | [ps-gis-companion-win-x64.exe](https://github.com/barbalex/ps/releases/latest/download/ps-gis-companion-win-x64.exe)           |
| macOS auf Apple Silicon, ab macOS 13 | [ps-gis-companion-mac-arm64.dmg](https://github.com/barbalex/ps/releases/latest/download/ps-gis-companion-mac-arm64.dmg)       |
| Debian und Ubuntu (x64)              | [ps-gis-companion-linux-amd64.deb](https://github.com/barbalex/ps/releases/latest/download/ps-gis-companion-linux-amd64.deb)   |
| Fedora und openSUSE (x64)            | [ps-gis-companion-linux-x86_64.rpm](https://github.com/barbalex/ps/releases/latest/download/ps-gis-companion-linux-x86_64.rpm) |

Die Links führen immer zur aktuellen Version. Für Macs mit Intel-Prozessor gibt es kein Installationsprogramm. Ältere Versionen und die Prüfsummen aller Dateien (`SHA256SUMS`) stehen auf der [Seite der Veröffentlichungen](https://github.com/barbalex/ps/releases).

Mehr zur Signatur steht in der [Code-Signatur-Richtlinie](/docs/code-signing-policy).

Der Begleiter informiert dich, wenn es eine neue Version gibt: unten in seinem Fenster, mit dem Link zum Download.

## Installieren

- **Windows:** Das Installationsprogramm ausführen. Es installiert den Begleiter für dein Benutzerkonto, ohne Administratorrechte. Solange der Begleiter nicht signiert ist, warnt Windows (SmartScreen): Unter **Weitere Informationen** kannst du ihn trotzdem ausführen.
- **macOS:** Das Disk-Image öffnen und «PS GIS companion» in den Ordner «Programme» ziehen. Seit der Version 0.1.12 ist das Installationsprogramm signiert und von Apple notarisiert, und macOS öffnet den Begleiter ohne Warnung. Ältere Versionen sind nicht signiert: Bei ihnen verweigert macOS das erste Öffnen, und in den Systemeinstellungen, unter **Datenschutz & Sicherheit**, kannst du **Trotzdem öffnen** wählen. macOS kann nach dem Passwort deines Schlüsselbunds fragen, wenn der Begleiter deine Anmeldung darin ablegt.
- **Linux:** Das deb (Debian, Ubuntu) oder das rpm (Fedora, openSUSE) installieren. Beide fragen einmal nach dem Administratorpasswort, weil ihr Installationsskript die Sandbox von Chromium einrichtet. Danach startest du «PS GIS companion» aus dem Anwendungsmenü.

## Anmelden

1. Den Begleiter starten. Im Fenster **Anmelden** wählen.
2. Im Browser erscheint promote-species.app: Dort meldest du dich an und erlaubst den Begleiter.
3. Der Begleiter lädt deine Daten herunter. Im Fenster steht, wie weit es ist – **Synchronisiert — 3 von 7 Schritten** –, und wenn die Kopie aktuell ist: **Aktuell**.

Wie lange der erste Download dauert, hängt von der Menge deiner Daten ab. Danach hält der Begleiter die Kopie laufend auf dem neuesten Stand.

Die Anmeldung bleibt auf diesem Computer, wo das System einen sicheren Ort dafür hat. In den Einstellungen von promote-species.app siehst du die Begleiter deines Kontos und kannst ihre Anmeldung beenden.

**Mit dem Computer starten:** Unter den Schaltflächen des Fensters kannst du einschalten, dass der Begleiter bei jeder Anmeldung am Computer startet und im Hintergrund synchronisiert. Sein Fenster bleibt dabei zu; über das Symbol des Begleiters öffnest du es.

Der Begleiter lädt alle Projekte herunter, die deine Benutzer-Rollen erlauben. Welche Teilprojekte eines Projekts dein GIS anbietet, bestimmst du: im Fenster unter **Lokale Daten** mit **Teilprojekte wählen…** unter einem Projekt — in apflora die Arten, mit denen du arbeitest. Die Layer der andern Teilprojekte verschwinden aus dem GIS; ihre Daten bleiben.

## QGIS verbinden

Möchtest du statt einer Karte ein Diagramm für den Jahresbericht erstellen? Siehe [Daten mit deinem Lieblingswerkzeug auswerten](/docs/spreadsheet-analysis).

1. Im Fenster des Begleiters stehen unter **Verbindungen** die Werte der Datenbank: Host, Port, Datenbank, Benutzer und Passwort. **Verbindungsstring kopieren** gibt sie als eine einzige Zeichenfolge, für Programme, die sie so erwarten.
2. In QGIS: **Layer ▸ Layer hinzufügen ▸ PostGIS-Layer hinzufügen…**, dann **Neu**. Einen Namen geben, Host, Port und Datenbank eintragen, unter **Authentifizierung** im Reiter **Basic** Benutzername und Kennwort – und bei beiden **Speichern** ankreuzen, sonst fragt QGIS bei jedem Start. **Verbindung testen**, dann **OK**.
3. **Verbinden**, das Schema `gis` öffnen, die Layer ankreuzen, **Hinzufügen**.

Das Fenster des Begleiters zeigt unter **In QGIS** dieselben Schritte mit jedem Feld von QGIS' Verbindungsfenster und nennt jeden Layer der Datenbank mit seinem Schlüssel.

Im Schema `gis` gibt es pro Projekt, Teilprojekt und Ortsebene für Orte, Massnahmen und Kontrollen jeweils bis zu drei Layer: einen für Punkte, einen für Linien und einen für Polygone. Du siehst nur Layer für Geometrietypen, die in den Daten vorkommen. Die Projektflächen findest du separat. QGIS wählt den Schlüssel eines Layers von selbst; wo es einen Primärschlüssel verlangt, ist es der, den das Fenster des Begleiters neben dem Layer nennt.

Getestet ist QGIS 3.40. ArcGIS Pro konnte mangels Lizenzen nicht getestet werden. Ein [Leitfaden zum Test mit ArcGIS Pro](https://github.com/barbalex/ps/blob/main/companion/testing/arcgis-pro_de.md) führt in zehn Schritten hindurch.

## Geometrien als Dateien austauschen

Du kannst auch in deinem eigenen GIS arbeiten, ohne es mit dem Begleiter zu verbinden. Öffne in promote-species.app das gewünschte Projekt, Teilprojekt oder den Ort und wähle im Kopf **Geometrien der untergeordneten Tabellen importieren oder exportieren**. Wähle eine aktivierte Tabelle oder Ansicht und exportiere sie als **GeoPackage**. Der Export enthält die passenden Datensätze, die bereits eine Geometrie haben, samt UUIDs und Attributen.

Öffne das GeoPackage in deinem GIS, bearbeite die Geometrien und exportiere den bearbeiteten Layer wieder als GeoPackage. Wähle danach in promote-species.app für dieselbe Tabelle oder Ansicht **Geometrien importieren** und lade die Datei hoch. Behalte das ursprüngliche UUID-Feld: Es ordnet jedes Objekt dem passenden Datensatz zu. Der Import prüft, ob alle UUIDs zum gewählten Bereich gehören, und ändert nur Geometrien, keine anderen Attribute. Du brauchst eine Internetverbindung und Schreibrechte für die betroffenen Objekte.

Der gewählte Bereich und ein gespeicherter Filter einer Ansicht gelten für Export und Import. Temporäre Listen- und Kartenfilter gelten nicht. Unterstützte Formate und das Verhalten beim Hinzufügen oder Ersetzen sind unter [Karten und Datenaustausch](/docs/configuration) beschrieben.

## Was du bearbeiten kannst – und was nicht

- **Nur Geometrien.** Im GIS bearbeitest du die Geometrie von Orten, Massnahmen und Kontrollen. Alles andere änderst du in promote-species.app: Zeilen erstellen und löschen, andere Felder bearbeiten. Ein Schreiben an einem anderen Feld verweigert die Datenbank und sagt, wo es hingehört.
- **Was deine Benutzer-Rollen erlauben.** Was du in promote-species.app sehen und bearbeiten darfst, gilt in der Datenbank genauso. Eine Änderung, die der Server ablehnt, steht im Fenster unter **Änderungen** mit den Worten des Servers – etwa wenn dir die Rolle zum Bearbeiten fehlt. Dort kannst du sie verwerfen.
- **Die letzte Änderung gewinnt.** Wird dieselbe Geometrie im Begleiter und in der App geändert, bleibt diejenige erhalten, welche zuletzt beim Server ankommt.
- **Eine Kopie bleibt, bis du sie entfernst.** Was in promote-species.app gelöscht wird oder aus deiner Reichweite verschwindet (wenn deine Benutzer-Rollen eingeschränkt werden), entfernt der Begleiter von selbst. Ein ausgeschalteter Computer behält seinen Stand bis zur nächsten Synchronisation. Die Kopie auf diesem Computer entfernst du im Fenster unter **Lokale Daten**; Änderungen, die noch warten, kannst du vorher in einer Datei behalten.

## Wenn es nicht geht

- **Aktualisierung nötig** steht rot im Fenster: Begleiter und Server sind nicht auf demselben Stand. Lade die aktuelle Version herunter und installiere sie über die alte. Noch nicht synchronisierte Daten-Änderungen bleiben erhalten.
- **QGIS verbindet sich nicht:** Läuft der Begleiter – **Aktuell**, **Holt auf** oder **Pausiert**? Ist er beendet, ist die Datenbank nicht erreichbar. Stelle sicher, dass Port und Passwort den im Fenster angezeigten Werten entsprechen.
- **Der Begleiter startet nicht, weil ein anderer dasselbe Datenverzeichnis benützt:** Das Fenster sagt es und startet von selbst neu, sobald es frei ist.
- **Diagnose für den Support:** Unten im Fenster kopiert **Diagnose für den Support kopieren** einen Bericht in die Zwischenablage: Versionen, den Zustand der Synchronisation und das Ende des Logs. Darin steht kein Token, keine Geometrie und keine Zeile deiner Daten.
- Sonst: [Rückmeldungen und Fehler](/docs/issues).

## Was getestet ist

Getestet ist der Begleiter mit QGIS 3.40 auf Linux. Von Hand geprüft ist er auf Linux und macOS; auf Windows ist die Anmeldung geprüft. Nicht mit einem GIS geprüft sind Windows und ArcGIS Pro.
