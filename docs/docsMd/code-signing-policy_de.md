# Code-Signatur-Richtlinie

_Zuletzt aktualisiert am 15.12.2026_

---

Diese Seite beschreibt die Signatur des **PS GIS companion**. Ob ein Release signiert ist, steht in seinen Notizen auf der [Seite der Veröffentlichungen](https://github.com/barbalex/ps/releases).

## Wer was signiert

- **Windows:** Der Windows-Installer ist derzeit unsigniert.
- **macOS:** Sind die Zugangsdaten eingerichtet, signiert der Workflow die App mit dem Developer-ID-Zertifikat von Alexander Gabriel und lässt sie von Apple notarisieren. Andernfalls ist sie unsigniert.
- **Linux:** Die Pakete werden nicht signiert.

## Wie eine Signatur zustande kommt

1. Ein Release ist ein Tag im [Repository](https://github.com/barbalex/ps). GitHub Actions baut die Installer daraus – auf den eigenen Computern von GitHub und nirgendwo sonst.
2. Der Workflow nennt den Signaturstatus in den Release-Notizen.

## Datenschutz

Der Begleiter synchronisiert deine Daten mit promote-species.app, sobald du dich anmeldest. Was er speichert und was er sendet, steht in der [Datenschutzerklärung](/docs/privacy-policy).

## Was die Signatur für dich bedeutet

- **Windows:** SmartScreen kann vor dem unsignierten Installer warnen. Unter **Weitere Informationen** kannst du **Trotzdem ausführen** wählen.
- **macOS:** Gatekeeper kann eine unsignierte App blockieren; siehe die [Installationsanleitung](/docs/desktop-gis).
