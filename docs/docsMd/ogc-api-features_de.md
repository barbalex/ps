# Ebenen für ein GIS publizieren

_Zuletzt aktualisiert am 13.12.2026_

---

Als Designer oder Owner eines Projekts kannst du eine Kartebene für ein GIS wie QGIS oder ArcGIS Pro bereitstellen. Das GIS liest die Ebene über das Internet als **OGC API – Features**-Dienst.

Du kannst eigene Ebenen von Orten, Aktionen, Kontrollen und der Projektfläche publizieren, ebenso hochgeladene Ebenen. Beobachtungen kannst du nicht publizieren: ihre Daten sind importiert.

## Eine Ebene publizieren

1. Öffne das Formular der Ebene. Unterhalb der Anzeigen findest du **Publikationen**.
2. Klicke auf **+**. Die neue Publikation öffnet sich.
3. Gib ihr einen Namen. Der Name ist mit dem Projekt und der Ebene vorbefüllt, damit man deine Sammlungen im GIS erkennt.
4. Unter **Zugriff** erstellst du Zugangsdaten. Du erhältst einen Benutzernamen und ein Passwort. **Das Passwort wird nur dieses eine Mal angezeigt**: Kopiere es jetzt.
5. Füge die Dienstadresse in deinem GIS als OGC API – Features-Verbindung hinzu, mit Benutzernamen und Passwort.

Eine Ebene kann mehrmals publiziert werden. Jede Publikation ist eine eigene Sammlung.

## Was eine Publikation enthält

- **Zeilen:** welche Zeilen die Sammlung liefert. Mit **Aktuellen Filter anwenden** übernimmst du den Filter, den du gerade auf der Liste dieser Tabelle hast. Der Filter gilt für das ganze Projekt, für alle Teilprojekte. Ohne Filter werden alle Zeilen geliefert. In einem Projekt, das Datensätze validiert, lässt **Nur validierte Datensätze** Zeilen weg, die noch zu validieren oder zurückgegeben sind, jede Zeile nach ihrem eigenen Status (siehe [Validierung](/docs/validation)).
- **Eigenschaften:** was die Sammlung an jedem Objekt liefert. Am Anfang ist alles angewählt. Eine Eigenschaft, die die Ebene später dazubekommt, wird erst publiziert, wenn du sie hier anwählst.

## Gut zu wissen

- Wer die Zugangsdaten hat, sieht die publizierten Daten ohne Konto bei promote-species. Jede Zugangsdaten öffnen alle publizierten Sammlungen des Projekts. Unter **Zugriff** kannst du Zugangsdaten jederzeit widerrufen.
- Änderungen an deinen Daten erreichen das GIS beim nächsten Laden.
- Eine Ebene löschen löscht auch ihre Publikationen. Du wirst vorher gefragt.
- Publizieren geht auch offline: Die Sammlung wird ausgeliefert, sobald die Änderung synchronisiert ist.
- Du liest die Daten lieber direkt aus einer Datenbank auf deinem Computer und bearbeitest dort die Geometrien? Siehe [Geometrien mit dem eigenen GIS bearbeiten](/docs/desktop-gis).
