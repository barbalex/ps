# Using files offline

_Last updated: 1 Dec 2026_

---

## What it is

arten-fördern.app syncs your data to your device. For files, that is only the entry: name, size, date. The file itself – the image, the PDF, the document – the app loads only when you open it, and from the network. Offline, it is missing. With "available offline" you store the files you need in the field on your device beforehand. The preview and the file itself are then there without a connection.

## Requirement: the project setting

Offline files are off by default. A designer or owner switches them on: in the **Project Configuration**, under **Further settings**, with **Save files locally (available offline)**.

Without this setting no file is stored offline, and the switches for marking are missing. If you switch it off later, the app deletes the project's offline files on all devices.

## Marking a file

1. Open the file in its form.
2. In the header, click the pin **Make file available offline**. The button is also in the **View file** screen.
3. The app downloads the file at once. Once it is on the device, the pin becomes a check mark: **File available offline (click to remove)**.

Another click removes the file from the device again.

Marking needs the right to edit the file: writer or higher. Files attached directly to a project or a subproject can only be marked one by one.

## Marking all files of a table

For whole tables there is a switch. It is in the form of the place level (design mode), in the section **Capabilities**: below every **Files** switch that is on follows **Files available offline** – for the places of this level, for the actions and for the checks.

The switch covers every file of the table, those added later included.

## The mark applies to the whole team

The mark belongs to the file and is synchronised. Your team sees it, and on the devices of everyone who syncs the files the app downloads the file as soon as they are online. The other way round, a mark that somebody removes disappears on all devices.

## What is stored on the device

- The file itself and a preview: for images the small picture of the list and a preview of at most 1600 × 1600 pixels, for PDFs the PDF and, if there is one, the first page as the list's picture.
- Images that are available offline are shown in this preview in the form and the file view, online too. The original is stored in full.
- Files up to 50 MB. Larger ones are skipped and shown as "too large".

## Working with them offline

- The file list shows the names with the small pictures.
- Open a file and choose **View file**: image, PDF or document is shown from the device, as online.
- **Download file** saves a file that is available offline without a connection too, for example to open it in another app.

## Seeing the status

- In the file list, an icon after the name shows the status of every file that is available offline: waiting, downloading, on the device, too large or failed.
- In the menu bar, the button with the cloud and the arrow, **Offline files**, opens an overview: how many files are stored offline, how many of them are downloading, waiting, failed or too large – and how much storage the app uses on this device.

## Good to know

- **The first download needs a connection.** Marked offline, a file is downloaded as soon as you are online again; until then its status is "waiting".
- **A failed download** is tried again as soon as you are online again or restart the app.
- **Uploading needs a connection.** Offline is about reading: viewing, opening and downloading files.
- **Install the app** on your home screen. Without installation the browser may delete the data after a week without use.
- **Signing out deletes** all offline files together with the other local data. At the next sign-in the app downloads the marked files again.
- **Download file** works without the project setting too: with a connection, for any file. The file then lands in your downloads, not in the app.
