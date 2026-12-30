# Fleet Morning: the bridge it needs

Fleet Morning reads from an app called `robots` that you connect in LobstackOS (Store, Apps, Something Else). It can be any MCP server with this one action, for example in front of ROS 2 or of the maker's own system. If you already run Robot Cell, it's the same `get_fleet`.

| Action | Takes | Does |
|---|---|---|
| `get_fleet` | `limit` | Reads only. Answers `{"robots": [...]}` |

Mark the action as read-only (`readOnlyHint: true`). LobstackOS refuses it otherwise.

```json
{ "id": "arm-1", "emergency_stop": false, "seconds_since_report": 2,
  "fault": "", "hours_since_service": 120, "battery_percent": 64 }
```

Send `"fault": ""` when there isn't one. What a robot leaves out is written in the report as something to look at.

Tickets go out by email, each after its own yes. The same trouble isn't sent twice, and one that was fixed and comes back gets a new ticket. A robot that has been quiet for more than 15 minutes gets no ticket, because what it last said may be old.

Fleet Morning isn't a safety system. Emergency stops and fences stay in charge.
