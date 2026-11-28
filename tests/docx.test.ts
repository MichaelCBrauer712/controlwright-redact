import { describe, expect, it } from 'vitest';
import { Session } from '../src/core/index.js';
import { makeDocx, para, readParts, run } from './helpers/make-files.js';

const all = (parts: Record<string, string>): string => Object.entries(parts).filter(([n]) => n.endsWith('.xml') || n.endsWith('.rels')).map(([, v]) => v).join('\n');

describe('word files', () => {
  it('masks a value that Word split across several runs and keeps the run formatting', async () => {
    const data = await makeDocx({
      body: para(run('Contact '), run('Rob', '<w:b/>'), run('ert Hend', '<w:i/>'), run('ricks at ', ''), run('robert@hendricks-family.com'), run(' about the plan.')),
    });
    const s = new Session();
    const r = await s.scrubDocx(data);
    const parts = await readParts(r.buffer);
    const xml = parts['word/document.xml']!;
    expect(xml).not.toMatch(/Hendricks|Robert|hendricks-family/);
    expect(r.preview).toMatch(/\[NAME_\d+\]/);
    expect(r.preview).toMatch(/\[EMAIL_\d+\]/);
    expect(xml).toContain('<w:b/>');
    expect(xml).toContain('<w:i/>');
    expect(r.report.items).toBeGreaterThanOrEqual(2);
  });

  it('reaches headers, comments, deleted text, field codes and link targets', async () => {
    const data = await makeDocx({
      body:
        para(run('Review for Carol Whitfield.')) +
        '<w:p><w:del w:id="1" w:author="Tom Nguyen" w:date="2025-01-01T00:00:00Z"><w:r><w:delText>Old SSN was 412-67-9034.</w:delText></w:r></w:del></w:p>' +
        '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> HYPERLINK "mailto:carol@whitfield.com" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>' +
        '<w:p><w:hyperlink r:id="rId9"><w:r><w:t>site</w:t></w:r></w:hyperlink></w:p>',
      header: para(run('Confidential: Whitfield Family Trust')),
      comments: '<w:comment w:id="0" w:author="Dana Reyes" w:initials="DR" w:date="2025-01-01T00:00:00Z"><w:p><w:r><w:t>Call Carol Whitfield on 239-555-0148.</w:t></w:r></w:p></w:comment>',
      rels: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://portal.example.com/client?email=carol@whitfield.com" TargetMode="External"/></Relationships>',
    });
    const s = new Session();
    const r = await s.scrubDocx(data);
    const text = all(await readParts(r.buffer));
    for (const secret of ['Whitfield', 'Carol', '412-67-9034', 'carol@whitfield.com', '239-555-0148', 'Dana Reyes', 'Tom Nguyen']) expect(text, secret).not.toContain(secret);
    expect(r.report.parts).toBeGreaterThanOrEqual(3);
  });

  it('blanks document properties and removes the thumbnail', async () => {
    const data = await makeDocx({
      body: para(run('Plain text.')),
      core: '<?xml version="1.0"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Dana Reyes</dc:creator><dc:title>Hendricks review</dc:title><cp:lastModifiedBy>Tom Nguyen</cp:lastModifiedBy></cp:coreProperties>',
      extra: { 'docProps/thumbnail.jpeg': new Uint8Array([1, 2, 3]) },
    });
    const r = await new Session().scrubDocx(data);
    const parts = await readParts(r.buffer);
    expect(all(parts)).not.toMatch(/Dana|Hendricks|Nguyen/);
    expect(Object.keys(parts).some((n) => n.includes('thumbnail'))).toBe(false);
  });

  it('gives the same name the same token everywhere in the file', async () => {
    const data = await makeDocx({ body: para(run('Robert Hendricks signed.')), header: para(run('Robert Hendricks')) });
    const r = await new Session().scrubDocx(data);
    const parts = await readParts(r.buffer);
    const tok = parts['word/document.xml']!.match(/\[NAME_\d+\]/)![0];
    expect(parts['word/header1.xml']).toContain(tok);
  });

  it('restores from the vault after the AI changes nothing about the tokens', async () => {
    const s = new Session();
    const r = await s.scrubDocx(await makeDocx({ body: para(run('Email robert@hendricks-family.com today.')) }));
    expect(s.restore(r.preview).text).toContain('robert@hendricks-family.com');
  });

  it('warns about pictures, charts and embedded objects it cannot read', async () => {
    const data = await makeDocx({ body: para(run('Text only.')), extra: { 'word/media/image1.png': new Uint8Array([1]), 'word/charts/chart1.xml': '<c:chartSpace/>', 'word/embeddings/oleObject1.bin': new Uint8Array([2]) } });
    const r = await new Session().scrubDocx(data);
    const w = r.report.warnings.join(' ').toLowerCase();
    expect(w).toMatch(/picture|image/);
    expect(w).toMatch(/chart/);
    expect(w).toMatch(/embedded/);
  });

  it('leaves characters that need escaping valid', async () => {
    const data = await makeDocx({ body: para(run('Smith &amp; Sons sent robert@hendricks-family.com a &lt;draft&gt;.')) });
    const r = await new Session().scrubDocx(data);
    const xml = (await readParts(r.buffer))['word/document.xml']!;
    expect(xml).toContain('Smith &amp; Sons');
    expect(xml).toContain('&lt;draft&gt;');
    expect(xml).not.toContain('hendricks-family');
  });

  it('refuses a file that is not a Word document', async () => {
    await expect(new Session().scrubDocx(new Uint8Array([1, 2, 3, 4]))).rejects.toThrow();
  });
});
