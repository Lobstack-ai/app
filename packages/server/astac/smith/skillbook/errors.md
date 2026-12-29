---
name: astac-errors
description: "Read Astac checker errors and fix the cause instead of the line."
metadata:
  title: "What the checker is telling you"
  category: engineering
  tags: [astac]
---

## When to use this
`astac check` refused the program.

| It says | It means | Do |
|---|---|---|
| can't be undone, so a person has to say yes | A `!` outside `ask` | Put it in an `ask` that says what happens |
| isn't on this agent's uses line | You reached for something new | Decide whether the agent should have it. Often the answer is no |
| isn't on this agent's list | A website that isn't on `sites` | Add the host, or don't go there |
| over this agent's limit | The limit did its job | Look at what it was trying to do before you raise it |
| needs a type | `let xs = []` | `var xs: List[Text] = []` |
| has to cover every choice | A `match` without one of them | Add it. Don't reach for `else` on your own enum |
| found '/' or a strange letter | `/* */`, `;` or `=>` from another language | Astac has `//` comments and one statement on each line |

Fix one, check again. The second message is often about the first.
