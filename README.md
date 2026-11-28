# Controlwright Redact

Mask client data before it goes into an AI tool, then put the real values back afterward.

Built for registered investment advisers and other firms that handle client names, account numbers and tax IDs. Everything runs inside the browser tab. Nothing is uploaded, stored or sent anywhere, and the page is blocked by its own security policy from making network requests.

Status: light version, 0.1.0. A fuller version (name model, local companion service, hosted app with accounts and licensing) is planned. See `docs/ARCHITECTURE.md`.

## What it does

1. **Client list matching.** Paste your clients and households. The tool finds them in any text: full names, nicknames, first names alone, misspelled surnames, "Smith, Robert" order, possessives, couples such as "Robert and Mary Smith", trusts, and exact account, SSN and email values.
2. **Pattern detection.** SSN and ITIN, EIN, ABA routing numbers (checksum), card numbers (Luhn), accounts, phone numbers, emails, birth dates, street addresses and city, state and ZIP.
3. **Name guessing for people who are not on the list.** Titles, greetings, signatures, introductions ("spoke with"), roles ("his CPA, ..."), trusts and a first name dictionary.
4. **Spreadsheets.** CSV and XLSX files get a column plan: mask, keep, or scan for each column. Securities data such as symbols, quantities and market values is left alone. XLSX sheet names, cell notes, headers, footers and document properties are scrubbed as well.
5. **Review screen.** Every mask is highlighted. Click one to leave it visible. Select any text to hide it. A final check lists words that are still visible and might be names.
6. **Reversible tokens.** `[NAME_1]`, `[SSN_1]` and so on. Paste the AI's answer back in and the real values return, even if the AI changed the brackets. The token key can be saved as an encrypted file (PBKDF2 SHA-256 with 250,000 iterations, AES-GCM).

## Use it

```bash
npm install
npm run check     # type check and unit tests
npm run build     # writes dist/controlwright-redact.html
```

Open `dist/controlwright-redact.html` in a browser. It is one self contained file. Disconnect from the internet and it works the same.

Other commands:

```bash
npm run bench     # synthetic benchmark, writes docs/BENCHMARK.md
npm run e2e       # real browser test of the built file (needs python3, playwright and Chrome)
npm run licenses  # checks production dependency licenses, writes docs/THIRD_PARTY.md
```

## How accurate is it

On 300 synthetic RIA documents with 1,583 labeled items, with the client list loaded, 96.1 percent of items were fully masked. Every properly capitalized name, ID, address and date was caught. The misses were lowercase chat style mentions of people who are not on the client list. Without a client list the figure is 79.5 percent. The full table is in `docs/BENCHMARK.md`.

These numbers are optimistic because the test documents were written by the same team that wrote the detector. Treat them as a regression guard. The honest measure is a run on a firm's own redacted samples, and the review screen exists because no automatic tool is perfect. Always read the scrubbed text before it leaves your hands.

## Privacy model

* No network access. The built file carries a Content Security Policy with `default-src 'none'` and `connect-src 'none'`, and only the page's own script, pinned by hash, may run.
* No storage. Nothing is written to localStorage, cookies or disk. Closing the tab erases the client list and the token key.
* The token key file is encrypted with a passphrase you choose. Nobody, including Controlwright, can recover a lost passphrase.
* The build is reproducible from this repository. Production dependencies are checked for license problems and known vulnerabilities (`npm audit` reports none).

## Layout

```
src/core/     detection engine, tokens, tables (runs in the browser and in Node)
src/web/      the single page app
bench/        synthetic data generator and scorer
tests/        unit tests (Vitest) and a browser test (tests/e2e)
scripts/      single file build with a script hash policy, license scan
docs/         architecture, benchmark results, third party licenses
```

## License

Proprietary. Copyright 2026 Controlwright LLC. See `LICENSE`.
