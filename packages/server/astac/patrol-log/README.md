# Patrol Log: the bridge it needs

Patrol Log talks to an app called `robots` that you connect in LobstackOS (Store, Apps, Something Else). It can be any MCP server that offers these three actions.

| Action | Takes | Does |
|---|---|---|
| `get_robot` | `robot_id` | Reads only. How the robot is now |
| `get_sighting` | `robot_id` | Reads only. What it sees where it is |
| `go_to` | `robot_id`, `point`, `x`, `y` | Moves the robot to one point. Answers when it's there, or has given up |

Mark the two that read as read-only (`readOnlyHint: true`), and not `go_to`.

```json
{ "x": 0.0, "y": 0.0, "person_near": false, "emergency_stop": false, "seconds_since_report": 2,
  "fault": "", "battery_percent": 80, "busy": false, "blocked": ["Dock 3"] }
```

```json
{ "at": "Dock 3", "seconds_since_photo": 3, "seen": ["door open", "pallet in the aisle"] }
```

Everything but `blocked` is needed. What the robot leaves out counts as a no. `person_near` has to come from a real sensor. `at` has to be the name of the point, or the patrol stops.

## Your points

`robots/patrol.csv` has a name, x and y in metres on each line. `robots/blocked.txt` has the names to leave out today.

```
Dock 3, 4.5, -2
```

It only picks the order of the points. Getting there without hitting anything is up to the robot's own navigation. Patrol Log isn't a safety system, and nothing in it replaces an emergency stop or a fence.
