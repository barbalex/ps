# Validierung

_Zuletzt aktualisiert: 13. Dezember 2026_

Die Validierung kann sicherstellen, dass die Datenqualität den Erwartungen entspricht. Sie ist eine Kennzeichnung, keine Sperre: Auch zurückgegebene Datensätze bleiben sichtbar und lassen sich wie bisher offline bearbeiten und synchronisieren.

## Validierung konfigurieren

1. Öffne im Projekt unter **Benutzer** das Mitglied und schalte **Validator/in** ein. Nur Designer und Eigentümer des Projekts können diese Aufgabe vergeben. Die Person darf eigene und fremde Datensätze prüfen, die sie bereits lesen darf. Wird eine leseberechtigte Person als Validator eingesetzt, darf sie validieren, aber keine Inhalte bearbeiten.
2. Öffne **Validierung konfigurieren** im Projektkopf. Designer, Eigentümer und eingesetzte Validatoren können das auch ausserhalb des Designmodus. Beim ersten Validator öffnet sich die Auswahl, wenn noch nichts konfiguriert ist. Schliessen schaltet nichts ein. Das Entfernen des letzten Validators löscht weder Einstellungen noch ausstehende Prüfungen.
3. Wähle je Ort-Stufe Orte, Kontrollen, Massnahmen, Kontroll-Berichte oder Massnahmen-Berichte als Ganzes oder einzelne dort eingeschaltete Tabellenansichten. Berichte werden als Ganzes validiert: Für sie gibt es keine Tabellenansichten. Wählst du auf Stufe 2 etwa nur die Ansicht «Erhebungen», sind nur dazu passende Kontrollen zu prüfen. Passt ein Datensatz zu zwei Ansichten, genügt eine Entscheidung. Die Liste folgt der Konfiguration des Projekts wie der Baum: Jede Stufe heisst, wie sie konfiguriert ist, und es erscheinen nur die Tabellen und Ansichten, die dort eingeschaltet sind. Ist eine Validierung noch eingeschaltet, obwohl ihre Tabelle ausgeschaltet wurde, bleibt sie mit einem Hinweis sichtbar, damit du sie ausschalten kannst. **Beobachtungen im Projekt validieren** gilt gesondert für das ganze Projekt.

Das Einschalten markiert keine bestehenden Datensätze zur Prüfung. Neue passende Datensätze starten mit **Zu validieren**; auch ein Eintrag, der durch Bearbeiten neu in eine gewählte Ansicht fällt, kann so markiert werden. Ausschalten blendet die Kennzeichnung und den Filter aus; frühere Entscheidungen bleiben erhalten.

### Ziele und Teilprojekt-Berichte

**Ziele**, **Ziel-Berichte** und **Teilprojekt-Berichte** haben eigene projektweite Schalter, anfangs ausgeschaltet, mit denselben Möglichkeiten zum Einbeziehen bestehender Datensätze. Die gewöhnlichen Rechte im Teilprojekt bestimmen, wer sie prüfen darf. Ein Ziel und jeder seiner Berichte werden unabhängig validiert: Eine Änderung am Bericht öffnet das Ziel nicht erneut. Geprüft wird der gespeicherte Datensatz, keine eingefrorene Kopie eines erzeugten Berichts oder seiner zugrunde liegenden Daten.

Formulare, Listensymbole und **Alle angezeigten validieren** funktionieren wie bei Kontrollen und Massnahmen. Werden die Berichte im Formular des Teilprojekts oder Ziels angezeigt, öffne **Berichte zu validieren** (im Teilprojekt) oder **Ziel-Berichte zu validieren** (im Ziel) direkt unter dem Berichtsabschnitt. Stehen die Berichte stattdessen im Navigationsbaum, folgt ihnen die Validierungsliste dort. Diese Listen enthalten zurückgegebene Datensätze, folgen der Reihenfolge ihrer Ausgangsliste und bieten die Navigation zum nächsten Datensatz und zurück. Alle drei Tabellen erscheinen auch in der **Validierungsliste** des Teilprojekts.

### Bestehende Datensätze einbeziehen

Unter **Validierung konfigurieren** steht bei jeder eingeschalteten Tabelle/Stufe und bei den Beobachtungen, wie viele bestehende Datensätze noch keinen Validierungsstand haben und du validieren darfst. Wähle **Zur Validierung vorlegen**, um sie später zu prüfen, oder **Als validiert markieren**, wenn du den vorhandenen Daten vertraust. Vor der Änderung bestätigst du Anzahl und Bereich. Einbezogen werden nur passende Datensätze, die bereits auf diesem Gerät liegen; überlappende Ansichten zählen einen Datensatz einmal. Bereits zu validierende, validierte und zurückgegebene Datensätze bleiben unverändert.

Jeder geänderte Datensatz erhält einen Eintrag in der Historie. Das geht auch offline: Beim Synchronisieren werden Entscheidungen und Berechtigungen erneut geprüft. Hat ein Datensatz inzwischen einen Stand erhalten, auch durch deine eigene Entscheidung auf einem anderen Gerät, wird dieser nicht überschrieben. Die App zeigt wieder den Stand des Servers und informiert dich. Entzogene Rechte oder ein ausgeschalteter Bereich können das Synchronisieren ebenfalls verhindern.

## Einen Datensatz prüfen

Solange ein Datensatz geprüft werden muss, zeigt der Abschnitt **Validierung** oben im Formular den aktuellen Stand. Nach der Validierung findest du das grüne Häkchen mit **Validiert** unter den Datenfeldern, noch vor den Unterformularen. Klappe diesen Abschnitt auf, um die Diskussion zu lesen oder die Entscheidung erneut anzusehen.

Öffne den Datensatz. Wer als Validator eingesetzt ist oder für den Datensatz Design- oder Eigentumsrechte hat, kann:

- den Datensatz als **Validiert** markieren;
- ihn mit einem Kommentar zurückgeben, der die nötige Änderung erklärt.

Die Entscheidung zeigt, wer sie wann getroffen hat. Korrigiert eine schreibberechtigte Person ohne Validierungsrecht einen validierten oder zurückgegebenen Datensatz, steht er wieder auf **Zu validieren**. Mengen, Taxa und angehängte Dateien zählen zum übergeordneten Datensatz, ebenso die Mengen eines Kontroll- oder Massnahmen-Berichts.

Hat jemand anderes den Datensatz – oder seine Mengen, Taxa oder Dateien – geändert, nachdem du ihn angeschaut hast, nimmt der Server deine Entscheidung nicht an. Das kann vor allem offline passieren. Die App zeigt dann wieder den Stand des Servers und bittet dich, den Datensatz erneut zu prüfen. Hat inzwischen jemand anderes über den Datensatz entschieden, zählt das ebenfalls als Änderung.

### Antworten und erneut einreichen

Die **Diskussion zur Validierung** bewahrt Rückgabekommentare und Antworten mit Autor und Datum auf. Schreibberechtigte und Validatoren können **Antworten**, ohne den Stand zu ändern. Gewöhnliche Leseberechtigte können die Diskussion lesen, aber nicht antworten.

Schreibe bei einem zurückgegebenen Datensatz deine Erklärung und wähle **Antworten und erneut einreichen**, um ohne Inhaltsänderung eine neue Prüfung anzufordern. Der Server speichert die Antwort und setzt den Stand auf **Zu validieren** – beides zusammen oder keines von beidem. Zum Beispiel: «Die Zählung umfasst die Keimlinge; das Foto bestätigt sie.»

Offline-Antworten erscheinen mit **Wartet auf Synchronisierung** und bleiben beim Neuladen erhalten. Der Stand ändert sich erst, wenn der Server die erneute Einreichung annimmt. Hat sich der Datensatz, die Entscheidung oder die Diskussion inzwischen geändert, bleibt deine ungesendete Antwort mit einer Erklärung erhalten: Lies den aktuellen Stand, bearbeite die Antwort und sende sie erneut. Neue Antworten machen auch eine ältere Offline-Validierungsentscheidung ungültig.

Gesendete Nachrichten lassen sich nicht bearbeiten oder löschen. Sie bleiben nach der Validierung erhalten und folgen den Leserechten des Datensatzes. Wird dieser gelöscht, wird auch seine Diskussion gelöscht. Bestehende Kommentare werden übernommen, einschliesslich jener in der verfügbaren Historie.

## Datensätze zur Validierung finden

Navigationsbaum und Listen zeigen mit Symbolen, was noch offen ist:

- **Graue Uhr:** zu validieren
- **Oranger Pfeil zurück:** zurückgegeben

Neben einem Teilprojekt, einem Ort und einem Ordner von Kontrollen, Massnahmen, Berichten oder Tabellenansichten zählt eine Zahl beim Symbol die betroffenen Datensätze darin. Zeigst du mit der Maus auf ein Symbol, erscheint sein Text. Validierte Datensätze markiert die Navigation nicht; im Formular steht beim Stand **Validiert** ein **grünes Häkchen**.

Filtere nach **Zu validieren**, **Validiert** oder **Zurückgegeben**. In Listen von Kontrollen, Massnahmen und Berichten zeigt **Alle angezeigten validieren** die Anzahl vor dem Bestätigen; ausgefilterte Einträge bleiben unverändert.

### Eine Ansicht dessen, was zu validieren bleibt

Im Navigationsbaum folgt auf jede Liste mit eingeschalteter Validierung ihr Validierungsknoten, auch bei Orten und einzelnen Tabellenansichten: etwa **Populationen zu validieren**, **Kontrollen zu validieren** oder **Erhebungen zu validieren**. Derselbe konfigurierte Name steht in der Pfadnavigation und im Listentitel. Die Liste enthält **zu validierende** und **zurückgegebene** Datensätze mit ihren Kommentaren. Ort-Listen stehen beim Teilprojekt oder übergeordneten Ort, Kontroll-, Massnahmen- und Berichtslisten beim Ort. Ein zusätzlicher Schalter oder eine kopierte Tabellenansicht ist nicht nötig. Änderungen am Namen oder Filter gelten sofort auch hier; wird der Bereich ausgeschaltet, verschwindet sein Knoten. **Alle angezeigten validieren** und die Navigation zum nächsten Datensatz und zurück bleiben innerhalb dieses Bereichs.

Im Formular einer Tabellenansicht lassen sich Kontrollen und Massnahmen auch nach **Validierungsstand** filtern. Eine solche Ansicht wird nicht als Validierungsbereich angeboten: Ein neuer Datensatz hat noch keinen Stand, wenn sein Bereich bestimmt wird.

### Ortsübergreifend prüfen

Öffne die **Validierungsliste** im Teilprojektkopf oder, solange Prüfungen offen sind, im Navigationsbaum. Sie vereint Orte, Kontrollen, Massnahmen, deren Berichte und Beobachtungen über die Ort-Stufen des Teilprojekts hinweg. Es erscheinen nur Datensätze aus eingeschalteten Validierungsbereichen; überlappende Tabellenansichten erzeugen keine doppelten Einträge.

Filtere nach **Zu validieren**, **Zurückgegeben** oder beidem, wähle eine Tabelle und suche nach Bezeichnung oder Ort. Jeder Eintrag zeigt seinen Ort-Pfad und einen allfälligen Rückgabekommentar. **Alle angezeigten validieren** berücksichtigt nur gefilterte Datensätze, die du validieren darfst; die Bestätigung nennt die Anzahl. Das funktioniert auch offline; beim Synchronisieren prüft der Server die Berechtigungen.

Öffne einen Datensatz zum Prüfen im gewohnten Formular. **Nächster Datensatz zur Validierung** folgt derselben gefilterten Liste, auch nachdem du den aktuellen Datensatz validiert hast. Die Schaltfläche validiert nicht selbst und wechselt nicht automatisch. **Zur Validierungsliste** kehrt mit unveränderten Filtern zurück. Gibt es keine weiteren passenden Datensätze, ist die Weiter-Schaltfläche deaktiviert. Schreibberechtigte können mit **Zurückgegeben** ortsübergreifend nach nötigen Korrekturen suchen.

**Beobachtungen:** Ist ihre Validierung eingeschaltet, erhält das Teilprojekt des Imports einen Knoten **Beobachtungen zu validieren**. Wer dort schreiben darf, kann dessen Beobachtungen auch vor der Zuordnung zu einem Ort validieren. Die Entscheidung ändert die Zuordnung nicht. Willst du nur mit vertrauenswürdigen Beobachtungen arbeiten, wähle **Validiert** in der Beobachtungsliste. Andere Zustände werden nicht automatisch aus Karten, Exporten oder Berichten ausgeschlossen.

## Nur validierte Datensätze verwenden

Exporte, Diagramme, Berichte und GIS-Publikationen zeigen standardmässig alle Datensätze, unabhängig von ihrem Status. In einem Projekt, das etwas validiert, können sie Datensätze weglassen, die noch **Zu validieren** oder **Zurückgegeben** sind. Datensätze ausserhalb der Validierung zählen als validiert.

- **Exporte:** Wähle vor dem Ausführen **Nur validierte Datensätze**. Das gilt nur für diesen Lauf.
- **Diagramme:** Aktiviere im Formular des Diagramms **Nur validierte Datensätze?**. Das Diagramm behält die Einstellung.
- **Berichte:** Ist im Design eines Berichts kein Baustein angewählt, zeigt der Eigenschaften-Bereich **Einstellungen des Designs**. Aktiviere dort **Nur validierte Datensätze**. Das gilt für die Tabellen, Listen und Diagramme des Berichts. Ein Projekt-Bericht wendet es auch auf die Teilprojekt-Berichte an, die er enthält. Ein Diagramm oder Teilprojekt-Bericht-Design, bei dem die Einstellung selbst aktiviert ist, wendet sie weiterhin an.
- **GIS-Publikationen:** Aktiviere in einer Publikation von Orten, Kontrollen oder Massnahmen unter **Zeilen** **Nur validierte Datensätze**.

Jeder Datensatz zählt nach seinem eigenen Status: Eine validierte Kontrolle eines Orts, der noch zu validieren ist, zählt. Ein Ort, der nur bestimmt, welche anderen Datensätze dazugehören, tut das weiterhin, zum Beispiel eine Population, deren Massnahmen aufgelistet werden. Weggelassen wird er nur, wo Orte selbst gezählt werden. Mengen, Taxa und Dateien folgen ihrer Kontrolle oder Massnahme.

Exporte funktionieren anders: Ein Export liest jede Tabelle bereits gefiltert. Verbindet sein SQL Kontrollen mit ihrem Ort, lässt ein Ort, der noch zu validieren ist, auch seine Kontrollen weg.

Die Optionen erscheinen nur in Projekten, die etwas validieren. Eine bereits aktivierte Option bleibt sichtbar.

## Qualitätskontrollen vs. Validierung

Qualitätskontrollen sind Abfragen, die Unstimmigkeiten in den Daten finden sollen. Die Validierung ist ein manueller Schritt der Qualitätskontrolle für neu erfasste oder bearbeitete Daten. Beides blockiert die Dateneingabe nicht.
