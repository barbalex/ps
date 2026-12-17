# Konfiguration

_Zuletzt aktualisiert am 3.12.2026_

---

## Wieso?

- [apflora.ch](https://apflora.ch) wird [seit 2005](https://apflora.ch/Dokumentation/geschichte) entwickelt und zeigt den Nutzen eines solchen Werkzeugs. Beteiligte Naturschutzfachleute haben gewünscht, es auch in anderen Projekten verwenden zu können
- Es gibt kein «one size fits all» für Naturschutzprojekte: Die meisten Projekte könnten/sollten apflora.ch nicht unverändert verwenden
- Nur die wenigsten öffentlichen Institutionen oder Ökobüros können oder wollen sich die Entwicklung eines massgeschneiderten Produkts wie z.B. https://apflora.ch, https://vermehrung.ch oder https://arteigenschaften.ch leisten

Verschiedene Organisationen können deshalb dieselbe Anwendung mit unterschiedlich konfigurierten Projekten nutzen. Die gemeinsamen Grundlagen — Datenhaltung, Zugriffsrechte, Synchronisation und Weiterentwicklung — müssen nicht für jedes Projekt separat aufgebaut und gepflegt werden.

## Wer konfiguriert ein Projekt?

Du brauchst im Projekt die [Rolle](/docs/user-roles) **Designer** oder **Eigentümer**. Über die Schaltfläche mit dem Stift am Projekt schaltest du den Gestaltungsmodus ein. Änderungen an Feldern, Ansichten und Formular-Designs gelten für das Projekt und seine Mitarbeitenden, nicht nur für deine eigene Anzeige.

## Was?

Die folgenden Möglichkeiten sind heute verfügbar.

### Struktur und Arbeitsweise

- Freie Benennung von Teilprojekten (z.B. als 'Arten' oder 'Biotope')
- Wahl, welche Fähigkeiten verwendet werden und wie sie angezeigt werden
- Wahl der Anzahl Stufen für Orte (1 oder 2)
- Freie Benennung der Ort-Stufen
- In jeder Ort-Stufe lässt sich eine eigene Zeilenbeschriftung aus Standardfeldern, eigenen Feldern und frei wählbaren Trennzeichen zusammenstellen. Ansichten von Kontrollen und Massnahmen können ihre Zeilen unabhängig davon beschriften; bestehende Regeln erscheinen im Werkzeug. Eine geleerte Ortsbeschriftung verwendet die ID, eine geleerte Ansichtsbeschriftung das Jahr.
- Eine Änderung der Ortsbeschriftung berechnet bestehende Beschriftungen neu und synchronisiert geänderte Orte auf die Geräte. Bei grossen bestehenden Projekten kann das Aufwand und Datenverkehr verursachen. Die Gestaltung möglichst zu Beginn planen; spätere Änderungen mit den Beteiligten vorbereiten.
- Wahl, in welchen Ort-Stufen welche Fähigkeiten genutzt werden (Massnahmen, Kontrollen, Berichte etc.)
- Unter **Reihenfolge** in der Projekt-Konfiguration wählen, wie Kontrollen, Massnahmen, Berichte, Ziele und Beobachtungen im Navigationsbaum und in den Listen sortiert sind. Standardmässig ist der neueste Eintrag zuoberst. Felder mit Richtung wählen, etwa das Datum absteigend. Beobachtungen werden nach ihrem Label sortiert, das mit dem Datum beginnt, oder nach einem eigenen Feld. Dieselbe Reihenfolge gilt beim Weiterschalten im Formular. Eine Ansicht von Kontrollen oder Massnahmen kann eine eigene Reihenfolge haben; ohne eigene folgt sie dem Projekt. Aus apflora importierte Projekte behalten die Reihenfolge von apflora.ch.
- Benannte Tabellen-Ansichten für Kontrollen und Massnahmen: Mit einem Filter die Datensätze und/oder mit einer Feldergruppe die eigenen Felder auswählen. So lassen sich beispielsweise Freiwilligen-Kontrollen getrennt von Fachkontrollen darstellen. Feldergruppen ermöglichen auch separate Formulare an einem Teilprojekt oder Ort, etwa für eine Lebensraumbeschreibung.
- Vorwiegend im Navigationsbaum, auf der Karte oder mit beidem arbeiten. Das ist eine Wahl der Arbeitsweise, kein eigener Projekttyp.

Eine Ansicht zeigt bestehende Datensätze und legt keine separate Kopie der Daten an. Ansichten und ausgeblendete Felder sind kein Zugriffsschutz. Wer Daten lesen oder ändern darf, wird über [Rollen](/docs/user-roles) geregelt.

### Felder und Formulare

- Möglichkeit in vielen Tabellen eigene Felder zu ergänzen
  - Unter **Hinweise zur Eingabe** kann eine Anleitung als Klartext stehen. Unter **Folgefrage abhängig von** ein anderes Feld desselben Formulars wählen und festlegen, ob es beantwortet, unbeantwortet oder mit einem bestimmten Wert beantwortet sein muss. Bei Listen den Code eingeben; bei Mehrfachauswahl genügt ein passender Code. **Nein** und null als Zahl gelten als Antworten. Ohne Bezugsfeld wird die Frage immer angezeigt. Ausblenden löscht keine Antwort. Filter und Entwurfsansicht zeigen weiterhin alle Felder.
  - Für Ja/Nein-Felder **boolean-buttons** wählen, wenn **Nein** von **Nicht beurteilt** unterschieden werden muss. Neue Datensätze sind zunächst nicht beurteilt. Im Filter findet **Nicht beurteilt** unbeantwortete Felder; **Alle** hebt die Einschränkung auf. Für weitere Zustände eine Codeliste verwenden.
  - Für Eingabefelder für Ganz- und Dezimalzahlen sind Einheit, Minimum, Maximum und Schrittweite optional einstellbar. Die Grenzen sind eingeschlossen. Die Schritte beginnen beim Minimum, sonst bei null. Beispiel: Minimum 0,5 und Schrittweite 1 erlauben 0,5, 1,5, 2,5 usw. Die Einheit wird nur angezeigt. Geänderte Einstellungen überschreiben keine bestehenden Daten.
  - Für einen einzelnen Wert aus einer langen Liste **options-many** wählen. Einen Teil der Bezeichnung oder des Codes eingeben und einen Treffer auswählen. Die Suche allein ändert den gespeicherten Wert nicht.
  - Für mehrere Werte aus einer Liste **multiselect-few** (Kontrollkästchen) oder **multiselect-many** (Suche) wählen. Die Liste muss zum Feldtyp passen: Text, Ganzzahl oder Dezimalzahl (numerische Liste). Beide Widgets speichern dieselbe Liste von Codes. Filter suchen standardmässig nach mindestens einem Wert. Mit **Alle ausgewählten Werte müssen vorkommen** werden alle verlangt. Geometrieexporte enthalten Codes und eine entsprechende `_label`-Spalte in der Reihenfolge der Auswahl.
  - Im Markdown-Feld Text markieren und mit der Werkzeugleiste Überschriften, Fett- oder Kursivschrift, Listen oder Links einfügen. Auf schmalen Bildschirmen **Weitere Formate** öffnen. Strg (Mac: ⌘) + B, I oder K setzt Fettschrift, Kursivschrift oder einen Link.
  - Mit **text → rich-text** erscheint die Formatierung direkt beim Schreiben. Die Werkzeugleiste bietet Überschriften, Fett- und Kursivschrift, Listen, Links sowie Rückgängig und Wiederholen. Beim Einfügen bleibt die unterstützte Formatierung erhalten. Auch offline werden die Notizen als Markdown gespeichert und formatiert gedruckt.
  - Mit **text → markdown** lässt sich stattdessen der Markdown-Quelltext direkt bearbeiten, auch für Tabellen. **Vorschau** zeigt die formatierte Fassung.
- Automatisch erzeugte Formulare verwenden oder ein eigenes Layout gestalten. Dazu im Gestaltungsmodus bei einem unterstützten Projektformular **Formular gestalten** wählen. Die verfügbaren Standardfelder und eigenen Felder lassen sich in Rastern mit Überschriften, Bildern, Abständen und Seitenumbrüchen anordnen. Ein Design gilt im Projekt für eine Tabelle oder eine bestimmte Tabellen-Ansicht und lässt sich drucken. **Eigenes Formular** wechselt für alle zwischen dem gestalteten und dem automatisch erzeugten Formular; Ausschalten löscht keine erfassten Daten.

### Listen, Taxonomien und Auswertungen

- Freie Definition und Import von Taxonomien
- Freie Definition und Import von Listen
- Wahl von Standard-Einheiten (aus selber definierten Listen)
- Wahl vorbereiteter Diagramme, Möglichkeit eigene zu bauen
- Möglichkeit, eigene Berichte zu bauen, auf Stufe Projekt und Teil-Projekt, mit Einbezug der Diagramme
- Wahl vorbereiteter [Qualitätskontrollen](/docs/quality-controls) und [Exporte](/docs/exports), Möglichkeit eigene zu bauen. Eigene Abfragen erfordern SQL-Kenntnisse. Qualitätskontrollen weisen auf verdächtige Datensätze hin; die optionale [Validierung](/docs/validation) hält eine Prüfentscheidung fest. Beides blockiert die Dateneingabe nicht.
- Unter **Validierung konfigurieren** im Projektkopf wählen Designer, Eigentümer oder eingesetzte Validatoren ganze Tabellen oder einzelne Ansichten je Ort-Stufe und, separat, Beobachtungen für das Projekt. Standardmässig ist nichts eingeschaltet.
- 4 Sprachig: Deutsch, Französisch, Italienisch, Englisch

### Karten und Datenaustausch

Unter **Ebenen → Kartenvorlage** kannst du im Entwurfsmodus die aktuelle Karte als Startansicht des Projekts speichern. Die Vorlage enthält Hintergrund, sichtbare Ebenen und ihre Reihenfolge, Teilprojekt- und Projektgebietsfilter sowie den Kartenausschnitt. Die Darstellung der Ebenen folgt weiterhin den Projekteinstellungen. Neue Mitglieder erhalten die beim Hinzufügen gültige Vorlage; späteres Speichern setzt bestehende Ansichten nicht zurück. Jedes Mitglied kann online **Projektvorlage anwenden** wählen und bestätigen, um die eigene Ansicht durch die aktuelle Vorlage zu ersetzen. Die Zugriffsrechte bleiben unverändert.

- Möglichkeit, Beobachtungen aus jeglicher Quelle zu importieren
- Einbezug diverser Quellen für Karten-Layer (WMS, WFS, Importe...)
  - Bei aufgeteilten Geometrien die Dateien gemeinsam auswählen, die gewünschten Ebenen markieren und je Ebene das UUID-Feld wählen (bei einem einzelnen Zielobjekt nicht nötig). Hinzufügen oder Ersetzen erfolgt einmal pro Zielobjekt über alle gewählten Ebenen. Bei einem Fehler wird nichts geändert.
  - Ein Projekt, Teilprojekt oder einen Ort öffnen und im Kopf der Listen- oder Formularansicht **Geometrien der untergeordneten Tabellen importieren oder exportieren** wählen. Je Ortsebene stehen die aktivierten Tabellen und benannten Ansichten zur Wahl. Ein Projekt umfasst alle seine Teilprojekte, ein Teilprojekt alle seine Orte. Ein Ort der ersten Ebene umfasst seine Massnahmen und Kontrollen sowie seine untergeordneten Orte mit deren Massnahmen und Kontrollen. Auf der zweiten Ebene bleiben nur die eigenen Massnahmen und Kontrollen. Temporäre Listen- und Kartenfilter gelten nicht, der gespeicherte Filter einer Ansicht dagegen schon. Beide Vorgänge berücksichtigen nur zugängliche Datensätze; Beobachtungen sind ausgenommen.
  - **Geometrien exportieren** exportiert die passenden Objekte mit Geometrie in WGS84. Zur Wahl stehen GeoPackage, GeoJSON, CSV (WKT) und KML. UUID und Attribute bleiben erhalten. Auswahllisten behalten ihren Code und erhalten, soweit verfügbar, eine Spalte mit der Endung `_label`. Eigene Datenfelder heissen `data_<Schlüssel>`; bei Namenskonflikten wird eine Zahl angehängt. Beim Rückimport die ursprüngliche UUID-Spalte wählen. Die übrigen Attribute werden nicht überschrieben.
  - Bei einer Vektorebene im Projekt **Upload** wählen. Unterstützt werden GeoPackage, Shapefile im ZIP (mit Begleitdateien), GeoJSON, KML/KMZ, GPX, CSV und File Geodatabase im ZIP. Die Quellebene und bei CSV die X- und Y-Spalten auswählen. Bei Bedarf den EPSG-Code der Quelldaten prüfen; die Koordinaten werden nach WGS84 umgerechnet.
  - Für ein einzelnes Projekt, einen Ort, eine Massnahme oder eine Kontrolle **Geometrien importieren** im Geometriemenü des Objekts wählen; eine ID ist nicht nötig. Beim Sammelimport muss jede UUID zu einem Objekt im gewählten Bereich gehören, auch wenn dieses noch keine Geometrie hat. Formate und Koordinatensysteme sind dieselben. Standardmässig werden Geometrien hinzugefügt. Ersetzen betrifft nur die zugeordneten Objekte. Der Import erfordert eine Internetverbindung und Schreibrechte, Projektgebiete zusätzlich Polygone und die Rolle Gestaltung oder Eigentum. Bei einem Fehler wird nichts geändert.
  - Der Import benötigt eine Verbindung und Schreibrechte im Projekt. Beim Hinzufügen bleiben vorhandene Objekte erhalten, beim Ersetzen werden sie erst nach erfolgreichem Import ausgetauscht. Nach der Synchronisation lässt sich die Ebene auch offline aktivieren, gestalten und abfragen. Grenzen: 64 MiB pro Datei, 256 MiB pro entpacktem Archiv.
- Freie Wahl des Koordinaten-Bezugs-Systems, Möglichkeit eigenes zu definieren
  - Über den Globus neben «Kartenmitte anzeigen» wechseln Sie zwischen WGS84 und den im Projekt konfigurierten Systemen. Im Gestaltungsmodus ändern Sie den Projektstandard, sonst gilt die Auswahl nur für Ihr Konto auf diesem Gerät.

## Wenn Konfiguration nicht reicht

Konfiguration hat Grenzen. Wünsche wie die folgenden können Entwicklung statt einer weiteren Einstellung erfordern:

- Ein spezielles Eingabewerkzeug, eine schrittweise Felderhebung oder ein Formular, das sich mit den vorhandenen Layout-Bausteinen nicht gestalten lässt
- Eine kundenspezifische Bewertungsmethode oder Berechnungen über mehrere Datensätze
- Ein verbindliches Einreichungs- und Freigabeverfahren mit Benachrichtigungen oder Schritten, die die weitere Arbeit blockieren
- Automatischer Datenaustausch mit dem System einer anderen Organisation

Der vorgeschlagene Weg ist, zuerst die vorhandene Konfiguration zu prüfen. Hilft eine fehlende Funktion auch anderen Projekten, soll sie die gemeinsame Anwendung erweitern. Wirklich projektspezifisches Verhalten könnte als kleine Code-Erweiterung umgesetzt werden, die das gemeinsame Datenmodell, die Zugriffsrechte und die Synchronisation weiterverwendet.

**Projektspezifische Code-Erweiterungen sind derzeit ein Vorschlag, keine Funktion, die Designer einschalten oder hochladen können.** Umfang, Kosten und Pflege müssten vereinbart werden. Eine Änderung an einem einzelnen Formular erfordert für sich allein weder eine Kopie der ganzen Anwendung noch einen neuen Server.

Ein separater Betrieb ist eine andere Frage: Vorgaben zum Speicherort der Daten, eine eigene Infrastruktur oder unabhängige Aktualisierungstermine können ihn rechtfertigen. Solche Anforderungen sollten vor dem Projektstart besprochen werden, unabhängig von der Formulargestaltung.

## Wie?

Du musst ganz am Anfang überlegen, wie du dein Projekt optimal organisierst und arten-fördern.app dafür einsetzt.

Beginne mit wenigen repräsentativen Datensätzen:

1. Hierarchie, Ort-Stufen und benötigte untergeordnete Tabellen festlegen.
2. Felder, Listen, Ansichten, Beschriftungen und Formular-Layouts abstimmen.
3. Die Dateneingabe mit künftigen Mitarbeitenden ausprobieren, auch auf einem Telefon und [offline](/docs/offline), und ihre Rollen prüfen.
4. Vor einem grossen Datenimport prüfen, ob Diagramme, Berichte, Qualitätskontrollen und Exporte die benötigten Ergebnisse liefern.
5. Spätere Umgestaltungen gemeinsam planen: Änderungen zuerst an einem kleinen Beispiel testen und vor grösseren Eingriffen [das bestehende Projekt exportieren](/docs/exports). Änderungen können bestehende Daten, Auswertungen und die nächste Synchronisation aller Mitarbeitenden betreffen.

Dafür hast du drei Varianten:

### 1 «Ich fange einfach mal an und kümmere mich um Konfiguration, wenn es nötig wird»

Es freut mich, wenn du dafür ein Abo löst. Aber es ist wahrscheinlich, dass es für euch hätte viel besser laufen können. Nachträgliche Konfigurations-Änderungen können sehr aufwändig sein und alle Mitarbeitenden betreffen.

Ist ein Projekt erfolgreich, entwickelt es sich über die Jahre weiter. Spätere Anpassungen/Erweiterungen sind daher auch bei guter Vorbereitung selten vermeidbar. Aber minimierbar.

### 2 «Ich nehme mir am Anfang viel Zeit und konfiguriere selbst»

Gute Idee. Sag mir bitte, was ich besser dokumentieren soll und was für dein Projekt fehlt oder anders funktionieren sollte.

### 3 «Ich nehme mir am Anfang Zeit und lasse mich dabei unterstützen»

Ich entwickle zwar heute Software, [verstehe aber auch einiges von Naturschutz](https://gabriel-software.ch/kontakt). Wenn ich mitdenke kannst du vermutlich deinen Aufwand und die Wahrscheinlichkeit oder das Ausmass späterer Änderungen reduzieren.

Dein Projekt und seine optimale Konfiguration in arten-fördern.app interessiert mich. Ich würde daher anfänglich gerne gratis oder zu bescheidenen Tarifen mit planen und den Aufwand als Weiterbildung, Vernetzung und Marketing abbuchen.
