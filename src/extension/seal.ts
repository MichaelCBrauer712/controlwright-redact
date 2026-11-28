/** Encrypt a short text with a passphrase (PBKDF2 then AES-GCM). Used for the client list, so it never sits in the browser profile in the clear. */
const b64 = (u: Uint8Array): string => btoa(String.fromCharCode(...u));
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function seal(plain: string, passphrase: string, iterations = 250_000): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, iterations);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain)));
  return JSON.stringify({ format: 'controlwright-redact-sealed', v: 1, iterations, salt: b64(salt), iv: b64(iv), data: b64(data) });
}

export async function unseal(blob: string, passphrase: string): Promise<string> {
  const j = JSON.parse(blob) as { format?: string; iterations: number; salt: string; iv: string; data: string };
  if (j.format !== 'controlwright-redact-sealed') throw new Error('The saved client list is not in a format this version can read.');
  const key = await deriveKey(passphrase, unb64(j.salt), j.iterations);
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(j.iv) as unknown as BufferSource }, key, unb64(j.data) as unknown as BufferSource);
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error('Wrong passphrase.');
  }
}
