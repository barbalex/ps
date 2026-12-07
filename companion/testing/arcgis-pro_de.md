# ArcGIS Pro gegen den GIS-Begleiter — ein Test in zehn Schritten

**Für dich, wenn du es ausprobierst.** Du musst ArcGIS Pro kennen; von diesem
Projekt musst du nichts kennen. Es dauert etwa eine halbe Stunde. Notiere bei
jedem Schritt, was du siehst — einen Screenshot und den genauen Wortlaut
jeder Meldung — und schick uns am Ende alles.

> **Stand dieser Seite.** Geschrieben am 5. Dezember 2026, bevor der
> Begleiter einen Installer für Windows hatte. Die zwei Dinge unter «Das
> bekommst du von uns» und der Ort der Logdatei werden ergänzt, sobald es ihn
> gibt.

## Was du testest

promote-species.app ist eine Webanwendung für den Naturschutz: Projekte mit
Orten, Aktionen und Kontrollen. Der **GIS-Begleiter** ist ein kleines Programm
für deinen Computer. Es hält eine Kopie deiner Daten aus der App in einer
Datenbank auf deinem Computer von selbst auf dem neuesten Stand. Ein
GIS-Programm kann sich mit dieser Datenbank verbinden. Du siehst deine Orte,
Aktionen, Kontrollen und Projektgebiete als Layer und kannst ihre Geometrie
verschieben oder neu zeichnen. Jede Änderung geht zurück in die App.

Mit QGIS funktioniert das. **Ob es mit ArcGIS Pro funktioniert, findet dieser
Test heraus.**

## Was du brauchst

- Windows. ArcGIS Pro läuft nur unter Windows.
- ArcGIS Pro. Notiere die Version: _Project → About_.
- Den Installer des Begleiters für Windows. **Den bekommst du von uns.**
- Ein Testkonto für promote-species.app mit ein paar Projekten und Orten.
  **Das bekommst du von uns.**
- Etwa 30 Minuten.

## Was wir schon wissen — und was nicht

- Die Datenbank des Begleiters gibt sich als **PostgreSQL 19.0 mit PostGIS
  3.7** aus.
- Esri unterstützt mit ArcGIS Pro 3.6 (Dezember 2026): **PostgreSQL 18.4,
  17.10, 16.14 und 15.18**, jeweils mit PostGIS 3.6.4. Unsere Version ist
  neuer als alle diese.
- ArcGIS Pro kann die Verbindung also verweigern, warnen — oder trotzdem
  funktionieren. **Das ist das Erste, was wir wissen wollen.**
- Wir wissen auch nicht, ob ArcGIS Pro unsere Layer zeigt, ob es ihren
  Schlüssel akzeptiert und ob eine Änderung in der App ankommt. Das finden
  die Schritte 4 bis 9 heraus.

## Die zehn Schritte

### 1. Begleiter starten

Installiere ihn und starte ihn. Das Fenster des Begleiters spricht die Sprache
deines Computers; heisst es bei dir Englisch, heissen die Zeichen unten anders:
**Sign in** für **Anmelden**, **Up to date** für **Aktuell**, **Connections** für
**Verbindungen**, **Edits** für **Änderungen**.

Klicke auf **Anmelden**. Der Browser öffnet sich: Melde dich mit dem Testkonto
an und erlaube es. Warte im Fenster des Begleiters, bis oben **Aktuell** steht.

_Notiere:_ wie lange der erste Download gedauert hat, und alles andere, was
das Fenster gesagt hat.

### 2. Verbindung notieren

Notiere in der Karte **Verbindungen** den **Port** (zum Beispiel `55432`). Der
Rest ist immer gleich: Host `127.0.0.1`, Datenbank `postgres`, Benutzer
`postgres`, Passwort `postgres`.

### 3. In ArcGIS Pro verbinden

Öffne ArcGIS Pro mit einem neuen, leeren Projekt. Klicke im Bereich
**Catalog** mit der rechten Maustaste auf **Databases** →
**New Database Connection**:

| Feld                        | Was du eingibst                                              |
| --------------------------- | ------------------------------------------------------------ |
| Database Platform           | PostgreSQL                                                   |
| Instance                    | `127.0.0.1,55432` — der Port aus Schritt 2, nach einem Komma |
| Authentication Type         | Database authentication                                      |
| User name                   | `postgres`                                                   |
| Password                    | `postgres`                                                   |
| Save user name and password | angekreuzt                                                   |
| Database                    | `postgres`                                                   |
| Connection File Name        | ein beliebiger Name                                          |

Klicke auf **Validate**, dann auf **OK**.

_Notiere:_ ob Validate erfolgreich war. Jede Meldung Wort für Wort, mit
Screenshot.

### 4. Layer suchen

Klappe im Catalog-Bereich die neue Verbindung aus. Gibt es ein Schema namens
`gis`? Es enthält einen Layer pro Projekt, Teilprojekt und Ort-Stufe, benannt
wie die App sie nennt — das Projekt, dann das Teilprojekt, dann die Stufe,
dann die Form —, und die Projektgebiete: zum Beispiel
`apflora_migrated_pulsatilla_vulgaris_sub_populations_points` oder
`projects`. In apflora ist ein Teilprojekt eine Art, mit eigenen Layern;
eine Datenbank mit vielen Arten hat über tausend Layer, und ein GIS braucht
einige Sekunden, um sie aufzulisten. Das Fenster des Begleiters listet die
Layer deiner Datenbank unter **In QGIS**, jeden mit seinem Schlüssel.

_Notiere:_ ob das die Layer sind, die du siehst. Wenn nicht: was du stattdessen
siehst. Einen Screenshot der ausgeklappten Verbindung.

### 5. Einen Layer auf die Karte

Ziehe einen Layer mit Orten auf die Karte: einen, dessen Name auf `_points`
endet.

_Notiere:_ Hat sich ein Dialog geöffnet? Welcher, und was hat er gefragt?
Wenn nach einem eindeutigen Bezeichner oder einer ObjectID gefragt wird:
wähle den Schlüssel, den das Fenster neben dem Layer nennt — bei Orten
`place_id`. Wurde der Layer mit seinen Punkten gezeichnet? Einen Screenshot.

### 6. Die übrigen Layer-Arten

Ebenso mit `projects` (Schlüssel `project_id`) und mit einem Layer, in dessen
Name `_actions_` steht (Schlüssel `action_id`) oder `_checks_` (Schlüssel
`check_id`), wo deine Datenbank einen hat.

_Notiere:_ für jeden: hinzugefügt oder nicht, und mit welchem Dialog.

### 7. Eine Geometrie ändern

Wähle einen Ort aus, beginne zu bearbeiten (_Edit → Modify_), verschiebe ihn
ein wenig und speichere.

_Notiere:_ Konntest du überhaupt bearbeiten? Wenn nicht, die genaue Meldung.

### 8. Den Begleiter ansehen

Sieh ein paar Sekunden nach dem Speichern im Fenster des Begleiters die Karte
**Änderungen** an.

_Notiere:_ was die drei Zeilen sagen. Einen Screenshot.

### 9. Die App ansehen

Öffne promote-species.app im Browser mit dem Testkonto. Suche den Ort, den du
verschoben hast.

_Notiere:_ Ist er dort auch verschoben? Einen Screenshot.

### 10. Der Weg zurück

Verschiebe den Ort in der App dorthin zurück, wo er war. Nimm den Layer in
ArcGIS Pro von der Karte und füge ihn wieder hinzu.

_Notiere:_ Zeigt ArcGIS Pro den Ort dort, wo ihn die App jetzt hat?

## Was du uns schickst

1. Die Version von ArcGIS Pro und von Windows.
2. Für jeden der zehn Schritte: Hat es funktioniert, was hast du gesehen —
   Screenshots und Meldungen Wort für Wort.
3. Die Logdatei des Begleiters. **Wo sie liegt, sagen wir dir zusammen mit
   dem Installer.**
4. Alles andere, das dich überrascht hat.

Damit wissen wir, ob ArcGIS Pro für den Begleiter in Anspruch genommen werden
kann — und was sich ändern muss, falls nicht.
