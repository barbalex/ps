# Eigene Auswertungen mit Excel oder Calc

Wie viele Kontrollen haben wir dieses Jahr erfasst? Welche Orte haben wir besonders oft besucht? Solchen Fragen kannst du in einer Tabellenkalkulation nachgehen, ohne in der App etwas zu ändern. Du brauchst Zugriff auf die Daten, aber weder Schreibrechte noch GIS- oder SQL-Kenntnisse.

## Für wen lohnt sich das?

- **Wer Feldarbeiten koordiniert**, kann Besuche nach Ort und Jahr vergleichen: Wo wurde viel kontrolliert, und wo lohnt sich nächste Saison ein Besuch?
- **Artverantwortliche und Projektleitungen** können ein Diagramm für den Jahresbericht weiterverwenden, statt es jedes Jahr aus einer neuen Datei aufzubauen.
- **Wer mit Pivot-Tabellen vertraut ist**, kann eine andere Gruppierung oder einen Filter ausprobieren, ohne ein gemeinsames Diagramm in der App ändern zu lassen.

Für eine **einmalige Frage** ist ein [Tabellenexport](/docs/exports) am einfachsten: Öffne die `.xlsx`- oder `.ods`-Datei und leg los. Für einen **wiederkehrenden Bericht** kannst du deine Arbeitsmappe mit dem [PS GIS-Begleiter](/docs/desktop-gis) verbinden. Abfrage, Pivot-Tabelle und Diagramm bleiben erhalten; beim nächsten Mal aktualisierst du die Daten.

## Beispiel: Kontrollen pro Jahr als Diagramm

1. Starte den Begleiter auf demselben Computer, melde dich an und warte, bis die Daten aktuell sind. Unter **Verbindungen** findest du Host, Port, Datenbank, Benutzer und Passwort. Verwende diese Angaben, nicht dein App-Passwort.
2. Verbinde die Tabellenkalkulation:
   - **Excel für Windows:** Wähle unter **Daten → Daten abrufen → Aus Datenbank** die Option **PostgreSQL**, sofern deine Ausgabe sie anbietet. Gib den Server als `Host:Port` ein, danach Datenbank und Zugangsdaten. Wähle im Schema `gis` einen Kontroll-Layer. Behalte über **Daten transformieren** nur `check_id`, `date` und `place`. Mit **Schließen & laden** übernimmst du sie ins Blatt. Hinweise zum Treiber stehen in [Microsofts Anleitung](https://learn.microsoft.com/de-de/power-query/connectors/postgresql).
   - **LibreOffice Calc:** Erstelle in **Base** ein Datenbankdokument mit Verbindung zu einer bestehenden **PostgreSQL**-Datenbank. Gib die Verbindungsdaten ein, melde die Datenbank in LibreOffice an und speichere die `.odb`-Datei. Erstelle für einen Kontroll-Layer im Schema `gis` eine Abfrage mit den Spalten `check_id`, `date` und `place`. Öffne in Calc **Ansicht → Datenquellen** und ziehe die gespeicherte Abfrage ins Blatt. Siehe [LibreOffice-Hilfe zur Verbindung](https://help.libreoffice.org/latest/de/text/sdatabase/dabawiz02pgsql.html).
3. Erstelle eine Pivot-Tabelle. Ziehe `date` in die Zeilen und gruppiere nach Jahr. Wähle für `check_id` im Wertebereich **Anzahl**. Weise undatierte Kontrollen separat aus. Mit `place` als Filter kannst du einen einzelnen Ort betrachten. Erstelle aus den Anzahlen ein Säulendiagramm.
4. Lass den Begleiter in der nächsten Saison erst synchronisieren. Aktualisiere dann die Abfrage in Excel bzw. den importierten Datenbereich in Calc und anschliessend die Pivot-Tabelle. Die Daten musst du nicht neu eingeben.

**Was zählt das Diagramm?** Ein Layer umfasst ein Teilprojekt, eine Ortsebene und einen Geometrietyp. In einem Punkt-Layer fehlen Kontrollen ohne Punkt, also auch Kontrollen ganz ohne Geometrie. Sollen sie mitzählen, verwende stattdessen einen Export auf Basis der Kontrolltabelle. Mehr Kontrollen bedeuten mehr erfasste Besuche – nicht unbedingt mehr Individuen einer Art.

**Was bleibt in der Arbeitsmappe?** Importierte Zeilen sind Kopien. Änderungen an Zellen ändern nichts in der App. Auch ein späterer Entzug von Zugriffsrechten ruft eine gespeicherte Datei nicht zurück. Möchtest du nur das Diagramm teilen, gib das Diagramm weiter, nicht die Arbeitsmappe mit den zugrunde liegenden Daten und Verbindungsangaben.

Diese Wege nutzen die PostgreSQL-Anbindung der Desktop-Programme. Mit dem Begleiter wurden Excel und Calc noch nicht durchgehend getestet.

## Wann ein anderes Werkzeug besser passt

- **R / RStudio Desktop** eignet sich für Fachleute, die eine statistische Auswertung wiederholen und die Abbildungen für einen Bericht neu erzeugen möchten. [RPostgres](https://rpostgres.r-dbi.org/) verbindet R mit PostgreSQL. Im Skript bleibt nachvollziehbar, welche Kontrollen du berücksichtigt hast.
- **Python / Jupyter** ist nützlich, wenn du deine Daten etwa mit lokalen Wetterdaten kombinieren möchtest. Über eine PostgreSQL-Verbindung mit SQLAlchemy kannst du [eine Abfrage in pandas einlesen](https://pandas.pydata.org/docs/reference/api/pandas.read_sql_query.html). Berechnung und Diagramm stehen im selben Notebook.
- **Power BI Desktop** eignet sich für Projektleitungen, die im Bericht interaktiv nach Ort und Jahr filtern möchten. Mit dem [PostgreSQL-Konnektor](https://learn.microsoft.com/de-de/power-query/connectors/postgresql) kannst du ausgewählte Spalten importieren.

Das sind Möglichkeiten zum Ausprobieren, keine mit dem Begleiter getesteten Programme. Starte das Programm bzw. den Notebook-Kernel **auf dem Computer mit dem Begleiter**. Ein Notebook oder Dashboard in der Cloud erreicht dessen `localhost` nicht. Wer einen Bericht veröffentlicht, gibt unter Umständen auch die darin enthaltenen Daten weiter.
