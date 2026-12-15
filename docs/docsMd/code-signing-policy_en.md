# Code signing policy

_Last updated: 15 December 2026_

---

The installers of the **PS GIS companion** for macOS and Windows are signed before a release is published. This page says by whom, and how. Whether a release is signed is said in its notes on the [releases page](https://github.com/barbalex/ps/releases).

Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org).

## Who signs what

- **Windows:** the installer is signed by the [SignPath Foundation](https://signpath.org). The Foundation signs open-source projects for free, under its own name — not under the project's. It signs the installer itself; the files it installs stay as the workflow built them.
- **macOS:** the app is signed with the Developer ID certificate of Alexander Gabriel and notarized by Apple.
- **Linux:** the packages are not signed.

## How a signing comes about

1. A release is a tag in the [repository](https://github.com/barbalex/ps). GitHub Actions builds the installers from it, on GitHub's own computers and nowhere else.
2. The workflow hands the Windows installer to the Foundation as it was built. The Foundation checks that the file comes from this workflow.
3. Alexander Gabriel approves the signing request on signpath.io. Without the approval nothing is signed, and no release is made.

## Roles

- **Authors**, who may change the code: Alexander Gabriel
- **Approvers**, who approve every signing request: Alexander Gabriel

Everyone with access to the repository and to the signing project uses two-factor authentication.

## Privacy

The companion synchronizes your data with promote-species.app once you have signed in. What it stores, and what it sends, is in the [privacy policy](/docs/privacy-policy).

## What the signature means for you

- **Windows:** for some days after a release, Windows may still show the SmartScreen warning. Under **More info** the installer runs all the same.
- **macOS:** at the first start, macOS asks whether you want to open the companion. Choose **Open**.
