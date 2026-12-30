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
  /** At its spending cap, or switched off by Lobstack. */
  paused: 'cap' | 'off' | null;
}

export interface CloudView {
  /** `unavailable`: not offered to this person yet, or the site has none. `plan`: it comes with a plan they don't have. */
  status: 'plan' | 'signed-out' | 'again' | 'offline' | 'unavailable' | 'ready';
  computer: CloudComputer | null;
  /** What one would cost. Null when there is one, or it cannot be had. */
  offer: { pricePerHour: number; capUsd: number } | null;
  /** The page that opens it, on any screen. */
  openUrl: string;
}

const STATES: readonly string[] = ['new', 'asleep', 'awake', 'broken'];

/** The site's answer, or null when it is not one. */
export function parseCloud(body: unknown): Pick<CloudView, 'status' | 'computer' | 'offer'> | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { available?: unknown; computer?: unknown; firstCapUsd?: unknown; pricePerHour?: unknown; needsPlan?: unknown };
  if (b.available === false && b.needsPlan === true) return { status: 'plan', computer: null, offer: null };
  if (b.available !== true) return b.available === false ? { status: 'unavailable', computer: null, offer: null } : null;
  if (b.computer === null) {
    const [pricePerHour, capUsd] = [b.pricePerHour, b.firstCapUsd];
    /* Never offered without its price. */
    if (typeof pricePerHour !== 'number' || typeof capUsd !== 'number') return null;
    return { status: 'ready', computer: null, offer: { pricePerHour, capUsd } };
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
      paused: c.paused === 'cap' || c.paused === 'off' ? c.paused : null,
    },
  };
}
