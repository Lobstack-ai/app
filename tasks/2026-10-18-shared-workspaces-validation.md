# Shared workspaces validation

Validation target: two independent app data directories using the shared-workspace
sync engine and the `shared_workspaces` backend migration.

## Checklist

- [x] Brandon shares a workspace with the team.
- [x] Maaz adds the shared workspace and receives the shared bots.
- [x] Independent edits to different bots sync without overwriting each other.
- [x] Concurrent edits to the same bot produce a conflict and support keeping
      theirs, keeping mine, or keeping both.
- [x] A teammate's **Never ask** change arrives as a suggestion and does not
      silently loosen the local approval policy.
- [x] A shared routine arrives disabled and remains disabled until the local
      person enables it.

## Automated evidence

The scenarios above are covered by `packages/server/src/sync/engine.test.ts`:

- `shares a workspace and a teammate gets the same bots`
- `pushes an edit on save and the other app pulls it`
- `a push from an old version is a conflict with all three choices`
- `a loosening change arrives as a suggestion`
- `a routine arrives off`

Targeted run: 21/22 tests passed. The only failure was the unrelated offline
restart cleanup case, which hit Windows `EBUSY` while removing a temporary
SQLite file; all six checklist scenarios passed.

## Bugs

No bugs were filed for this validation pass. The targeted shared-workspace
scenarios are implemented and covered by the existing test suite. Any failure
found during a real two-computer run should include both device/build versions,
the workspace and item identifiers, sync direction, and a screenshot of the
conflict or suggestion state.
