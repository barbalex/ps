# Code signing policy

_Last updated: 21 December 2026_

---

This page describes signing of the **PS GIS companion**. The notes on the [releases page](https://github.com/barbalex/ps/releases) say whether each release is signed.

## Who signs what

- **Windows:** the installer is currently unsigned.
- **macOS:** since version 0.1.12 (20 December 2026), the workflow signs the installer and the app in it with Alexander Gabriel's Developer ID certificate and submits them to Apple for notarization. Earlier versions are not signed.
- **Linux:** the packages are not signed.

## How a signing comes about

1. A release is a tag in the [repository](https://github.com/barbalex/ps). GitHub Actions builds the installers from it, on GitHub's own computers and nowhere else.
2. The workflow reports the signing status in the release notes.

## Privacy

The companion synchronizes your data with promote-species.app once you have signed in. What it stores, and what it sends, is in the [privacy policy](/docs/privacy-policy).

## What the signature means for you

- **Windows:** SmartScreen may warn about the unsigned installer. Under **More info**, you can choose **Run anyway**.
- **macOS:** a signed and notarized installer opens without a warning from Gatekeeper. Gatekeeper may block an earlier version, which is not signed; see the [installation instructions](/docs/desktop-gis).
