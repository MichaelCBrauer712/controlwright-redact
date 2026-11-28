# Architecture

## Goal

The most accurate masking that can run entirely on the user's machine, in two tiers that share one engine.

* **Light tier (this release).** One HTML file. Roster matching, validated patterns, context rules, spreadsheets, review screen, reversible tokens.
* **Full tier (planned).** The same engine plus a name model for people nobody listed, shipped as a hosted app (accounts, billing, licensing) and as a local install. Processing stays on the user's machine. A firm that wants it can get a single tenant container in its own cloud. Client text is never processed on Controlwright servers.

## Detection layers

Every layer produces `Span` objects (start, end, type, source, confidence, entity key). They are merged by `resolveOverlaps`: the longest span wins, then the more trusted source, then confidence.

| Rank | Source | What it does |
|---:|---|---|
| 6 | manual | Text the person selected in the review screen |
| 5 | roster, column | Client list matches and masked columns |
| 4 | custom | User defined regular expressions |
| 3 | pattern | SSN, EIN, ABA, card, account, phone, email, dates, addresses |
| 2.5 | model | Reserved for a name model (the `Detector` interface) |
| 2 | context | Titles, greetings, signatures, introductions, roles, trusts |
| 1 | gazetteer | First name dictionary plus a capitalized word |

Spans below the confidence threshold (0.5, or 0.3 in strict mode) are dropped. Firm names on the allowlist (custodians, fund companies, the person's own never hide list) are removed by occurrence, so a client first name inside "Raymond James" is never masked.

### Roster matching (`roster.ts`, `rosterMatch.ts`)

Names are indexed by family name, given name forms (with a nickname table) and organizations. Pass 1 finds surnames (exact, plural, or within a small edit distance) and extends left and right into full names. Pass 2 finds first names alone, gated by a list of common words. Pass 3 finds trusts and companies. A surname followed by a firm word ("Bishop Capital Partners") is treated as a firm.

### Tables (`columns.ts`, `xlsx.ts`)

The header row is found even below a preamble. Each column is classified by its header and its values as mask, keep or scan. Keep columns are still scanned for ID shaped values only. ExcelJS (MIT) reads and writes the workbook so original strings do not survive in the shared strings part. A test unzips the output and searches every part for the originals.

## Tokens and the vault (`vault.ts`)

Tokens are typed and numbered per entity, with `_FIRST` and `_LAST` forms for partial names, so the AI sees that `[NAME_1]` and `[NAME_1_FIRST]` are one person. The vault maps tokens to the first surface form seen, which means restored text uses the canonical spelling, not necessarily the spelling in the source. Restore tolerates missing or escaped brackets. The key can be exported as an encrypted file (PBKDF2 SHA-256, 250,000 iterations, AES-GCM, random salt and IV, through WebCrypto).

## The single file build (`scripts/build.ts`)

esbuild bundles the app and ExcelJS into one script, inlined into the HTML. The build computes SHA-256 hashes of the inline script and style and writes them into the page's policy:

```
default-src 'none'; script-src 'sha256-...'; style-src 'sha256-...'; img-src data:;
connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; worker-src 'none'
```

`tests/e2e/test_app.py` loads the built file in headless Chrome, runs every flow, proves `fetch` and XHR are blocked, and checks that the app made no external requests.

## Quality gates

* `npm run check`: strict type check and 31 unit tests.
* `npm run bench`: seeded synthetic benchmark. The generator holds out third party first names so results measure rules, not memorized names.
* `npm run e2e`: browser test of the shipped file.
* `npm run licenses` and `npm audit`: dependency checks.

## Plan for the full tier

1. **Name model plug-in.** Implement the `Detector` interface with a small ONNX token classifier running in the browser (check each model's license; many PII models on Hugging Face are non commercial). A local companion service on localhost (Presidio plus a transformer) is the option for firms that want the strongest model.
2. **Hosted app.** Static hosting of the same file, plus accounts, billing and license keys. The page still processes everything locally.
3. **Single tenant container** for firms that need the app inside their own cloud account.
4. **Evaluation on real samples.** Run the scorer on a firm's own redacted documents before any accuracy claim is made to customers.

## Known limits

* Lowercase text about people who are not on the client list is mostly missed in the light tier.
* A surname shared with a firm name is ambiguous. Use the never hide list.
* Restored text uses the first spelling seen for each token.
* Custom regular expressions run in the page and can be slow if written badly. They only affect the person who writes them.
* The benchmark is synthetic. Real world accuracy has to be measured on real redacted samples.
