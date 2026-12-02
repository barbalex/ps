# Karten offline nutzen

_Zuletzt aktualisiert am 2.12.2026_

---

## Wozu?

Offline fehlt auf der Karte alles, was erst pro Kachel aus dem Netz geladen wird: die Hintergrundkarte, eigene Kachelebenen, WMS- und WFS-Ebenen. Deine eigenen Ebenen und hochgeladene Vektor-Ebenen funktionieren auch ohne Verbindung – sie liegen bereits auf deinem Gerät. Mit den Offline-Karten lädst du einen Kartenausschnitt zusammen mit den Ebenen, die du brauchst, vorab herunter.

## Einen Ausschnitt herunterladen

1. Öffne die Karte und verschiebe und zoome sie, bis der Ausschnitt passt, den du offline brauchst. Der Ausschnitt ist immer das, was du gerade siehst.
2. Öffne im Ebenen-Menü den Abschnitt **Offline-Karten** und wähle **Kartenbereich herunterladen**. Das Menü wechselt zur Ansicht **Offline-Karten** mit den Reitern **Herunterladen** und **Heruntergeladen**. Die Karte bleibt sichtbar: Verschieben und Zoomen ändert den Ausschnitt, die Zahlen im Menü zählen laufend mit.
3. Im Reiter **Herunterladen**:
   - **Name**: standardmässig das heutige Datum. Ändere ihn, wenn du mehrere Ausschnitte brauchst.
   - **Ebenen**: jede Ebene, die heruntergeladen werden darf, mit einem Kontrollkästchen und ihrer eigenen Stufe. Die auf der Karte aktiven Ebenen sind bereits angekreuzt, die Hintergrundkarte ist dabei. WMS-Ebenen sind dabei, wenn ihr Dienst das Herunterladen erlaubt; ihre Grösse und Dauer werden an fünf Kacheln des Ausschnitts gemessen. WFS-Ebenen ebenso: Bei ihnen wird gezählt, wie viele Objekte der Ausschnitt enthält, und daraus Grösse und Dauer geschätzt.
   - **Bis Stufe**: bis wo hinein die Ebene geladen wird. Daneben steht, was der Ausschnitt auf dieser Stufe kostet: Kacheln, Grösse und geschätzte Dauer. **Stufen anzeigen** listet jede Stufe mit Metern pro Pixel, Kacheln und der Summe bis dahin.
   - Darunter: das Budget der Anbieter, die eines haben, der freie Speicher des Geräts und das Total.
4. Wähle **Herunterladen**. Der Fortschritt erscheint als Benachrichtigung, und die Ansicht wechselt zu **Heruntergeladen**.

## Die Stufen richtig wählen

Die Stufe entscheidet, wie viele Details du offline siehst – und wie gross der Download wird. Jede Stufe zeigt viermal so viele Kacheln wie die vorige.

| Stufe | Meter pro Pixel | Was du erkennst |
| ----- | --------------- | --------------- |
| 14    | 6.5             | Dörfer, Hauptstrassen, Felder |
| 16    | 1.6             | einzelne Gebäude, Wege |
| 17    | 0.8             | einzelne Bäume |
| 18    | 0.4             | Details von Gebäuden |

Für einen Ausschnitt von 10 km × 10 km hat eine Ebene bis Stufe 16 etwa 880 Kacheln (rund 22 MB), bis Stufe 17 rund 3'300 (82 MB) und bis Stufe 18 rund 12'700 (317 MB). Deshalb beginnt eine Ebene bei Stufe 17 und ein Luftbild bei 18. Über die heruntergeladene Stufe hinaus kannst du trotzdem weiter zoomen: Die Karte vergrössert dann die Kacheln der letzten geladenen Stufe, bis drei Stufen weit.

## Hintergrundkarten in der Schweiz und im Ausland

Die acht Hintergrundkarten verbinden jeweils eine Schweizer Karte mit einer Karte fürs Ausland. In der Schweiz hast du die Wahl zwischen der Landeskarte in Farbe, Grau, Dunkel oder Winterdarstellung, der TLM-Karte in Farbe oder Grau, dem Relief und dem Luftbild. Die Schweizer Karte endet an der Landesgrenze, auch wenn eine Kachel über die Grenze reicht. Ausserhalb siehst du OpenStreetMap, CARTO oder beim Luftbild Esri. Das Luftbild kannst du auch ohne Esri-Schlüssel wählen: In der Schweiz siehst du das Luftbild von swisstopo, ausserhalb OpenStreetMap.

Die TLM-Karten und das Relief erscheinen ab Stufe 9. Sie sind transparent, deshalb liegt die Karte des Anbieters fürs Ausland auch darunter. Unterhalb von Stufe 9 siehst du nur dessen Karte. Die anderen Schweizer Karten sind deckend: Nur an der Grenze brauchen sie Kacheln beider Anbieter. Beim Download werden die Kacheln pro Anbieter gezählt; nur die Kacheln von CARTO oder Esri zählen für deren Budget.

Auch bei einem Ausschnitt mitten in der Schweiz kann eine Kachel auf einer tiefen Zoomstufe über die Grenze reichen. Dann braucht sie beide Quellen. Jede Quelle behält ihre eigene höchste Stufe: CARTO reicht ausserhalb der Schweiz bis Stufe 20, auch wenn die Schweizer Karte bei 19 endet.

## Budgets

Manche Anbieter rechnen jede Kachel als Anfrage, und das Kontingent der App gilt für alle Nutzer gemeinsam. Darum begrenzt ein Download diese Anbieter (heute CARTO und Esri) auf 20'000 Kacheln pro Ausschnitt. Die Zeile unter den Ebenen zeigt, wie viel davon der Ausschnitt braucht, und **Warum?** erklärt es. Ist das Budget überschritten, bleibt **Herunterladen** deaktiviert, bis du eine Stufe senkst oder den Ausschnitt verkleinerst. Kostenlose Anbieter wie swisstopo haben kein Budget: Dort ist nur der freie Speicher des Geräts die Grenze.

## Im Feld

- Heruntergeladene Kacheln kommen immer vom Gerät, auch online. Sie sind sofort da und kosten keine Daten.
- WMS-Ebenen fragt die Karte online zuerst beim Server nach – ihre Bilder ändern sich (Parzellen, Schutzgebiete). Offline, bei instabiler Verbindung oder wenn der Server nicht antwortet, zeigt sie die Karte vom Gerät.
- WFS-Ebenen zeigen offline die heruntergeladenen Objekte, mit ihren Infos: Ein Klick darauf öffnet die Eigenschaften wie online. Ausserhalb der heruntergeladenen Ausschnitte zeigt eine WFS-Ebene offline nichts.
- Ohne Verbindung zeigt ein Hinweis oben auf der Karte **Offline** und den Ausschnitt, in dem du dich befindest. Die Umrisse der heruntergeladenen Ausschnitte werden eingeblendet. Ausserhalb von ihnen bleibt die Karte leer.
- Bei instabiler Verbindung passiert dasselbe von selbst: Die Karte zeigt **Verbindung instabil**, nimmt was möglich ist vom Gerät und belastet die Leitung nicht mit Kacheln.
- Der Schalter **Karten nur vom Gerät laden** (oben in der Ansicht Offline-Karten) hält die Karte ganz vom Netz fern, egal wie die Verbindung ist. Das spart im Feld Daten und Akku.

## Verwalten

Der Reiter **Heruntergeladen** listet jeden Ausschnitt mit Grösse, Alter und den Ebenen mit ihren Stufen.

- **Anzeigen** zoomt die Karte auf den Ausschnitt. Hat die aktuelle Hintergrundkarte dort keine heruntergeladenen Kacheln, ein Ausschnitt aber eine andere, wirst du gefragt, ob sie eingeschaltet werden soll.
- **Aktualisieren** holt die Kacheln neu, die sich beim Anbieter geändert haben. Das geht nur mit Verbindung.
- **Entfernen** löscht den Ausschnitt vom Gerät und gibt den Speicher frei.
- Ein unterbrochener Download lässt sich mit **Fortsetzen** weiterladen.
- **Ebene geändert – aktualisieren** sagt, dass sich die Konfiguration einer Ebene seit dem Download geändert hat (etwa die Transparenz einer WMS-Ebene). **Aktualisieren** lädt die Ebene mit der heutigen Konfiguration neu herunter.

## Eigene Anbieter

Fügst du eine Kachelebene hinzu, bietet das **+** (Kachelebene hinzufügen) unter **Anbieter** vorgefertigte Einträge an: die Landeskarten von swisstopo in Farbe, Grau und Winterdarstellung, die TLM-Karten in Farbe und Grau, Relief und Luftbild sowie CARTO, Esri Luftbild und MapTiler. Sie füllen die URL-Vorlage, die Attribution und die Offline-Einstellungen aus. Bei den kostenpflichtigen setzt du deinen eigenen API-Schlüssel an die Stelle `{key}`. Mit einem eigenen Schlüssel zahlst du selbst und entscheidest über das Budget. Der Schlüssel liegt in der URL und ist für alle Mitglieder des Projekts sichtbar: Beschränke ihn im Anbieter-Dashboard auf promote-species.app. Enthält eine Ebene einen Schlüssel der App, gilt in jedem Fall das Budget der App.

Was offline erlaubt ist, legst du im Config-Tab einer Kachelebene und im Formular eines WMS- oder WFS-Dienstes unter **Offline-Karten** fest:

- **Herunterladen erlaubt**: darf die Ebene heruntergeladen werden? Standard: nein.
- **Cache-Dauer (Tage)**: wie lange die Kacheln auf einem Gerät bleiben dürfen. Leer: unbegrenzt.
- **Max. Zoom für Offline-Downloads**: nur setzen, wenn der Anbieter die Stufe begrenzt.
- **Budget (Kacheln pro Ausschnitt)**: rechnet der Anbieter pro Kachel ab? Dann hier begrenzen.

Prüfe, ob dein Anbieter das Herunterladen erlaubt. Der Kachelserver von OpenStreetMap verbietet die Offline-Nutzung. Nutzt eine Hintergrundkarte OpenStreetMap im Ausland oder als Unterlage, lassen sich diese Kacheln nicht herunterladen, die Schweizer Karte von swisstopo aber schon.

Erlaubt ein Anbieter der App nicht, seine Kacheln zu lesen, lässt sich seine Ebene nicht herunterladen – auf der Karte bleibt sie sichtbar, und die Ansicht weist darauf hin.

WMS-Ebenen laden sich herunter wie Kachelebenen: Mit **Herunterladen erlaubt** im Formular des WMS-Dienstes erscheinen sie im Reiter **Herunterladen**. Ein WMS berechnet jede Kachel auf Anfrage, darum lädt ein Download nur zwei Kacheln gleichzeitig pro Dienst – ein grosser Ausschnitt braucht seine Zeit, die geschätzte Dauer steht daneben. WFS-Ebenen erscheinen im Reiter **Herunterladen**, sobald im Formular des WFS-Dienstes **Herunterladen erlaubt** eingeschaltet ist. Die App fragt den Dienst, wie viele Objekte der Ausschnitt enthält, und schätzt daraus Grösse und Dauer; sie lädt die Objekte in mehreren Anfragen, damit auch ein grosser Ausschnitt nicht eine einzige riesige Antwort wird. Mehr als 50'000 Objekte in einem Ausschnitt lädt die App nicht herunter – dann den Ausschnitt verkleinern oder die Ebene weglassen.

## Gut zu wissen

- **Einige Karten laufen ab.** CARTO erlaubt Kacheln auf dem Gerät nur 30 Tage. Die App aktualisiert solche Ausschnitte von selbst, wenn sie fällig sind und du online bist. Sonst werden sie nach 30 Tagen entfernt; dann lade sie mit **Aktualisieren** neu herunter.
- **Installiere die App** auf den Startbildschirm oder Home-Screen. Ohne Installation kann der Browser die Daten nach einer Woche ohne Nutzung löschen.
- **Abmelden löscht** alle heruntergeladenen Karten mit den übrigen lokalen Daten.
- **Beim Herunterladen muss die App offen bleiben.** Ein unterbrochener Download lässt sich später fortsetzen.
- Die Info per Klick auf eine WMS-Ebene braucht immer eine Verbindung.
- **WFS-Ebenen werden pro Ausschnitt gezählt.** Die Zahl neben der Ebene ist, was der Dienst für den Ausschnitt meldet; ändert sich der Ausschnitt, wird neu gezählt.
