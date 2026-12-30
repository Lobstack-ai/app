/**
 * The phone's runtime: the same `Store` and `Actions` as the desktop, fed by a
 * transport the phone picks.
 *
 * P7 (this file today) has one: the fixtures, as `?fixtures=1` gives the
 * desktop. P8 adds `PhoneTransport`, which answers the same methods from the
 * synced cache (docs: the Phase 2 iPhone spec, §2.5), and this is the one
 * place that changes.
 */
import type { MethodName, MethodParams, MethodResults } from '@harness/core';
import { FixtureTransport, fixturesRequested } from '../client/fixtures.js';
import { createRuntime, type AppRuntime } from '../state/app.js';

/** The fixture device that stands for this phone in the sample account. */
export const FIXTURE_PHONE_ID = 'dev_iphone';

/**
 * The desktop fixtures, seen from the phone.
 *
 * The sample account's device list is written from the Mac's point of view:
 * the Mac is `current`. On the phone the iPhone is, which is what
 * `PhoneTransport` will answer too, so that one answer is turned round here.
 * Everything else is the desktop fixture, unchanged.
 */
export class PhoneFixtureTransport extends FixtureTransport {
  override async request<M extends MethodName>(method: M, params: MethodParams[M]): Promise<MethodResults[M]> {
    const out = await super.request(method, params);
    if (method === 'devices.list') {
      const list = out as MethodResults['devices.list'];
      return { ...list, devices: list.devices.map((d) => ({ ...d, current: d.id === FIXTURE_PHONE_ID })) } as MethodResults[M];
    }
    if (method === 'account.get') {
      const view = out as MethodResults['account.get'];
      return (view.account ? { ...view, account: { ...view.account, deviceId: FIXTURE_PHONE_ID } } : view) as MethodResults[M];
    }
    return out;
  }
}

/** Whether this phone build has anything to show yet: in P7, only the fixtures. */
export function phoneDataAvailable(search = globalThis.location?.search ?? ''): boolean {
  return fixturesRequested(search);
}

export function createPhoneRuntime(): AppRuntime {
  return createRuntime({ transport: new PhoneFixtureTransport() });
}
