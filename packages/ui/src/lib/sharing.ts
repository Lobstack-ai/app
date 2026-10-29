import type { SharedItemInfo, SharedRole, SharingView } from '@harness/core';

/** "just now", "5 min ago", "2 h ago", "3 days ago". Short, because it sits in a line of other words. */
export function sharedAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

/** "Shared · edited by Maaz 2 h ago", or what is true instead. */
export function sharedLine(info: SharedItemInfo, now = Date.now()): string {
  if (info.waiting && info.version === 0) return 'Shared · new here, not sent yet';
  if (info.waiting) return 'Shared · changed here, not sent yet';
  const who = info.editedBy ?? 'a teammate';
  const when = sharedAgo(info.editedAt, now);
  return `Shared · edited by ${who}${when ? ` ${when}` : ''}`;
}

export const ROLE_WORD: Record<SharedRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
  viewer: 'Viewer',
};

/** What a role may do here, in one line. */
export const ROLE_MEANS: Record<SharedRole, string> = {
  owner: 'can share, invite, delete and stop sharing',
  admin: 'can share, invite, delete and stop sharing',
  member: 'can change agents, skills and schedules',
  viewer: 'receives changes; changes made here stay here',
};

/** Addresses from whatever someone typed: commas, spaces, new lines. Deduplicated, lower case. */
export function parseEmails(text: string): { emails: string[]; bad: string[] } {
  const parts = text
    .split(/[\s,;]+/)
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const emails: string[] = [];
  const bad: string[] = [];
  for (const p of parts) {
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p)) {
      if (!emails.includes(p)) emails.push(p);
    } else bad.push(p);
  }
  return { emails, bad };
}

/** "In step 2 min ago", "Sending 1 change…", or the problem, for the status line. */
export function sharingStatus(view: SharingView, now = Date.now()): string {
  const s = view.shared;
  if (!s) return '';
  if (s.problem) return s.problem;
  if (s.syncing) return 'Checking lobstack.ai…';
  if (s.waiting > 0) return s.waiting === 1 ? '1 change here not sent yet' : `${s.waiting} changes here not sent yet`;
  return s.lastSyncAt ? `In step · checked ${sharedAgo(s.lastSyncAt, now)}` : 'Not checked yet';
}
