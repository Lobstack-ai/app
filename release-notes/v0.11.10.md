Lobstack is now code-signed: the Windows installer and app are signed, and the Mac app is signed and notarized by Apple.

## Windows

The installer, the app and its uninstaller are signed through Microsoft's Azure Artifact Signing.
- Windows names the publisher, Brandon Crenshaw, verified by Microsoft, instead of "Unknown publisher".
- SmartScreen also weighs a certificate's reputation, and a new one starts with none, so for the first weeks Windows may still say it protected your PC. Choose More info: it names the publisher. Then Run anyway.

## macOS

The app and the disk image are signed with an Apple Developer ID and notarized by Apple.
- Open it like any other app. There is no "Apple could not verify…" message and no trip to Privacy & Security to press Open Anyway.

## Linux

The AppImage and the .deb are unchanged. Linux never asked.

## Upgrading

Nothing else changes in this release: your bots, threads, keys and settings are untouched, and the database doesn't change. An installed copy updates itself as before. Under Settings › Updates, the line that said "This build is not code-signed" is gone on Windows and macOS.
