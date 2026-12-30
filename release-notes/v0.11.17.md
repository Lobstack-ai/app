Your keys and your agents' browser sessions, locked down properly.

This is a security release. Nothing you use changes; what changes is how hard it is for another program on your computer, or a web page you visit, to reach the app or what it holds.

## Only the app can talk to its own engine

- Every connection to the app's engine on your computer now needs a one-time secret that is made fresh each time you open the app. It is handed over privately and never written to disk, so a web page or another program can't just connect.
- A web page you visit can no longer lock the app out of its own engine by guessing.
- A release build ignores a leftover developer setting in your environment, so it can't be switched into developer mode by accident.

## Credentials

- The key that protects your saved credentials now lives only in your operating system's credential store (Keychain, Credential Manager, Secret Service). The old key file next to your data is deleted the first time 0.11.17 opens. A copied home folder or backup is no longer enough to read your saved credentials.
- Each saved credential is tied to its own name, so one can't be swapped in for another, and a tampered entry is reported instead of quietly accepted.
- If your credential file ever can't be read, the app keeps a copy beside it and keeps the old key, so nothing that could be repaired is lost.
- A key you paste for your own provider is only ever sent to the address you saved it for. Changing the address means entering the key again. The app checks this every time it uses the key, not only when you change settings.
- Changing the engine, its address or its key is for admins only on a shared server, and the address has to be https (or this computer, for local model servers).

## Agents' browser sessions

- On macOS and Linux, new browser profiles are encrypted under a key from your OS account, as they already were on Windows. Existing profiles keep working as they were.
- The app's data folder is private to you.
- "Open in its own app" only opens documents and media. Files from the internet carry the mark that makes your OS warn before opening them.

## Worth knowing

- **Going back to an older version can't read credentials this version has re-keyed.** If you downgrade, add them again.
- **A server running the app's screens from your own computer needs the link it prints**, which includes the one-time secret. Open that link rather than a bare address.
- Building the app from source needs Node 22.14 or newer.
- The app now tells a remote server's secret apart from a server that was just down, so your secret is only put in a web address after the server has answered.
