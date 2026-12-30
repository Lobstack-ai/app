# Bin Counter: the bridge it needs

Bin Counter reads from an app called `vision` that you connect in LobstackOS (Store, Apps, Something Else). It can be any MCP server with this one action, in front of whatever counts for you.

| Action | Takes | Does |
|---|---|---|
| `get_counts` | `limit` | Reads only. Answers `{"bins": [...]}` |

Mark the action as read-only (`readOnlyHint: true`). LobstackOS refuses it otherwise.

```json
{ "bin": "A1", "item": "M4 bolt", "count": 12, "confidence": 0.93, "seconds_since_photo": 40 }
```

`confidence` goes from 0 to 1. A bin that leaves something out is one to count by hand. An item can be in several bins.

## Your stock list

`stock/list.csv`: the item, how many to keep at least, how many to order, and the supplier's email. No commas inside a name.

```
M4 bolt, 50, 200, orders@boltco.example
```

Something that was ordered isn't ordered again until the camera counts enough of it. It isn't a safety system. Emergency stops and fences stay in charge.
