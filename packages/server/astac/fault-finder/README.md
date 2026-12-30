# Fault Finder: the bridge it needs

Fault Finder reads from an app called `robots` that you connect in LobstackOS (Store, Apps, Something Else). It can be any MCP server with this one action.

| Action | Takes | Does |
|---|---|---|
| `get_fault_log` | `robot_id`, `limit` | Reads only. Answers `{"faults": [...]}`, the newest ones |

Mark the action as read-only (`readOnlyHint: true`). LobstackOS refuses it otherwise.

```json
{ "code": "E12", "message": "Joint 3 too hot", "seconds_ago": 420 }
```

Each fault needs `seconds_ago` and a `code` or a `message`. The others are counted in the report and left out.

## Your own checks

Put what you know in `robots/checks.txt`, one code on each line. It's used before the general advice.

```
E12: Clean the fan on joint 3
E40: Tighten the coupling, then calibrate
```

## How it picks

Faults that follow each other within a few minutes are one group. The fault that starts the most groups is the likely first cause. It's a guess from the order, so a person decides. When two come in the same second, or it's a draw, it says so.

It can't clear a fault. It isn't a safety system, and emergency stops and fences stay in charge.
