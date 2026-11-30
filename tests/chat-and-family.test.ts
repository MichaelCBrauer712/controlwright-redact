import { describe, expect, it } from 'vitest';
import { Session } from '../src/core/index.js';

/** A stand in for the name model that returns the given pieces of text as person names. */
function fakeModel(...pieces: string[]) {
  return {
    name: 'fake model',
    guessesNames: true,
    async detect(text: string) {
      const out = [] as any[];
      for (const piece of pieces) {
        let at = text.indexOf(piece);
        while (at >= 0) {
          out.push({ start: at, end: at + piece.length, type: 'NAME', source: 'model', confidence: 0.9, entityKey: 'text:' + piece.toLowerCase(), form: 'full', reason: 'Name model' });
          at = text.indexOf(piece, at + piece.length);
        }
      }
      return out;
    },
  } as any;
}

async function mask(text: string, opts: { model?: any; profiles?: string[] } = {}): Promise<{ s: Session; out: string }> {
  const s = new Session();
  if (opts.model) s.detectors = [opts.model];
  if (opts.profiles) s.settings.profiles = opts.profiles as any;
  return { s, out: (await s.scrubText(text)).text };
}

describe('people who say who they are, and family lists', () => {
  it('masks the name after "my name is" and "call me"', async () => {
    const text = 'My name is Priyanka. Who am I speaking with? You can call me Dana.';
    const { s, out } = await mask(text);
    expect(out).toBe('My name is [NAME_1]. Who am I speaking with? You can call me [NAME_2].');
    expect(s.restore(out).text).toBe(text);
  });

  it('keeps ordinary words after "my name is" and "this is"', async () => {
    const { out } = await mask('This is Monday again and the file name is Budget for the year.');
    expect(out).toBe('This is Monday again and the file name is Budget for the year.');
  });

  it('masks every name in a list after a plural family word', async () => {
    const text = 'The two minor children, Mateo and Sienna, are not payees. The kids: Ava, Ben and Chloe Hartwell are covered.';
    const { s, out } = await mask(text);
    for (const n of ['Mateo', 'Sienna', 'Ava', 'Ben', 'Chloe', 'Hartwell']) expect(out).not.toContain(n);
    expect(s.restore(out).text).toBe(text);
  });

  it('treats "her maiden name was Brandt" as a name and the security answer as a secret', async () => {
    const a = await mask('Her maiden name was Brandt before the marriage.');
    expect(a.out).toBe('Her maiden name was [NAME_1] before the marriage.');
    const text = "For the security question, what is your mother's maiden name?\n[09:46] Customer: Truscott\n[09:47] Customer: thanks";
    const b = await mask(text);
    expect(b.out).toContain('[SECRET_1]');
    expect(b.out).not.toContain('Truscott');
    expect(b.s.restore(b.out).text).toBe(text);
    const c = await mask("The mother's maiden name is Truscott on file.");
    expect(c.out).toBe("The mother's maiden name is [SECRET_1] on file.");
  });

  it('does not take a reply that is not an answer for a secret', async () => {
    const { out } = await mask("What is your mother's maiden name?\nI don't remember it right now.");
    expect(out).toBe("What is your mother's maiden name?\nI don't remember it right now.");
  });
});

describe('numbers in chats and emails', () => {
  it('masks four digits that answer a question about the last four of an SSN', async () => {
    const text = '[09:42] Agent: To verify you I need the last four of your SSN.\n[09:43] Customer: 5518\n[09:44] Agent: Thank you.';
    const { s, out } = await mask(text);
    expect(out).toContain('[SSN_1]');
    expect(out).not.toContain('5518');
    expect(s.restore(out).text).toBe(text);
  });

  it('does not mask a number after a question that is not about the last four', async () => {
    const { out } = await mask('[09:42] Agent: How many shares do you hold?\n[09:43] Customer: 5518');
    expect(out).toContain('5518');
  });

  it('masks twelve digits in three groups of four after an account word, with a full stop after', async () => {
    const text = 'Please confirm the account for the direct debit. I have 0031 8820 4417. Thanks.';
    const { s, out } = await mask(text);
    expect(out).toBe('Please confirm the account for the direct debit. I have [ACCOUNT_1]. Thanks.');
    expect(s.restore(out).text).toBe(text);
  });

  it('masks an employee ID after "as" without any profile', async () => {
    const { out } = await mask('Our records show your employee ID as E-204471 and nothing else.');
    expect(out).toBe('Our records show your employee ID as [CLIENTID_1] and nothing else.');
  });
});

describe('guesses that are companies, places or run across a sentence', () => {
  it('drops a model guess that ends in a company word', async () => {
    const text = 'Earnest money is held by Gulfcoast Title and Escrow for the closing.';
    const { out } = await mask(text, { model: fakeModel('Gulfcoast Title') });
    expect(out).toBe(text);
  });

  it('drops a model guess on a place name', async () => {
    const text = 'The schools in the Jackson Hole area are small, and Naples is warm.';
    const { out } = await mask(text, { model: fakeModel('Jackson Hole', 'Naples') });
    expect(out).toBe(text);
  });

  it('cuts a model span at the full stop that ends a sentence', async () => {
    const text = 'Signed by Rosalie Quigley-Thorpe. Later the paperwork followed.';
    const { s, out } = await mask(text, { model: fakeModel('Rosalie Quigley-Thorpe. Later') });
    expect(out).toBe('Signed by [NAME_1]. Later the paperwork followed.');
    expect(s.restore(out).text).toBe(text);
  });

  it('takes Jr. and Sr. with the name the model found', async () => {
    const text = 'The trust names Walter Pruitt Sr. as trustee, and Gordon Fairweather Jr. signs.';
    const { s, out } = await mask(text, { model: fakeModel('Walter Pruitt', 'Gordon Fairweather') });
    expect(out).toBe('The trust names [NAME_1] as trustee, and [NAME_2] signs.');
    expect(s.restore(out).text).toBe(text);
  });

  it('keeps a first name and surname guess when the model is silent', async () => {
    const text = 'Please send the statement to Gordon Fairweather at the new address.';
    const { out } = await mask(text, { model: fakeModel() });
    expect(out).toBe('Please send the statement to [NAME_1] at the new address.');
  });
});

describe('couples', () => {
  it('masks the first name before "and" when a full name follows', async () => {
    const text = 'Buyers: Anselm and Rosalie Quigley-Thorpe. Anselm will sign on Friday.';
    const { s, out } = await mask(text, { model: fakeModel('Rosalie Quigley-Thorpe') });
    expect(out).not.toContain('Anselm');
    expect(out).not.toContain('Rosalie');
    expect(s.restore(out).text).toBe(text);
  });

  it('leaves a firm name before "and" alone', async () => {
    const text = 'Bank of America and Jane Doe met on Tuesday.';
    const { out } = await mask(text, { model: fakeModel('Jane Doe') });
    expect(out).toBe('Bank of America and [NAME_1] met on Tuesday.');
  });
});
