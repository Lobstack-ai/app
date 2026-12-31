/**
 * This person's cloud computer, as lobstack.ai tells it (`/api/v1/cloud/computers`).
 * One each. The daemon asks with the key from Log In with Lobstack, which can
 * look and make one; opening it, its cap and deleting it are done on the site.
 */
export interface CloudComputer {
  id: string;
  name: string;
  /** `quiet-otter-48213.lobstack.cloud` */
  address: string;
  /** `new`: being set up. `broken`: it would not start. */
  state: 'new' | 'asleep' | 'awake' | 'broken';
  /** At its own cap; its team's hours used up; its plan without Cloud; or switched off by Lobstack. */
  paused: 'cap' | 'hours' | 'plan' | 'off' | null;
}

/** Who runs the computers for Lobstack, and where. The person agrees to it by name before one is made; lobstack.ai checks the id. */
export const CLOUD_HOST = { id: 'fly.io', name: 'Fly.io', where: 'the United States' } as const;

export interface CloudView {
  /** `unavailable`: not offered to this person yet, or the site has none. `plan`: it comes with a plan they don't have. */
  status: 'plan' | 'signed-out' | 'again' | 'offline' | 'unavailable' | 'ready';
  computer: CloudComputer | null;
  /** What one would cost. Null when there is one, or it cannot be had. */
  offer: { pricePerHour: number; capUsd: number; /** Awake hours a month the plan includes, shared by the team. Null while it is being tried, when nobody is charged. */ includedHours: number | null } | null;
  /** The page that opens it, on any screen. */
  openUrl: string;
}

const STATES: readonly string[] = ['new', 'asleep', 'awake', 'broken'];

/** The site's answer, or null when it is not one. */
export function parseCloud(body: unknown): Pick<CloudView, 'status' | 'computer' | 'offer'> | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { available?: unknown; computer?: unknown; firstCapUsd?: unknown; pricePerHour?: unknown; needsPlan?: unknown; includedHours?: unknown };
  if (b.available === false && b.needsPlan === true) return { status: 'plan', computer: null, offer: null };
  if (b.available !== true) return b.available === false ? { status: 'unavailable', computer: null, offer: null } : null;
  if (b.computer === null) {
    const [pricePerHour, capUsd] = [b.pricePerHour, b.firstCapUsd];
    /* Never offered without its price. */
    if (typeof pricePerHour !== 'number' || typeof capUsd !== 'number') return null;
    return { status: 'ready', computer: null, offer: { pricePerHour, capUsd, includedHours: typeof b.includedHours === 'number' && b.includedHours > 0 ? b.includedHours : null } };
  }
  const c = b.computer as Partial<Record<keyof CloudComputer, unknown>> | undefined;
  if (!c || typeof c.id !== 'string' || typeof c.address !== 'string' || typeof c.state !== 'string' || !STATES.includes(c.state)) return null;
  return {
    status: 'ready',
    offer: null,
    computer: {
      id: c.id,
      name: typeof c.name === 'string' && c.name ? c.name.slice(0, 60) : 'My cloud computer',
      address: c.address.slice(0, 200),
      state: c.state as CloudComputer['state'],
      /* A reason this app doesn't know yet is still a pause. */
      paused: c.paused === 'cap' || c.paused === 'hours' || c.paused === 'plan' ? c.paused : c.paused ? 'off' : null,
    },
  };
}
