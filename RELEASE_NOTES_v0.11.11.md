A sharper, redesigned Windows installer, and a more reliable signed build.

## The Windows installer

The installer's side panel and header are redrawn: the Lobstack mark large on a dark panel, the name in plain type, and the app's one-line description.
- The artwork is drawn at twice its old size, so it stays sharp on laptops that run Windows at 150% or 200% scaling, where it used to look soft.

## Signing

The Windows installer and app are still signed, and the Mac app is still signed and notarized.
- The build now downloads Microsoft's signing component itself and checks it against Microsoft's published fingerprint before signing. A corrupted download used to stop a Windows build at the signing step.
- While the signing certificate is new, Windows SmartScreen may still say it protected your PC. Choose More info: it names the publisher, Brandon Crenshaw. Then Run anyway. This fades as the certificate builds reputation.

## Upgrading

Nothing else changes: your bots, threads, keys and settings are untouched, and the database doesn't change. An installed copy updates itself as before.
