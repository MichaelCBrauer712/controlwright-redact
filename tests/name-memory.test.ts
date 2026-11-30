import { describe, expect, it } from 'vitest';
import { Session } from '../src/core/index.js';

async function mask(text: string): Promise<{ s: Session; out: string }> {
  const s = new Session();
  return { s, out: (await s.scrubText(text)).text };
}

describe('name memory links a lone surname to the person found earlier', () => {
  it('gives "Mr. Hendricks" the same person as "Robert J. Hendricks"', async () => {
    const { s, out } = await mask('Robert J. Hendricks called today. Dear Mr. Hendricks, thanks for the update.');
    expect(out).toBe('[NAME_1] called today. Dear Mr. [NAME_1_LAST], thanks for the update.');
    expect(s.restore(out).text).toBe('Robert J. Hendricks called today. Dear Mr. Hendricks, thanks for the update.');
  });

  it('works when the surname comes first and when it is a woman with a title', async () => {
    const a = await mask('Dear Mr. Hendricks, thanks. Robert J. Hendricks will call.');
    expect(a.out).toBe('Dear Mr. [NAME_1_LAST], thanks. [NAME_1] will call.');
    const b = await mask('Spoke with Janet Moreau about her IRA. Ms. Moreau signed.');
    expect(b.out).toBe('Spoke with [NAME_1] about her IRA. Ms. [NAME_1_LAST] signed.');
  });

  it('keeps a first name and a surname on the same person', async () => {
    const { out } = await mask('Met with Robert J. Hendricks on Monday. Later Hendricks asked about his IRA and Robert wants to move it.');
    expect(out).toBe('Met with [NAME_1] on Monday. Later [NAME_1_LAST] asked about his IRA and [NAME_1_FIRST] wants to move it.');
  });

  it('does not link when two different people share the surname', async () => {
    const { out } = await mask('Robert Hendricks and Mary Hendricks signed. Dear Mr. Hendricks, thanks.');
    expect(out).not.toContain('[NAME_1_LAST]');
    expect(out).not.toContain('[NAME_2_LAST]');
    // Both full names and the lone surname are still masked.
    expect(out).not.toMatch(/Hendricks|Robert|Mary/);
  });

  it('keeps a different person separate', async () => {
    const { out } = await mask('Robert J. Hendricks met Dr. Okafor. Dear Mr. Hendricks, Dr. Okafor will call.');
    expect(out).toContain('[NAME_1]');
    expect(out).toContain('[NAME_1_LAST]');
    expect(out).toContain('[NAME_2]');
    expect(out).not.toContain('Okafor');
  });

  it('masks nothing more than before, it only changes the numbers', async () => {
    const { out } = await mask('Robert J. Hendricks called today. Dear Mr. Hendricks, thanks for the update.');
    expect(out.replace(/\[[A-Z_0-9]+\]/g, 'X')).toBe('X called today. Dear Mr. X, thanks for the update.');
  });

  it('keeps the number from an earlier paste for the full name, and links the surname in the later text', async () => {
    const s = new Session();
    const a = (await s.scrubText('Robert J. Hendricks called.')).text;
    const b = (await s.scrubText('Robert J. Hendricks called again. Dear Mr. Hendricks, thanks.')).text;
    expect(a).toBe('[NAME_1] called.');
    expect(b).toBe('[NAME_1] called again. Dear Mr. [NAME_1_LAST], thanks.');
  });
});

describe('names typed the way people take notes', () => {
  it('finds a lower case first name after a family word, and the same name later in any case', async () => {
    const { s, out } = await mask('met with her and her husband ramon today. ramon was quiet. Ramon hasnt decided.');
    expect(out).not.toMatch(/ramon/i);
    expect(s.restore(out).text).toBe('met with her and her husband ramon today. ramon was quiet. Ramon hasnt decided.');
  });
  it('masks a lower case first name before a plain verb at the start of a clause, and a nickname of a name found earlier', async () => {
    const a = await mask('notes. deb says the lump sum is fine.');
    expect(a.out).not.toMatch(/deb/i);
    const b = await mask('Deborah Quillfeather turns 60 in March. deb says the lump sum is fine.');
    expect(b.out).not.toMatch(/deb/i);
    expect(b.s.restore(b.out).text).toBe('Deborah Quillfeather turns 60 in March. deb says the lump sum is fine.');
  });
  it('does not take an ordinary lower case word for a name', async () => {
    const { out } = await mask('the plan says the lump sum is fine, and will says nothing else.');
    expect(out).toBe('the plan says the lump sum is fine, and will says nothing else.');
  });
  it('finds a person after "message from" and a given name in front of a surname found earlier', async () => {
    const a = await mask('One client forwarded a suspicious message from Winifred Aldous about her payee.');
    expect(a.out).not.toMatch(/Winifred|Aldous/);
    const b = await mask('Spoke with Robert Hendricks today. A gift comes from Soon-Ok Hendricks, his mother.');
    expect(b.out).not.toMatch(/Soon|Hendricks/);
    expect(b.s.restore(b.out).text).toBe('Spoke with Robert Hendricks today. A gift comes from Soon-Ok Hendricks, his mother.');
    const c = await mask('Spoke with Robert Hendricks today. Call Hendricks back. Dear Hendricks, thanks.');
    expect(c.out).toMatch(/Call/);
    expect(c.out).toMatch(/Dear/);
  });
});

describe('trust and estate documents', () => {
  it('keeps one person when a name is wrapped across a line end', async () => {
    const text = 'Grantor: Margaret A. Thornberry. Trustee: Margaret A.\nThornberry. Dale Thornberry signed.';
    const s = new Session();
    s.settings.profiles = ['advisor', 'legal'] as any;
    const out = (await s.scrubText(text)).text;
    expect(out).not.toMatch(/Thornberry/);
    // The wrapped name is one span tied to the grantor, not two new people.
    expect(out).toMatch(/Trustee: \[NAME_1_V2\]\./);
    expect(s.restore(out).text).toBe(text);
  });

  it('ties a first name and middle initial, and a first name at a line end, to the full name found earlier', async () => {
    const a = 'Successor Trustee: Kevin I. Ostrowski, a family friend.\n\nAccepted by:\nKevin I.\n\nIf Kevin I. is unable to serve, Yusra Haddad shall serve.';
    const s1 = new Session();
    s1.settings.profiles = ['advisor', 'legal'] as any;
    const o1 = (await s1.scrubText(a)).text;
    expect(o1).not.toMatch(/Kevin|Ostrowski|\bI\./);
    expect(s1.restore(o1).text).toBe(a);
    const b = 'Grantor: Margaret A. Thornberry. Signed by Margaret\nThornberry on file.';
    const s2 = new Session();
    s2.settings.profiles = ['advisor', 'legal'] as any;
    const o2 = (await s2.scrubText(b)).text;
    expect(o2).not.toMatch(/Margaret|Thornberry/);
    expect(o2).not.toMatch(/\]\n\[|\]\nThornberry/);
    expect(s2.restore(o2).text).toBe(b);
  });

  it('does not join two different people listed on neighbouring lines', async () => {
    const text = 'Trustee: Margaret Thornberry\nSuccessor: Dale Hendricks\nWitness: Priya Raman-Okafor';
    const { s, out } = await mask(text);
    expect(out.split('\n')).toHaveLength(3);
    expect(s.restore(out).text).toBe(text);
  });

  it('does not take FBO or UTMA for a name when the name model says so', async () => {
    const s = new Session();
    s.detectors = [
      {
        name: 'fake model',
        guessesNames: true,
        async detect(text: string) {
          const out = [] as any[];
          for (const m of text.matchAll(/FBO|Tobias Thornberry/g)) {
            out.push({ start: m.index!, end: m.index! + m[0].length, type: 'NAME', source: 'model', confidence: 0.9, entityKey: 'text:' + m[0].toLowerCase(), form: 'full', reason: 'Name model' });
          }
          return out;
        },
      } as any,
    ];
    const r = await s.scrubText('FBO Tobias Thornberry UTMA account number on file.');
    expect(r.text).toMatch(/^FBO \[NAME_1\] UTMA/);
    // A model span that runs "FBO Tobias Thornberry" together is trimmed to the person.
    const t = new Session();
    t.detectors = [
      {
        name: 'fake model',
        guessesNames: true,
        async detect(text: string) {
          const i = text.indexOf('FBO');
          return [{ start: i, end: i + 'FBO Tobias Thornberry'.length, type: 'NAME', source: 'model', confidence: 0.9, entityKey: 'text:fbo tobias thornberry', form: 'full', reason: 'Name model' }] as any[];
        },
      } as any,
    ];
    const r2 = await t.scrubText('FBO Tobias Thornberry UTMA.');
    expect(r2.text).toMatch(/^FBO \[NAME_1\] UTMA/);
    expect(t.restore(r2.text).text).toBe('FBO Tobias Thornberry UTMA.');
  });
});
