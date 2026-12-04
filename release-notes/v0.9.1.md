Signing in with Lobstack now shows that you're signed in, approvals show what a bot is really asking to do, and a sharper app icon on Windows.

## Sign in with Lobstack

- **You can see you're signed in.** Settings › AI engine shows which Lobstack account the app is using and the end of its key, with **Switch account** and **Sign out**. The big **Sign in with Lobstack** button only appears when you're not signed in.
- **One sign-in at a time.** While a sign-in is waiting for you in the browser, every place that offers it shows the same code, and pressing again doesn't start another. Before, each press made a new key.
- **The app comes back.** When you approve in the browser, the Lobstack window comes to the front and says who you're connected to, and the credit you got if you're new.
- **If something goes wrong:** when the browser doesn't open, the link is shown with a Copy button. If the sign-in fails or runs out of time, there's **Try again** and **Use an API key instead**. If Lobstack can't be reached after you've signed in, the app says so and offers **Retry**. It doesn't ask you to sign in again.
- **Pasting a key** is now under **Use an API key instead**.
- **Signing out** removes the key from this computer. The key is still listed in the Console until you revoke it there, and switching account works the same way.

## Approvals

- **Approvals show the command itself, and why.** When a bot wants to run a command, the card leads with the bot's own reason ("Push the branch so you can open the pull request") and shows the command under it, exactly as it will run. Before, it said "Run shell" over a block of code-like text.
- **Bots change files with a diff you approve.** A bot working in a repository can now edit or create a file directly. The card shows the change as a diff — lines added in green, removed in red — and nothing is written until you approve. If the file changes on disk after you've seen the card, nothing is written and the bot is told to look again.
- **Line endings stay as they were.** A file saved with Windows line endings keeps them, and the diff shows only the lines that really changed.
- **Documents say what they are.** When a bot wants to post a document, the card reads **Post “Competitor brief” as a document** and shows you the page, instead of "Run post_document".
- Nothing changes for scheduled runs: they still can't change files unless the bot is set to **Never ask**, and they still never run commands.

## Smaller things

- The **Repository** button above a thread shows a folder icon now.
- In a diff, unchanged lines now line up with the changed lines around them.
- **The app icon is sharp on Windows.** The title bar, taskbar and tray each get an icon drawn for their exact size at every display scale. The old taskbar icon was a small image stretched to fit, which is why it looked blurry. The Lobstack logo in the sidebar stays sharp at any zoom level too.
