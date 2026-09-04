# UX flows

Every screen of the product, captured step by step against a running daemon.
Nothing here is a mockup: each frame is the real client driving the real
protocol, with the daemon serving the client from a single origin exactly as the
container does.

- [Desktop · dark](./desktop-dark/README.md)
- [Phone · dark](./mobile-dark/README.md)

Regenerate:

```bash
pnpm --filter @harness/ui build
node scripts/record-flows.mjs                                  # desktop, dark
node scripts/record-flows.mjs --theme=light
node scripts/record-flows.mjs --mobile --only=conversation,approvals
```
