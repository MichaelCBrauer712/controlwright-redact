import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { inflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Session } from '../src/core/index.js';
import { LimitError, PLAN_LIMITS, openState, type LicenseState } from '../src/license/license.js';
import { toPng } from '../src/ocr/png.js';
import { TesseractOcr } from '../src/ocr/tesseract.js';
import { pageImages } from '../src/pdf/images.js';
import { main } from '../src/server/cli.js';
import { ocrFiles } from '../src/server/files.js';
import { startHttp } from '../src/server/http.js';
import { RedactService } from '../src/server/service.js';

const fx = (n: string) => new Uint8Array(readFileSync(`tests/fixtures/ocr/${n}`));
const files = ocrFiles()!;
const ocr = new TesseractOcr(files, 2);
const demo: LicenseState = { status: 'demo', plan: 'demo', limits: PLAN_LIMITS.demo, message: 'Demo.' };

function session(license?: LicenseState, withOcr = true): Session {
  const s = new Session();
  if (license) s.license = license;
  if (withOcr) s.ocr = ocr;
  return s;
}

afterAll(async () => {
  await ocr.close();
});

const EXPECT = ['Account statement for [NAME_1]', 'SSN [SSN_1]', 'Account number: [ACCOUNT_1]', '[NAME_2]', '[PHONE_1]', '[EMAIL_1]', '[DOB_1]'];

describe('the reader files', () => {
  it('are found', () => {
    expect(files.langPath).toMatch(/eng|ocr/);
    expect(files.pdfWasmUrl).toMatch(/^file:\/\/.*\/$/);
  });
});

describe('PNG writer', () => {
  const inflateRows = (png: Uint8Array) => {
    const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
    expect([...png.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    let at = 8;
    let idat = new Uint8Array(0);
    let w = 0;
    let h = 0;
    let type = 0;
    while (at < png.length) {
      const len = dv.getUint32(at);
      const name = String.fromCharCode(...png.slice(at + 4, at + 8));
      const body = png.slice(at + 8, at + 8 + len);
      if (name === 'IHDR') {
        w = new DataView(body.buffer, body.byteOffset).getUint32(0);
        h = new DataView(body.buffer, body.byteOffset).getUint32(4);
        type = body[9];
      }
      if (name === 'IDAT') idat = body;
      at += 12 + len;
    }
    return { w, h, type, rows: new Uint8Array(inflateSync(idat)) };
  };
  it('writes gray pixels from a one bit picture', () => {
    const r = inflateRows(toPng({ width: 10, height: 2, kind: 1, data: new Uint8Array([0b10000000, 0b01000000, 0b00000000, 0b11000000]) }));
    expect([r.w, r.h, r.type]).toEqual([10, 2, 0]);
    expect([...r.rows.slice(1, 11)]).toEqual([255, 0, 0, 0, 0, 0, 0, 0, 0, 255]);
    expect([...r.rows.slice(12, 22)]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 255, 255]);
  });
  it('writes RGB as is and lays RGBA over white', () => {
    const rgb = inflateRows(toPng({ width: 2, height: 1, kind: 2, data: new Uint8Array([1, 2, 3, 4, 5, 6]) }));
    expect(rgb.type).toBe(2);
    expect([...rgb.rows]).toEqual([0, 1, 2, 3, 4, 5, 6]);
    const rgba = inflateRows(toPng({ width: 2, height: 1, kind: 3, data: new Uint8Array([0, 0, 0, 255, 0, 0, 0, 0]) }));
    expect([...rgba.rows]).toEqual([0, 0, 0, 0, 255, 255, 255]);
  });
});

describe('pictures inside a PDF', () => {
  it('finds one picture per scanned page in each scanner format', async () => {
    for (const [name, pages] of [['scan.pdf', [1, 2]], ['scan-1bit.pdf', [1]], ['scan-mask.pdf', [1]]] as const) {
      const got = await pageImages(fx(name), [...pages], { wasmUrl: files.pdfWasmUrl });
      expect([...got.keys()], name).toEqual([...pages]);
      for (const imgs of got.values()) expect(imgs[0].width).toBeGreaterThan(500);
    }
  });
  it('ignores a page that has no picture and a page number that does not exist', async () => {
    const got = await pageImages(fx('mixed.pdf'), [1, 2, 9]);
    expect([...got.keys()]).toEqual([2]);
  });
  it('refuses a picture declared far bigger than memory allows, without hanging', async () => {
    const parts: Buffer[] = [];
    const objs = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /XObject << /Im0 5 0 R >> >> >>',
      '<< /Length 38 >>\nstream\nq 570 0 0 570 20 100 cm /Im0 Do Q\nendstream',
      '<< /Type /XObject /Subtype /Image /Width 40000 /Height 40000 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length 4 >>\nstream\n00>\nendstream',
    ];
    let pdf = '%PDF-1.4\n';
    const offs: number[] = [];
    objs.forEach((o, i) => {
      offs.push(pdf.length);
      pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    });
    const x = pdf.length;
    pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
    parts.push(Buffer.from(pdf));
    const got = await pageImages(new Uint8Array(Buffer.concat(parts)), [1]);
    expect(got.size).toBe(0);
  }, 30000);
});

describe('scanned PDFs through a session', () => {
  it.each([['scan.pdf'], ['scan-1bit.pdf'], ['scan-mask.pdf']])('reads %s and masks what it finds', async (name) => {
    const r = await session().scrubPdf(fx(name));
    expect(r.ocrPages.length).toBeGreaterThan(0);
    expect(r.emptyPages).toEqual([]);
    expect(r.ocrBlocked).toBe(false);
    for (const want of EXPECT) expect(r.text, name).toContain(want);
    expect(r.text).not.toMatch(/Hendricks|412-67-9034|239-555-0148|carol@example\.com/);
  }, 60000);
  it('reads only the scanned page of a mixed PDF and keeps the typed page as it was', async () => {
    const r = await session().scrubPdf(fx('mixed.pdf'));
    expect(r.ocrPages).toEqual([2]);
    expect(r.text.startsWith('Cover note: the signed statement follows.')).toBe(true);
    expect(r.text).toContain('[SSN_1]');
  }, 60000);
  it('leaves the scan unread and says why when the plan has no reader', async () => {
    const r = await session(demo).scrubPdf(fx('scan.pdf'));
    expect(r.ocrBlocked).toBe(true);
    expect(r.ocrPages).toEqual([]);
    expect(r.emptyPages).toEqual([1, 2]);
  });
  it('reports a scan as empty when this build has no reader', async () => {
    const r = await session(undefined, false).scrubPdf(fx('scan.pdf'));
    expect(r.ocrBlocked).toBe(false);
    expect(r.emptyPages).toEqual([1, 2]);
  });
  it('reports a page that is a picture with no words as still empty', async () => {
    const r = await session().scrubPdf(fx('mixed.pdf'));
    expect(r.emptyPages).toEqual([]);
  }, 60000);
});

describe('pictures through a session', () => {
  it.each([['scan.png'], ['scan.jpg']])('reads %s and masks what it finds', async (name) => {
    const r = await session().scrubImage(fx(name));
    for (const want of EXPECT) expect(r.text, name).toContain(want);
    expect(r.read).toBeGreaterThan(100);
  }, 60000);
  it('returns nothing for a blank picture', async () => {
    const r = await session().scrubImage(fx('blank.png'));
    expect(r.read).toBe(0);
    expect(r.text).toBe('');
  }, 60000);
  it('refuses a file that is not a picture, with a plain sentence', async () => {
    await expect(session().scrubImage(new Uint8Array(Buffer.from('this is not a picture at all')))).rejects.toThrow(/could not read that picture/);
  }, 60000);
  it('needs a license that includes the reader, and a reader', async () => {
    await expect(session(demo).scrubImage(fx('scan.png'))).rejects.toMatchObject({ limit: 'ocr' });
    await expect(session(demo).scrubImage(fx('scan.png'))).rejects.toBeInstanceOf(LimitError);
    await expect(session(openState(), false).scrubImage(fx('scan.png'))).rejects.toThrow(/text reader/);
  });
});

describe('with the profiles and the vault', () => {
  it('masks an industry number read from a scan and can restore it', async () => {
    const s = session();
    s.settings.profiles = ['insurance'];
    const r = await s.scrubImage(fx('scan.png'));
    expect(r.text).toContain('[POLICY_1]');
    expect(s.restore(r.text).text).toContain('HO3-4481920-01');
  }, 60000);
});

describe('command line and server', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cwr-ocr-'));
  async function run(args: string[]) {
    const err: string[] = [];
    const out: string[] = [];
    const l = vi.spyOn(console, 'log').mockImplementation((...a) => void out.push(a.join(' ')));
    const e = vi.spyOn(console, 'error').mockImplementation((...a) => void err.push(a.join(' ')));
    try {
      return { code: await main(args), out: out.join('\n'), err: err.join('\n') };
    } finally {
      l.mockRestore();
      e.mockRestore();
    }
  }
  beforeAll(() => {
    process.env.CW_PASSPHRASE = 'key file passphrase here';
  });
  it('scrub reads a picture and warns that the text came from software', async () => {
    const out = join(dir, 'p.txt');
    const r = await run(['scrub', 'tests/fixtures/ocr/scan.png', '--no-model', '--out', out, '--vault', join(dir, 'p.cwvault')]);
    expect(r.code).toBe(0);
    expect(readFileSync(out, 'utf8')).toContain('[SSN_1]');
    expect(r.err).toMatch(/read by software and may contain mistakes/);
  }, 60000);
  it('scrub reads a scanned PDF', async () => {
    const out = join(dir, 'd.txt');
    const r = await run(['scrub', 'tests/fixtures/ocr/scan-1bit.pdf', '--no-model', '--out', out, '--vault', join(dir, 'd.cwvault')]);
    expect(r.code).toBe(0);
    expect(readFileSync(out, 'utf8')).toContain('[SSN_1]');
    expect(r.err).toMatch(/page\(s\) 1 were scans/);
  }, 60000);
  it('--no-ocr leaves a scanned PDF unread and says so', async () => {
    const out = join(dir, 'n.txt');
    const r = await run(['scrub', 'tests/fixtures/ocr/scan.pdf', '--no-model', '--no-ocr', '--out', out, '--vault', join(dir, 'n.cwvault')]);
    expect(r.err).toMatch(/reading scans is switched off/);
    expect(readFileSync(out, 'utf8').trim()).toBe('');
    await expect(run(['scrub', 'tests/fixtures/ocr/scan.png', '--no-model', '--no-ocr'])).rejects.toThrow(/--no-ocr switched off/);
  }, 60000);
  describe('server', () => {
    let base = '';
    let close: () => void = () => {};
    const service = new RedactService({ threads: 0, ocr });
    const plain = new RedactService({ threads: 0 });
    let plainBase = '';
    let plainClose: () => void = () => {};
    beforeAll(async () => {
      const a = await startHttp(service, { host: '127.0.0.1', port: 0, apiKeys: [], version: 'test' });
      base = `http://127.0.0.1:${(a.address() as AddressInfo).port}`;
      close = () => a.close();
      const b = await startHttp(plain, { host: '127.0.0.1', port: 0, apiKeys: [], version: 'test' });
      plainBase = `http://127.0.0.1:${(b.address() as AddressInfo).port}`;
      plainClose = () => b.close();
    });
    afterAll(() => {
      close();
      plainClose();
    });
    const post = async (b: string, path: string, body: unknown) => {
      const res = await fetch(b + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return { status: res.status, json: (await res.json()) as Record<string, any> };
    };
    it('says in the health check whether scans can be read', async () => {
      expect(((await (await fetch(base + '/healthz')).json()) as any).ocr).toBe(true);
      expect(((await (await fetch(plainBase + '/healthz')).json()) as any).ocr).toBe(false);
    });
    it('reads a scanned PDF and a picture over the API', async () => {
      const sid = (await post(base, '/v1/sessions', {})).json.sessionId as string;
      const pdf = await post(base, `/v1/sessions/${sid}/scrub-pdf`, { pdf: Buffer.from(fx('scan-mask.pdf')).toString('base64') });
      expect(pdf.status).toBe(200);
      expect(pdf.json.ocrPages).toEqual([1]);
      expect(pdf.json.text).toContain('[SSN_1]');
      const img = await post(base, `/v1/sessions/${sid}/scrub-image`, { image: Buffer.from(fx('scan.jpg')).toString('base64') });
      expect(img.status).toBe(200);
      expect(img.json.text).toContain('[SSN_1]');
    }, 60000);
    it('answers a clear error when the server has no reader', async () => {
      const sid = (await post(plainBase, '/v1/sessions', {})).json.sessionId as string;
      const img = await post(plainBase, `/v1/sessions/${sid}/scrub-image`, { image: Buffer.from(fx('scan.png')).toString('base64') });
      expect(img.status).toBe(500);
    });
  });
});

