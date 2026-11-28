# Architecture

## Goal

The most accurate masking that can run entirely on the user's machine, in two tiers that share one engine.

* **Light tier (this release, 0.2.0).** One HTML file. Roster matching, validated patterns, context rules, a built in name model, spreadsheets, review screen, reversible tokens.
* **Full tier (planned).** The same engine, optionally with a larger model through a local companion service, shipped as a hosted app (accounts, billing, licensing) and as a local install. Processing stays on the user's machine. A firm that wants it can get a single tenant container in its own cloud. Client text is never processed on Controlwright servers.

## Detection layers

Every layer produces `Span` objects (start, end, type, source, confidence, entity key). They are merged by `resolveOverlaps`: the longest span wins, then the more trusted source, then confidence.

| Rank | Source | What it does |
|---:|---|---|
| 6 | manual | Text the person selected in the review screen |
| 5 | roster, column | Client list matches and masked columns |
| 4 | custom | User defined regular expressions |
| 3 | pattern | SSN, EIN, ABA, card, account, phone, email, dates, addresses |
| 2.5 | model | The name model (a `Detector`, see below) |
| 2 | context | Titles, greetings, signatures, introductions, roles, trusts |
| 1 | gazetteer | First name dictionary plus a capitalized word |

Spans below the confidence threshold (0.5, or 0.3 in strict mode) are dropped. Firm names on the allowlist (custodians, fund companies, the person's own never hide list) are removed by occurrence, so a client first name inside "Raymond James" is never masked.

### Name model (`src/model/`)

A 4 layer encoder (hidden 256, 8 heads, one layer's weights shared by all four, 4 bit weights, 1.4 MB) from `@nationaldesignstudio/rampart-edge` (CC0). `tools/export_name_model.py` converts its ONNX file into a compact container. The page runs it with a tokenizer and forward pass written in TypeScript (`wordpiece.ts`, `engine.ts`), so there is no WebAssembly, no worker and no network, and the content security policy is unchanged. Tests compare tokens with the reference tokenizer and logits with onnxruntime.

`nameModel.ts` is a `Detector`. It cuts long text into windows of 254 word pieces with 48 shared, takes each token's answer from the window where it sits furthest from an edge, joins pieces into spans, and drops spans that cannot be a person (no real word, only job title words, a company style ending). Middle initials are blanked with spaces of equal length before the model sees the text, because it was not trained on them, so every offset stays valid. Results are cached by text. The engine yields to the event loop after every layer.

How the model and the rules combine (`detect.ts`):

* The model only labels full names. Client first names and surnames on their own still come from the roster.
* A model span for someone on the client list takes that person's identity, so "robert j. smith" and "Robert J. Smith" share one token.
* Rules marked `weak` that guess from the words around them (two capitalised words after a word like "to") lose 0.2 confidence when the model does not agree. Standard mode drops them. Strict mode keeps them. That removes false masks such as "Internal Revenue Service" after "allocation to". The gazetteer rule (a common first name plus a capitalised word) keeps its score without the model's agreement, because the model misses plain sentences such as "Robert Hendricks asked about the rollover". Firms named after people go in `DEFAULT_ALLOWLIST` instead.
* Value memory (`valueMemory` in `detect.ts`): an account, tax ID, phone or similar value found by a pattern or the client list is masked everywhere else it appears in the same text, even with no label beside it (a bare number in a table cell).

* Name columns in tables skip the model, because the column plan masks them whole. Columns marked as IDs only skip it too.
* Detectors flagged `guessesNames` are skipped when name guessing is off.
* Name memory (`nameMemory` in `detect.ts`): once the model or a context rule finds "Tom Nguyen", a later "Tom" or "Nguyen" in the same text is the same person and shares the token. A name found by a strong cue ("Dear Mr. Okafor", "her mother Thuy") is remembered the same way. Hits next to a firm word ("Cook Wealth Partners") or inside an allowlisted firm are left alone.

### Roster matching (`roster.ts`, `rosterMatch.ts`)

Names are indexed by family name, given name forms (with a nickname table) and organizations. Pass 1 finds surnames (exact, plural, or within a small edit distance) and extends left and right into full names. Pass 2 finds first names alone, gated by a list of common words. Pass 3 finds trusts and companies. A surname followed by a firm word ("Bishop Capital Partners") is treated as a firm.

### Tables (`columns.ts`, `xlsx.ts`)

The header row is found even below a preamble. Each column is classified by its header and its values as mask, keep or scan. Keep columns are still scanned for ID shaped values only. ExcelJS (MIT) reads and writes the workbook so original strings do not survive in the shared strings part. A test unzips the output and searches every part for the originals.

## Tokens and the vault (`vault.ts`)

Tokens are typed and numbered per entity, with `_FIRST` and `_LAST` forms for partial names, so the AI sees that `[NAME_1]` and `[NAME_1_FIRST]` are one person. The vault maps tokens to the first surface form seen, which means restored text uses the canonical spelling, not necessarily the spelling in the source. Restore tolerates missing or escaped brackets. The key can be exported as an encrypted file (PBKDF2 SHA-256, 250,000 iterations, AES-GCM, random salt and IV, through WebCrypto).

## The single file build (`scripts/build.ts`)

### Word and PDF (`docx.ts`, `pdf/extract.ts`)

`maskDocx` opens the package with JSZip and scans each part with a small tag scanner (no DOM, so it behaves the same in the page and in Node). Text nodes (`w:t`, `w:delText`, `a:t`) are grouped by paragraph, the paragraphs are joined into one text so the detector sees context and names split over runs, and each mask is written back into the original runs so the formatting stays. Field codes, `customXml`, link targets in the relationship parts, comment and revision authors and the core, app and custom properties are handled separately. The thumbnail is removed. Pictures, charts and embedded objects are listed as warnings because their contents are not read. A test unzips the output and searches every part for the originals.

`extractPdf` uses pdf.js (Apache-2.0) with its worker run on the main thread, because the page's policy forbids workers. It reads the text layer only. Pages with no text are returned in `emptyPages` so scans are never skipped silently. The result is text, which then goes through the normal text path. A redacted PDF (black boxes over the original) is not built, and OCR is not built.

esbuild bundles the app, ExcelJS, JSZip and pdf.js into one script, inlined into the HTML. The build computes SHA-256 hashes of the inline script and style and writes them into the page's policy:

```
default-src 'none'; script-src 'sha256-...'; style-src 'sha256-...'; img-src data:;
connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; worker-src 'none'
```

`tests/e2e/test_app.py` loads the built file in headless Chrome, runs every flow, proves `fetch` and XHR are blocked, and checks that the app made no external requests.

## Quality gates

* `npm run check`: strict type check and 58 unit tests, including the model parity tests.
* `npm run realistic`: a hand written pack of 14 messy advisor documents in `bench/realistic`, marked with `[[must mask]]` and `{{must keep}}`, scored with and without the client list. Add your own documents (fake names, real structure) to the folder.
* `npm run bench`: seeded synthetic benchmark, six modes (rules only and with the name model, each with and without a client list, standard and strict). The generator holds out third party first names so results measure rules, not memorized names. Model results are cached under `bench/out`.
* `npm run e2e`: browser test of the shipped file.
* `npm run licenses` and `npm audit`: dependency checks.

## Server tier (`src/server/`)

`RedactService` holds sessions in memory with an idle timeout and a cap. `InferencePool` runs the name model on worker threads. `NameModel` takes a `runner` option so all windows of a text run at once and the results are combined in window order, which gives exactly the same answer as the single thread path (there is a test for it). `http.ts` is the REST layer: loopback by default, bearer API keys compared in constant time, request size limit, no request bodies in logs, `cache-control: no-store`. `cli.ts` is the command line. `scripts/build-cli.ts` bundles it to `dist/cli/` with the worker, the model file and the web page beside it.

## Licensing (`src/license/`)

`CWR1.<payload>.<signature>`: JSON payload (id, plan, holder, seats, issued, expires) signed with Ed25519 over the exact payload text, using WebCrypto so the page, the command line and the server share one implementation. Expiry covers the whole last day, and a one day clock allowance is given on the start date. `Session.license` holds the state and `Session` enforces text size, table rows, client list size and Excel. The server refuses to start without a plan that includes it and answers over limit requests with HTTP 402. Build time constants `CW_LICENSE_PUBKEY` and `CW_ENFORCE_LICENSE` are substituted by esbuild so a release cannot be switched off from the environment. The signing tool is `scripts/license-tool.ts` and the private key is never in the repository.

## Plan for the full tier

Done: speed (worker pool), local service and command line, single tenant container files, license keys, hosted account site code (`hosted/`, not deployed). Still open: deploying the hosted site (needs approval, pricing and legal text), building the container image on a host with Docker, real sample evaluation.

1. **Local companion service** for firms that want a larger model than the built in one (Presidio plus a transformer on localhost). The page would use it through a build that allows `connect-src` for one loopback address, and fall back to the built in model otherwise.
2. **Speed.** The model is the slow part. Options are a worker pool (needs `worker-src blob:`, which still inherits `connect-src 'none'`), or a hand written WebAssembly kernel (needs `wasm-unsafe-eval`). Neither is needed for ordinary emails and notes.
3. **Hosted app.** Static hosting of the same file, plus accounts, billing and license keys. The page still processes everything locally.
4. **Single tenant container** for firms that need the app inside their own cloud account.
5. **Evaluation on real samples.** Run the scorer on a firm's own redacted documents before any accuracy claim is made to customers.

## Known limits

* The name model finds full names only. A client first name or surname that stands alone in lowercase text, with no client list loaded, is missed. Very unusual names and names with a middle initial that the model has not seen can also be missed, which is what the review screen is for.
* Word pictures, charts and embedded objects, and scanned PDF pages, are not read. The tool reports them.
* A PDF comes back as masked text, not as a PDF. Table layout in a PDF turns into lines of text, so column headers can end up far from their values.
* Long documents are slow with the model on (about four milliseconds per word piece on a slow machine).
* A surname shared with a firm name is ambiguous. Use the never hide list.
* Restored text uses the first spelling seen for each token.
* Custom regular expressions run in the page and can be slow if written badly. They only affect the person who writes them.
* The benchmark is synthetic. Real world accuracy has to be measured on real redacted samples.
