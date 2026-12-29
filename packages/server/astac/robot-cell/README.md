# Robot Cell: the bridge it needs

Robot Cell talks to an app called `robots` that you connect in LobstackOS (Store, Apps, Something Else). It can be any MCP server that offers these three actions, for example one in front of ROS 2 or of the maker's own system.

| Action | Takes | Does |
|---|---|---|
| `get_fleet` | `limit` | Reads only. Answers `{"robots": [...]}` |
| `send_to_charger` | `robot_id` | Moves that robot to its charger |
| `start_job` | `robot_id`, `job` | Starts one job |

Each robot in the answer needs all of these. One that leaves something out is left alone.

```json
{ "id": "arm-1", "person_near": false, "emergency_stop": false, "seconds_since_report": 2,
  "fault": "", "hours_since_service": 120, "battery_percent": 64, "busy": false }
```

`person_near` has to come from a real sensor. Robot Cell isn't a safety system, and nothing in it replaces an emergency stop, a light curtain or a fence.
