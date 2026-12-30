import { INSTALLS_ON_FIRST_USE, ownAccountLine, type ModelDescriptor } from '@harness/core';

/**
 * The line under an outside agent in a model picker (Brandon, 2026-11-27):
 * whose account it runs on, and that it installs on first use when Lobstack
 * will install it. Never a tier or a rate: Lobstack doesn't bill it, so "$0.00"
 * would read as free. Null for an ordinary model, whose note is its tier and price.
 */
export function outsideAgentNote(m: Pick<ModelDescriptor, 'outsideAgent' | 'ownAccountVendor' | 'installsOnFirstUse'>): string | null {
  if (!m.outsideAgent) return null;
  const line = ownAccountLine(m.ownAccountVendor);
  return m.installsOnFirstUse ? `${line} · ${INSTALLS_ON_FIRST_USE}` : line;
}
