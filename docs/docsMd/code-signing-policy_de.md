# Code-Signatur-Richtlinie

_Zuletzt aktualisiert am 15.12.2026_

---

Die Installer des **PS GIS companion** für macOS und Windows werden signiert, bevor ein Release erscheint. Diese Seite sagt, von wem und wie. Ob ein Release signiert ist, sagt er in seinen Notizen auf der [Seite der Veröffentlichungen](https://github.com/barbalex/ps/releases).

Kostenlose Codesignatur bereitgestellt von [SignPath.io](https://signpath.io), Zertifikat von der [SignPath Foundation](https://signpath.org) («Free code signing provided by SignPath.io, certificate by SignPath Foundation»).

## Wer was signiert

- **Windows:** Der Installer wird von der [SignPath Foundation](https://signpath.org) signiert. Die Foundation signiert Open-Source-Projekte kostenlos – unter ihrem eigenen Namen, nicht unter dem des Projekts. Signiert wird der Installer selbst; die Dateien, die er installiert, bleiben, wie der Workflow sie gebaut hat.
- **macOS:** Die App wird mit dem Developer-ID-Zertifikat von Alexander Gabriel signiert und von Apple notarisiert.
- **Linux:** Die Pakete werden nicht signiert.

## Wie eine Signatur zustande kommt

1. Ein Release ist ein Tag im [Repository](https://github.com/barbalex/ps). GitHub Actions baut die Installer daraus – auf den eigenen Computern von GitHub und nirgendwo sonst.
2. Der Workflow übergibt der Foundation den Windows-Installer, wie er gebaut wurde. Die Foundation prüft, dass die Datei aus diesem Workflow stammt.
3. Alexander Gabriel gibt die Signaturanfrage auf signpath.io frei. Ohne diese Freigabe wird nichts signiert und kein Release gemacht.

## Rollen

- **Autoren**, die den Code ändern dürfen: Alexander Gabriel
- **Freigebende**, die jede Signaturanfrage freigeben: Alexander Gabriel

Alle mit Zugriff auf das Repository und auf das Signaturprojekt verwenden eine Zwei-Faktor-Authentifizierung.

## Datenschutz

Der Begleiter synchronisiert deine Daten mit promote-species.app, sobald du dich anmeldest. Was er speichert und was er sendet, steht in der [Datenschutzerklärung](/docs/privacy-policy).

## Was die Signatur für dich bedeutet

- **Windows:** Einige Tage nach einem Release kann Windows die Warnung von SmartScreen noch zeigen. Unter **Weitere Informationen** lässt sich der Installer trotzdem ausführen.
- **macOS:** Beim ersten Start fragt macOS, ob du den Begleiter öffnen möchtest. Wähle **Öffnen**.
