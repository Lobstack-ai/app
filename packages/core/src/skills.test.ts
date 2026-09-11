import { describe, expect, it } from 'vitest';
import { parseSkillFile, renderSkillFile, slugify } from './skills.js';
import { composeSystemPrompt } from './prompt.js';

/**
 * The cases here are the ones that decide whether a pasted skill works at all.
 *
 * Two of them are about a skill that is wrong rather than right: a file with no
 * frontmatter, and a file whose frontmatter has no description. Both install,
 * because a user pasting something that works in another agent should not be
 * told their file is invalid because our reader is strict — and both warn,
 * because a skill with no description is one the model will never match.
 */

/** Exactly what /skills hands you on the clipboard. */
const LOBSTACK_SKILL = `---
name: lobstack-gateway-errors
description: "Read a Lobstack Gateway error and know whose fault it is. Use when a call returns a non-200."
license: MIT
metadata:
  title: "Gateway errors"
  version: 1.2.0
  author: lobstack
  category: gateway
  tags: [gateway, errors, debugging]
---

# Reading a Gateway error

A 402 is an exhausted allowance, not a bad key.
`;

describe('parseSkillFile', () => {
  it('reads the file the Lobstack archive hands out', () => {
    const s = parseSkillFile(LOBSTACK_SKILL);
    expect(s.slug).toBe('lobstack-gateway-errors');
    expect(s.title).toBe('Gateway errors');
    expect(s.description).toContain('whose fault it is');
    expect(s.version).toBe('1.2.0');
    expect(s.author).toBe('lobstack');
    expect(s.license).toBe('MIT');
    expect(s.category).toBe('gateway');
    expect(s.tags).toEqual(['gateway', 'errors', 'debugging']);
    expect(s.warnings).toEqual([]);
  });

  it('keeps the body and drops the frontmatter from it', () => {
    const s = parseSkillFile(LOBSTACK_SKILL);
    expect(s.body.startsWith('# Reading a Gateway error')).toBe(true);
    expect(s.body).not.toContain('license:');
  });

  it('takes name as a slug, not as a title', () => {
    // The frontmatter `name` is the directory name. A parser that treated it as
    // a display name would title every official skill "lobstack-gateway-errors".
    const s = parseSkillFile(LOBSTACK_SKILL);
    expect(s.slug).toBe('lobstack-gateway-errors');
    expect(s.title).not.toBe(s.slug);
  });

  it('installs a file with no frontmatter, and says what that costs', () => {
    const s = parseSkillFile('# Refund runbook\n\nAsk for the order id first.');
    expect(s.slug).toBe('refund-runbook');
    expect(s.body).toContain('order id');
    expect(s.warnings.join(' ')).toContain('no description');
  });

  it('warns when frontmatter exists but carries no description', () => {
    const s = parseSkillFile('---\nname: quiet\n---\n\nDo the thing.');
    expect(s.slug).toBe('quiet');
    expect(s.warnings.join(' ')).toContain('much less likely to fire');
  });

  it('prefers the dropped folder name over a heading', () => {
    // A folder drop already knows the skill's identity; a heading is a guess.
    const s = parseSkillFile('# Some Long Prose Title\n\nBody.', 'refunds');
    expect(s.slug).toBe('refunds');
  });

  it('ignores frontmatter nested deeper than the format uses', () => {
    const s = parseSkillFile(
      '---\nname: deep\ndescription: "d"\nmetadata:\n  title: "T"\n  nested:\n    evil: true\n---\n\nBody.',
    );
    expect(s.slug).toBe('deep');
    expect(s.title).toBe('T');
  });

  it('survives CRLF, which is how a file pasted from Windows arrives', () => {
    const s = parseSkillFile(LOBSTACK_SKILL.replace(/\n/g, '\r\n'));
    expect(s.slug).toBe('lobstack-gateway-errors');
    expect(s.title).toBe('Gateway errors');
  });

  it('unescapes a quoted description rather than keeping the backslashes', () => {
    const s = parseSkillFile('---\nname: q\ndescription: "He said \\"go\\"."\n---\n\nBody.');
    expect(s.description).toBe('He said "go".');
  });

  it('says so when there are no instructions at all', () => {
    const s = parseSkillFile('---\nname: empty\ndescription: "d"\n---\n');
    expect(s.warnings.join(' ')).toContain('no body');
  });
});

describe('slugify', () => {
  it('never returns an empty directory name', () => {
    expect(slugify('!!!')).toBe('skill');
    expect(slugify('')).toBe('skill');
  });

  it('collapses punctuation to single hyphens', () => {
    expect(slugify('Refunds & Returns (v2)')).toBe('refunds-returns-v2');
  });
});

describe('renderSkillFile', () => {
  it('round-trips a skill so it can leave for another agent', () => {
    const parsed = parseSkillFile(LOBSTACK_SKILL);
    const { warnings: _w, ...stored } = parsed;
    const again = parseSkillFile(renderSkillFile(stored));

    expect(again.slug).toBe(parsed.slug);
    expect(again.title).toBe(parsed.title);
    expect(again.description).toBe(parsed.description);
    expect(again.body).toBe(parsed.body);
    expect(again.tags).toEqual(parsed.tags);
  });

  it('omits fields it never had rather than emitting them blank', () => {
    const text = renderSkillFile({
      slug: 'bare',
      title: 'bare',
      description: '',
      body: 'Body.',
      version: '',
      author: '',
      license: '',
      category: '',
      tags: [],
    });
    expect(text).not.toContain('license:');
    expect(text).not.toContain('metadata:');
    expect(text).toContain('name: bare');
  });
});

/* ------------------------------------------------------------------ */
/* Skills in the prompt                                                */
/* ------------------------------------------------------------------ */

const bot = {
  name: 'Ada',
  role: 'handles refunds',
  systemPrompt: 'Be terse.',
  profileMd: 'Prefers GBP.',
};
const workspace = { name: 'Acme', knowledgeMd: 'We ship on Fridays.' };

describe('composeSystemPrompt with skills', () => {
  it('adds nothing when the bot has none', () => {
    const a = composeSystemPrompt({ bot, workspace, teammates: [] });
    const b = composeSystemPrompt({ bot, workspace, teammates: [], skills: [] });
    expect(a).toBe(b);
    expect(a).not.toContain('Your skills');
  });

  it('carries the description, because that is what makes a skill fire', () => {
    const out = composeSystemPrompt({
      bot,
      workspace,
      teammates: [],
      skills: [
        { slug: 'refunds', title: 'Refunds', description: 'Use when a refund is asked for.', body: 'Ask for the order id.' },
      ],
    });
    expect(out).toContain('## Your skills');
    expect(out).toContain('Use when a refund is asked for.');
    expect(out).toContain('Ask for the order id.');
  });

  it('keeps two skills apart instead of merging them into one blob', () => {
    const out = composeSystemPrompt({
      bot,
      workspace,
      teammates: [],
      skills: [
        { slug: 'a', title: 'A', description: 'when a', body: 'do a' },
        { slug: 'b', title: 'B', description: 'when b', body: 'do b' },
      ],
    });
    expect(out).toContain('when a');
    expect(out).toContain('when b');
    expect(out.indexOf('do a')).toBeLessThan(out.indexOf('### B'));
  });

  it('puts skills above the profile, so the volatile section stays last', () => {
    // Ordering is by how often a section changes, most stable first, because the
    // prefix is what the provider's cache keys on. A profile changes whenever
    // the bot is corrected; a skill set changes when someone adds one.
    const out = composeSystemPrompt({
      bot,
      workspace,
      teammates: [],
      skills: [{ slug: 'a', title: 'A', description: 'when a', body: 'do a' }],
    });
    expect(out.indexOf('## Your skills')).toBeLessThan(out.indexOf('## What you have learned'));
    expect(out.indexOf('## Your instructions')).toBeLessThan(out.indexOf('## Your skills'));
  });

  it('does not print a redundant slug when it matches the title', () => {
    const out = composeSystemPrompt({
      bot,
      workspace,
      teammates: [],
      skills: [{ slug: 'refunds', title: 'refunds', description: '', body: 'do it' }],
    });
    expect(out).toContain('### refunds');
    expect(out).not.toContain('refunds (refunds)');
  });
});
