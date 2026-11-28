import { checkLicense, openState, type LicenseState } from './license.js';

/**
 * Build time settings. A release build sets both with esbuild `define`, so nothing in the environment can change them.
 * A development run (tsx, tests) leaves them out and, unless a key is configured, works without limits.
 */
declare const __LICENSE_PUBKEY__: string | undefined;
declare const __ENFORCE_LICENSE__: boolean | undefined;

export const ENFORCED: boolean = typeof __ENFORCE_LICENSE__ === 'boolean' ? __ENFORCE_LICENSE__ : false;
export const PUBLIC_KEY: string = typeof __LICENSE_PUBKEY__ === 'string' ? __LICENSE_PUBKEY__ : '';

/** The state for a key under this build's rules. */
export async function stateFor(key: string | null | undefined, now = new Date()): Promise<LicenseState> {
  if (!ENFORCED) return openState();
  if (!PUBLIC_KEY) {
    return { ...(await checkLicense(null, 'x', now)), message: 'This build enforces licenses but has no public key. Rebuild with CW_LICENSE_PUBKEY set.' };
  }
  return checkLicense(key, PUBLIC_KEY, now);
}
