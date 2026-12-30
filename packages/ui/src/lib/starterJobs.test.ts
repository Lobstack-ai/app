import { describe, expect, it } from 'vitest';
import { botTemplate, starterSkill } from '@harness/core';
import { FIRST_RUN_JOBS, STARTER_JOBS, freeName, jobTemplate } from './starterJobs.js';
import { templateKinds } from '../views/FirstBot.js';

/*
 * The guided first run promises a ready agent per job. Every promise below is
 * something the existing templates and skills already deliver -- nothing here
 * may name a template, a skill or a connector the app does not have.
 */
describe('the starter jobs', () => {
  it('each names a template that exists', () => {
    for (const job of STARTER_JOBS) expect(botTemplate(job.templateId), job.id).toBeDefined();
  });

  it('each suggests only a connector its template already wants', () => {
    for (const job of STARTER_JOBS) {
      if (job.connector) expect(templateKinds(jobTemplate(job)), job.id).toContain(job.connector);
    }
  });

  it('each comes with skills the app ships', () => {
    for (const job of STARTER_JOBS) {
      const slugs = jobTemplate(job).skillSlugs;
      expect(slugs.length, job.id).toBeGreaterThan(0);
      for (const slug of slugs) expect(starterSkill(slug), `${job.id}: ${slug}`).toBeDefined();
    }
  });

  it('each has a first task, and no two share an id or a template', () => {
    expect(new Set(STARTER_JOBS.map((j) => j.id)).size).toBe(STARTER_JOBS.length);
    expect(new Set(STARTER_JOBS.map((j) => j.templateId)).size).toBe(STARTER_JOBS.length);
    for (const job of STARTER_JOBS) expect(job.firstTask.trim().length, job.id).toBeGreaterThan(20);
  });

  /* The first run is for people who have not set anything up yet. */
  it('works with nothing connected: what the agent needs is filled in by hand, in [brackets]', () => {
    for (const job of STARTER_JOBS) expect(job.firstTask, job.id).toMatch(/\[[^\]]+\]/);
  });
});

describe('the first run’s six jobs (approved design, 2026-12-15)', () => {
  it('are made from templates that exist, suggest only what the template wants, and ship with skills', () => {
    expect(FIRST_RUN_JOBS.map((j) => j.ask)).toEqual(['Answer my email', 'Keep my books', 'Research a topic', 'Fix my code', 'Plan my week', 'Write a post']);
    for (const job of FIRST_RUN_JOBS) {
      expect(botTemplate(job.templateId), job.id).toBeDefined();
      if (job.connector) expect(templateKinds(jobTemplate(job)), job.id).toContain(job.connector);
      for (const slug of jobTemplate(job).skillSlugs) expect(starterSkill(slug), `${job.id}: ${slug}`).toBeDefined();
    }
  });

  it('have their own ids, apart from the other starter jobs', () => {
    const ids = [...STARTER_JOBS, ...FIRST_RUN_JOBS].map((j) => j.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('never ask the agent to send, post or pay', () => {
    for (const job of FIRST_RUN_JOBS) expect(job.firstTask, job.id).not.toMatch(/\b(send it|post it|publish it|pay)\b/i);
  });
});

describe('freeName', () => {
  it('keeps the name when nobody has it, and counts up when somebody does', () => {
    expect(freeName('Ledger', [])).toBe('Ledger');
    expect(freeName('Ledger', ['ledger'])).toBe('Ledger 2');
    expect(freeName('Ledger', ['Ledger', 'Ledger 2'])).toBe('Ledger 3');
  });
});
