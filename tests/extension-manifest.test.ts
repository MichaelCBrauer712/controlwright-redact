import { createHash, createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** The ID the extension has in Chrome. It comes from the public key in the manifest, so it must not change. */
export const PINNED_EXTENSION_ID = 'nemcpibioikcnoboigaaeaiohodlafac';

const manifest = JSON.parse(readFileSync('src/extension/manifest.json', 'utf8')) as { key?: string; version: string };

function idFromKey(key: string): string {
  const hex = createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32);
  return [...hex].map((c) => String.fromCharCode('a'.charCodeAt(0) + parseInt(c, 16))).join('');
}

describe('extension manifest', () => {
  it('carries a public key, so the extension keeps one ID in every folder it is loaded from', () => {
    expect(manifest.key).toBeTruthy();
    const pub = createPublicKey({ key: Buffer.from(manifest.key!, 'base64'), format: 'der', type: 'spki' });
    expect(pub.asymmetricKeyType).toBe('rsa');
    expect(pub.asymmetricKeyDetails?.modulusLength).toBe(2048);
  });

  it('gives the pinned ID', () => {
    expect(idFromKey(manifest.key!)).toBe(PINNED_EXTENSION_ID);
  });

  it('keeps the version a placeholder that the build fills in', () => {
    expect(manifest.version).toBe('__VERSION__');
  });
});
