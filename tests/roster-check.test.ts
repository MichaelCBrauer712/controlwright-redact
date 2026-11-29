import { describe, expect, it } from 'vitest';
import { Roster, Session, formatRosterWarnings } from '../src/core/index.js';

const TEXT = 'SSN 412-67-9034 for Robert Hendricks. Status is active. Client Name is on file. Notes: call back.';

describe('client list checks', () => {
  it('leaves a lone label line out, so the label is not masked as a name', async () => {
    const s = new Session();
    s.setRoster('SSN\nRobert Hendricks');
    expect(s.roster.stats().people).toBe(1);
    expect(s.roster.warnings).toHaveLength(1);
    expect(s.roster.warnings[0].line).toBe(1);
    expect(s.roster.warnings[0].message).toContain('"SSN"');
    const out = (await s.scrubText(TEXT)).text;
    expect(out).toContain('SSN [SSN_1]');
    expect(out).toContain('for [NAME_1].');
  });

  it('leaves out column headings and section headings', () => {
    for (const heading of ['Client Name', 'Date of Birth', 'Account Number', 'Clients:', 'Notes:', 'SSN:']) {
      const r = Roster.parse(`${heading}\nRobert Hendricks`);
      expect(r.people.map((p) => p.display), heading).toEqual(['Robert Hendricks']);
      expect(r.warnings, heading).toHaveLength(1);
    }
  });

  it('says section heading for a line that ends in a colon, column heading otherwise', () => {
    expect(Roster.parse('Clients:\nDana Lee').warnings[0].message).toContain('section heading');
    expect(Roster.parse('Client Name\nDana Lee').warnings[0].message).toContain('column heading');
  });

  it('counts lines the way the person typed them, with blank and comment lines', () => {
    const r = Roster.parse('# my clients\n\n\nSSN\nDana Lee');
    expect(r.warnings[0].line).toBe(4);
  });

  it('drops an ID label that sits next to a name and keeps the name', () => {
    const r = Roster.parse('SSN Whitfield\nDana Lee\nHendricks DOB');
    expect(r.people.map((p) => p.display)).toEqual(['Whitfield', 'Dana Lee', 'Hendricks']);
    expect(r.warnings).toHaveLength(2);
    expect(r.warnings[0].message).toContain('"SSN" is a label');
    expect(r.warnings[1].message).toContain('"DOB" is a label');
  });

  it('reads a table whose header has columns the tool does not know, and says which were skipped', async () => {
    const s = new Session();
    s.setRoster('Name,Status,Notes\nRobert Hendricks,active,vip');
    expect(s.roster.people.map((p) => p.display)).toEqual(['Robert Hendricks']);
    expect(s.roster.warnings).toHaveLength(1);
    expect(s.roster.warnings[0].message).toContain('"Status"');
    expect(s.roster.warnings[0].message).toContain('"Notes"');
    const out = (await s.scrubText(TEXT)).text;
    expect(out).toContain('Status is active');
    expect(out).toContain('Client Name is on file');
    expect(out).toContain('for [NAME_1].');
  });

  it('says nothing about a clean table, a plain list or a long trust name', () => {
    expect(Roster.parse('Name\tSSN\nRobert Hendricks\t412-67-9034').warnings).toEqual([]);
    expect(Roster.parse('Smith, John\nJones, Mary\nDana Lee | Dee').warnings).toEqual([]);
    const trust = Roster.parse('The Robert and Mary Hendricks Family Revocable Living Trust Dated May 5 2019');
    expect(trust.warnings).toEqual([]);
    expect(trust.orgs).toHaveLength(1);
    expect(Roster.parse('NAME: Dana Lee\nSSN: 412-67-9034\nEMAIL: dana@example.com\nALLOW: Mike Torres').warnings).toEqual([]);
  });

  it('leaves out a pasted sentence', () => {
    const r = Roster.parse('The quarterly review notes for the Hendricks household were sent on Friday\nDana Lee');
    expect(r.people.map((p) => p.display)).toEqual(['Dana Lee']);
    expect(r.orgs).toHaveLength(0);
    expect(r.warnings[0].message).toContain('12 words');
  });

  it('formats a short list of notes and counts the rest', () => {
    const r = Roster.parse(['SSN', 'DOB', 'EIN', 'Notes:', 'Total', 'Status', 'Dana Lee'].join('\n'));
    expect(r.warnings).toHaveLength(6);
    const lines = formatRosterWarnings(r.warnings, 4);
    expect(lines).toHaveLength(5);
    expect(lines[0].startsWith('Line 1: ')).toBe(true);
    expect(lines[4]).toBe('And 2 more.');
    expect(formatRosterWarnings([])).toEqual([]);
  });

  it('writes no dashes in its messages', () => {
    const r = Roster.parse('SSN\nClients:\nSSN Whitfield\nThe quarterly review notes for the Hendricks household were sent on Friday');
    const all = formatRosterWarnings(r.warnings, 10).join(' ');
    expect(all).not.toMatch(/[–—]|\s-\s/);
  });
});
