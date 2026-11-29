import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Session, detect, type Detector } from '../src/core/index.js';
import { NameModel } from '../src/model/index.js';
import { blankInitials } from '../src/model/nameModel.js';

interface Ref {
  text: string;
  ids: number[];
  offsets: number[][];
  logits: number[][];
}
const refs = JSON.parse(readFileSync('tests/fixtures/name-model-ref.json', 'utf8')) as Ref[];
let model: NameModel;

beforeAll(() => {
  model = new NameModel(new Uint8Array(readFileSync('models/name-model/name-model.cwnm')));
});

const found = async (text: string) => (await model.predict(text)).map((s) => text.slice(s.start, s.end));

describe('name model engine', () => {
  it('tokenizes exactly like the reference tokenizer, accents and CJK included', () => {
    for (const r of refs) {
      const e = model.engine.wp.encode(r.text);
      expect([model.engine.wp.cls, ...e.ids, model.engine.wp.sep]).toEqual(r.ids);
    }
  });

  it('reports offsets in the original text', () => {
    const e = model.engine.wp.encode('Café owner José Núñez-García');
    expect('Café owner José Núñez-García'.slice(e.starts[0], e.ends[0])).toBe('Café');
    expect('Café owner José Núñez-García'.slice(e.starts[2], e.ends[2])).toBe('José');
  });

  it('matches the onnxruntime logits on every label', () => {
    const nl = model.engine.labels.length;
    for (const r of refs) {
      const lg = model.engine.run(r.ids);
      let maxDiff = 0;
      for (let i = 0; i < r.ids.length; i++) {
        let a = 0;
        let b = 0;
        for (let j = 0; j < nl; j++) {
          maxDiff = Math.max(maxDiff, Math.abs(lg[i * nl + j] - r.logits[i][j]));
          if (lg[i * nl + j] > lg[i * nl + a]) a = j;
          if (r.logits[i][j] > r.logits[i][b]) b = j;
        }
        expect(a).toBe(b);
      }
      // The reference runtime rounds activations to 8 bits, so small differences are expected.
      expect(maxDiff).toBeLessThan(0.35);
    }
  }, 60000);

  it('carries its license and source', () => {
    expect(model.info.license).toBe('CC0-1.0');
    expect(model.info.source).toContain('rampart-edge');
  });
});

describe('name model detection', () => {
  it('finds lowercase names that no capitalization rule can see', async () => {
    expect(await found('spoke with bob smith and oluwaseun adeyemi about the rollover. mei jackson will join.')).toEqual(['bob smith', 'oluwaseun adeyemi', 'mei jackson']);
  }, 60000);

  it('leaves places, products and institutions alone', async () => {
    expect(await found('Is Shenandoah National Park open this weekend?')).toEqual([]);
    expect(await found('Please send the Form 1099-DIV to the Internal Revenue Service.')).toEqual([]);
  }, 60000);

  it('keeps a middle initial inside the name', async () => {
    expect(await found('Following up from Takeshi V. Dubois note, the rollover needs a guarantee.')).toEqual(['Takeshi V. Dubois']);
    expect(blankInitials('Takeshi V. Dubois')).toHaveLength('Takeshi V. Dubois'.length);
  }, 60000);

  it('does not mask the possessive s', async () => {
    const t = "Following up from Hamid Taylor's note.";
    expect(await found(t)).toEqual(['Hamid Taylor']);
  }, 60000);

  it('drops job titles that follow a signature', async () => {
    expect(await found('Best regards,\nMichael Cook\nSenior Advisor')).toEqual(['Michael Cook']);
  }, 60000);
});

describe('name model with the rule layers', () => {
  it('masks an unlisted lowercase name and restores it', async () => {
    const s = new Session();
    s.detectors = [model];
    const out = await s.scrubText('please loop in marcus delgado on the beneficiary change.');
    expect(out.text).not.toMatch(/marcus|delgado/i);
    const back = s.restore(out.text);
    expect(back.text).toBe('please loop in marcus delgado on the beneficiary change.');
  }, 60000);

  it('lets the model veto a weak shape guess in standard mode and keeps it in strict mode', async () => {
    const text = 'Their allocation to Florida Power & Light is unchanged.';
    const std = await detect(text, { detectors: [model] });
    expect(std.some((x) => text.slice(x.start, x.end).startsWith('Florida'))).toBe(false);
    const rulesOnly = await detect(text, {});
    expect(rulesOnly.some((x) => text.slice(x.start, x.end).startsWith('Florida'))).toBe(true);
    const strict = await detect(text, { detectors: [model], strict: true });
    expect(strict.some((x) => text.slice(x.start, x.end).startsWith('Florida'))).toBe(true);
  }, 60000);

  it('does not mask asset managers that read like a person', async () => {
    const s = new Session();
    s.detectors = [model];
    const out = await s.scrubText('Their allocation to Janus Henderson and Lord Abbett is unchanged.');
    expect(out.text).toContain('Janus Henderson');
    expect(out.text).toContain('Lord Abbett');
  }, 60000);

  it('is skipped for columns known to hold only IDs, and when name guessing is off', async () => {
    let calls = 0;
    const spy: Detector = { name: 'spy', guessesNames: true, detect: () => (calls++, []) };
    await detect('Fund ABC 123', { detectors: [spy], idsOnly: true });
    await detect('Fund ABC 123', { detectors: [spy], guessNames: false });
    expect(calls).toBe(0);
    await detect('Fund ABC 123', { detectors: [spy] });
    expect(calls).toBe(1);
  });

  it('keeps one token per person when the roster and the model both see the name', async () => {
    const s = new Session();
    s.detectors = [model];
    s.setRoster('Robert J. Smith\nMary Smith');
    const out = await s.scrubText('Robert J. Smith called. Later robert j. smith emailed, and then Dana Whitfield joined.');
    const tokens = [...out.text.matchAll(/\[NAME_(\d+)(?:_V\d+)?\]/g)].map((m) => m[1]);
    expect(tokens[0]).toBe(tokens[1]);
    expect(out.text).not.toMatch(/Whitfield/);
  }, 60000);
});

describe('name model cache and progress', () => {
  it('runs a text once and reuses the answer', async () => {
    const m = new NameModel(new Uint8Array(readFileSync('models/name-model/name-model.cwnm')));
    let ticks = 0;
    m.onProgress = () => ticks++;
    await m.predict('Meeting with Priya Ramanathan tomorrow.');
    const first = ticks;
    await m.predict('Meeting with Priya Ramanathan tomorrow.');
    expect(ticks).toBe(first);
    expect(first).toBeGreaterThan(0);
  }, 60000);

  it('splits a long text into windows and still finds names at both ends', async () => {
    const filler = 'The portfolio review covered allocation, rebalancing, tax lots and required distributions for the year. '.repeat(40);
    const text = `Priya Ramanathan opened. ${filler} Marcus Delgado closed.`;
    const names = await found(text);
    expect(names).toContain('Priya Ramanathan');
    expect(names).toContain('Marcus Delgado');
  }, 120000);

  it('masks the first name of a couple before a full name', async () => {
    const out = await detect('Please review the account for Jim & Carol Hendricks today.', { detectors: [model] });
    const names = out.filter((x) => x.type === 'NAME').map((x) => 'Please review the account for Jim & Carol Hendricks today.'.slice(x.start, x.end));
    expect(names).toContain('Jim');
    expect(names).toContain('Carol Hendricks');
    const firms = await detect('Johnson & Johnson and Morgan & Stanley both reported.', { detectors: [model] });
    expect(firms.filter((x) => x.type === 'NAME')).toEqual([]);
  });

  it('masks a surname after a lowercase title, but not ordinary words', async () => {
    const text = 'per my call w/ mrs. patel and dr. okafor about the ira';
    const names = (await detect(text, { detectors: [model] })).filter((x) => x.type === 'NAME').map((x) => text.slice(x.start, x.end));
    expect(names).toEqual(['patel', 'okafor']);
    const plain = 'mr. and mrs. patel said the dr. was running late';
    expect((await detect(plain, { detectors: [model] })).filter((x) => x.type === 'NAME').map((x) => plain.slice(x.start, x.end))).toEqual(['patel']);
  });
});

describe('realistic text gaps', () => {
  const run = async (text: string, roster?: string) => {
    const s = new Session();
    if (roster) s.setRoster(roster);
    const out = await s.scrubText(text);
    return out.spans.map((x) => text.slice(x.start, x.end));
  };

  it('masks every full date after a birth label on the same line', async () => {
    const got = await run('DOB on file: Priya 3/14/1966, Arun 8/2/1961. Next review 11/6/2025.');
    expect(got).toContain('3/14/1966');
    expect(got).toContain('8/2/1961');
    expect(got).not.toContain('11/6/2025');
  });

  it('masks last four digits after an SSN or account label in standard mode', async () => {
    expect(await run('SSN verified on the W-9, ends 6612')).toContain('6612');
    expect(await run('the Schwab account ending in 4471 was funded')).toContain('4471');
    expect(await run('the call ended 2025 sharp')).not.toContain('2025');
  });

  it('masks digits and birth dates spoken as words', async () => {
    const got = await run('best number is two three nine five five five zero one eight eight and her date of birth is one one nineteen fifty one');
    expect(got).toContain('two three nine five five five zero one eight eight');
    expect(got).toContain('one one nineteen fifty one');
    expect(await run('we met one or two times, three or four people came')).toEqual([]);
  });

  it('keeps a street, city, state and ZIP together as one address', async () => {
    const text = 'Home 9034 Livingston Rd, Naples FL 34109.';
    const s = new Session();
    const out = await s.scrubText(text);
    expect(out.text).toBe('Home [ADDRESS_1].');
  });

  it('finds lowercase client surnames and nicknames from the client list', async () => {
    const roster = 'Robert J. Hendricks | Bob\nWalter Kowalczyk | Walt';
    const got = await run('did the hendricks transfer go out, and is walt home yet', roster);
    expect(got).toContain('hendricks');
    expect(got).toContain('walt');
  });

  it('catches a name by its role, label or cc even in lowercase', async () => {
    const got = await run('her late husband howard was there. Spouse Hoa is on board. her mother Thuy lives with them. cc peter once she signs');
    expect(got).toEqual(expect.arrayContaining(['howard', 'Hoa', 'Thuy', 'peter']));
  });

  it('masks a first name alone on a salutation line', async () => {
    expect(await run('Mike,\n\nThanks for the update.')).toContain('Mike');
    expect(await run('Thanks,\n\nHope this helps.')).not.toContain('Hope');
  });

  it('remembers a full name for later short mentions, but leaves firms alone', async () => {
    const s = new Session();
    s.detectors = [model];
    const text = 'Our CPA Tom Nguyen called. I told Tom we would send it. Tim Cook joined from Cook Wealth Partners. Nguyen agreed.';
    const out = await s.scrubText(text);
    const got = out.spans.map((x) => text.slice(x.start, x.end));
    expect(got).toEqual(expect.arrayContaining(['Tom Nguyen', 'Tom', 'Nguyen']));
    expect(got).not.toContain('Cook Wealth Partners');
    expect(out.text).toContain('Cook Wealth Partners');
    // the same person keeps the same token
    expect(out.text.match(/\[NAME_1[^\]]*\]/g)?.length).toBeGreaterThanOrEqual(3);
  }, 120000);

  it('does not mask form headings after the word client', async () => {
    expect(await run('NEW CLIENT QUESTIONNAIRE\n\nFull legal name: Gregory Alvarado')).not.toContain('QUESTIONNAIRE');
  });
});
