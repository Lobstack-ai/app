A coding bot's work can now reach your own folder in one click, the terminal opens again, and Settings and Conversations have clearer icons.

## Merge a bot's work into your folder

When a bot works in a folder on your computer, it works beside it, on a branch of its own, so nothing you have is touched while it works. Until now, getting that work into your folder took git. A folder with no remote had no button at all; the panel only said "Merge it with git".

- **Changes › Merge into main** now puts the files in your folder, on the branch the work was made from.
- If you have committed in the folder since, the two are joined with a merge commit.
- It never overwrites edits you have not committed. If your folder and the branch changed the same lines, nothing is merged, your folder stays exactly as it was, and the panel says so.
- Your folder needs to be on the same branch the work started from (usually main). If it is on another branch, the panel says which branch to check out.

## The terminal opens again

In 0.11.3 the terminal refused everyone with "Only the person at this computer can open its terminal", including the person at the computer. It opens for you again. Someone who reached a shared workspace from another computer is still refused, and is now told why: the workspace runs on someone else's computer.

## Smaller changes

- **Settings** has a cog icon. The old one looked like a sun.
- **Conversations** has a speech-bubble icon.
- **Repository** in the top bar hides its label on narrower windows, as Conversations and the save buttons already do.

## Upgrading

Your bots, threads, keys and settings are untouched. Nothing in the database changes.
