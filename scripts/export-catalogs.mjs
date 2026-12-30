#!/usr/bin/env node
/**
 * The app's connector and skill catalogues, as JSON, for the website.
 *
 *   pnpm export-catalogs > app-catalogs.json
 *   node scripts/export-catalogs.mjs          # the same, from anywhere
 *
 * The site's /connectors and /skills pages used to be a hand copy of these
 * lists, and nothing checked the copy. This prints them from the source the
 * app itself runs -- the connector catalogue the daemon serves, and the
 * starter skills it installs -- so the site can generate its pages from what
 * ships (lobstack's `scripts/sync-app-catalogs.mjs` reads this).
 *
 * No build needed: the TypeScript sources are loaded through tsx, which the
 * repo already has. Nothing here touches the network, a vault or a database.
 *
 * Shape (stdout, one JSON document):
 *
 *   { generatedAt, appVersion,
 *     connectors: [{ kind, label, blurb, category, categoryLabel, auth, status,
 *                    pendingNote?, transport, url?, package?,
 *                    fields: [{ key, label, secret, required }],
 *                    sampleTools, examples, icon? }],
 *     categories: [{ id, label }],
 *     useCases: [{ id, label }],
 *     skills: [{ slug, title, description, category?, tags, body, file }],
 *     agents: [{ id, name, group, groupTitle, department, role, blurb, approvalPolicy,
 *                connectors, moreConnectors, skills, outputs, schedule?, startsOn?,
 *                alwaysAsks, labs? }] }
 *
 * Each connector also carries useCases, risk (+ riskLabel), tier and, when
 * pending, blocker (+ blockerLabel).
 *
 * `icon` is the vendor's mark as the app draws it -- `{ viewBox, paths:
 * [{ d, fill?, fillRule?, clipRule? }] }`, a path with no fill inheriting the
 * text colour -- and absent for a kind with no brand. Legacy kinds (kept only
 * for rows added before their hosted replacement) are left out.
 */

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { register } from 'tsx/esm/api';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
register();

const load = (rel) => import(pathToFileURL(join(ROOT, rel)).href);

const [{ offeredCatalog }, core, marks, skillsMod] = await Promise.all([
  load('packages/server/src/connectors/catalog.ts'),
  load('packages/core/src/protocol.ts'),
  load('packages/ui/src/components/brandMarks.ts'),
  load('packages/core/src/skills.ts'),
]);
const { STARTER_SKILLS, SKILL_GROUP } = await load('packages/core/src/skill-templates.ts');
const { BOT_TEMPLATES, BOT_TEMPLATE_GROUPS } = await load('packages/core/src/templates.ts');

const appVersion = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const categories = core.CONNECTOR_CATEGORIES.map((c) => ({ id: c.id, label: c.label }));
const categoryLabel = Object.fromEntries(categories.map((c) => [c.id, c.label]));
/* The plain groups the app browses by (2026-10-29); the fine categories above stay as data. */
const groups = core.CATALOG_GROUPS.map((g) => ({ id: g.id, label: g.label }));

const connectors = offeredCatalog().map((e) => {
  const icon = marks.brandMark(e.kind);
  return {
    kind: e.kind,
    label: e.label,
    blurb: e.blurb,
    category: e.category,
    categoryLabel: categoryLabel[e.category] ?? e.category,
    group: core.CONNECTOR_GROUP[e.category],
    groupLabel: core.CATALOG_GROUP_LABELS[core.CONNECTOR_GROUP[e.category]],
    auth: e.auth,
    status: e.status,
    ...(e.pendingNote ? { pendingNote: e.pendingNote } : {}),
    ...(e.blocker ? { blocker: e.blocker, blockerLabel: core.CONNECTOR_BLOCKER_LABELS[e.blocker] } : {}),
    useCases: e.useCases,
    risk: e.risk,
    riskLabel: core.CONNECTOR_RISK_LABELS[e.risk],
    tier: e.tier,
    ...(e.custom ? { custom: true } : {}),
    transport: e.transport,
    ...(e.url ? { url: e.url } : {}),
    ...(e.package ? { package: e.package } : {}),
    fields: e.fields.map((f) => ({ key: f.key, label: f.label, secret: f.secret, required: f.required })),
    sampleTools: e.sampleTools,
    examples: e.examples,
    ...(icon ? { icon } : {}),
  };
});

const skills = STARTER_SKILLS.map((s) => {
  const p = skillsMod.parseSkillFile(s.file, s.slug);
  return {
    slug: s.slug,
    title: p.title,
    description: p.description,
    ...(p.category ? { category: p.category } : {}),
    ...(p.category && SKILL_GROUP[p.category] ? { group: SKILL_GROUP[p.category], groupLabel: core.CATALOG_GROUP_LABELS[SKILL_GROUP[p.category]] } : {}),
    tags: p.tags ?? [],
    body: p.body,
    file: s.file,
  };
});

/*
 * The agent templates, as the site's agent pages read them: the job, the
 * connectors (needed, then helpful), the skills, when it runs and what it
 * always asks. The system prompt is left out -- it is the app's to show, in
 * full and editable, at the moment someone creates the agent.
 */
const agents = BOT_TEMPLATES.map((t) => ({
  id: t.id,
  name: t.name,
  group: t.group,
  groupTitle: BOT_TEMPLATE_GROUPS.find((g) => g.id === t.group)?.title ?? t.group,
  department: t.department,
  role: t.role,
  blurb: t.blurb,
  approvalPolicy: t.approvalPolicy,
  connectors: t.connectorKinds,
  moreConnectors: t.moreConnectorKinds,
  skills: t.skillSlugs,
  outputs: t.outputs,
  ...(t.schedule ? { schedule: { cron: t.schedule.cron, label: t.schedule.label, name: t.schedule.name } } : {}),
  ...(t.startsOn ? { startsOn: t.startsOn } : {}),
  alwaysAsks: t.alwaysAsks,
  ...(t.labs ? { labs: t.labs } : {}),
}));
const useCases = core.CONNECTOR_USE_CASES.map((u) => ({ id: u.id, label: u.label }));

process.stdout.write(
  `${JSON.stringify({ generatedAt: new Date().toISOString(), appVersion, categories, groups, useCases, connectors, skills, agents }, null, 2)}\n`,
);
