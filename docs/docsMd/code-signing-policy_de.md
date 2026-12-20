# Code-Signatur-Richtlinie

_Zuletzt aktualisiert am 21.12.2026_

---

Diese Seite beschreibt die Signatur des **PS GIS companion**. Ob ein Release signiert ist, steht in seinen Notizen auf der [Seite der Veröffentlichungen](https://github.com/barbalex/ps/releases).

## Wer was signiert

- **Windows:** Der Windows-Installer ist derzeit unsigniert.
- **macOS:** Seit der Version 0.1.12 (20.12.2026) signiert der Workflow das Installationsprogramm und die App darin mit dem Developer-ID-Zertifikat von Alexander Gabriel und lässt beide von Apple notarisieren. Frühere Versionen sind nicht signiert.
- **Linux:** Die Pakete werden nicht signiert.

## Wie eine Signatur zustande kommt

1. Ein Release ist ein Tag im [Repository](https://github.com/barbalex/ps). GitHub Actions baut die Installer daraus – auf den eigenen Computern von GitHub und nirgendwo sonst.
2. Der Workflow nennt den Signaturstatus in den Release-Notizen.

## Datenschutz

Der Begleiter synchronisiert deine Daten mit promote-species.app, sobald du dich anmeldest. Was er speichert und was er sendet, steht in der [Datenschutzerklärung](/docs/privacy-policy).

## Was die Signatur für dich bedeutet

- **Windows:** SmartScreen kann vor dem unsignierten Installer warnen. Unter **Weitere Informationen** kannst du **Trotzdem ausführen** wählen.
- **macOS:** Ein signiertes und notarisiertes Installationsprogramm öffnet Gatekeeper ohne Warnung. Eine Version von vor 0.1.12 ist nicht signiert, sie kann Gatekeeper blockieren; siehe die [Installationsanleitung](/docs/desktop-gis).
