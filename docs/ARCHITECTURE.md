# Architecture

## Goal

The most accurate masking that can run entirely on the user's machine, in two tiers that share one engine.

* **Light tier (built, now 0.11.2).** One HTML file. Roster matching, validated patterns, context rules, industry profiles, a built in name model, spreadsheets, Word and PDF, review screen, reversible tokens, shared team rules files. The same engine also runs as a command line and local server (which also read scans and pictures), and as a Chrome extension.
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
* Name memory (`nameMemory` in `detect.ts`): once the model or a context rule finds "Tom Nguyen", a later "Tom" or "Nguyen" in the same text is the same person and shares the token. A name found by a strong cue ("Dear Mr. Okafor", "her mother Thuy") is remembered the same way. Hits next to a firm word ("Cook Wealth Partners") or inside an allowlisted firm are left alone. A word that already has its own span, such as "Mr. Hendricks" found by a title cue, is given the earlier person's token when it is just that word and the person is the only one with that word in the text ("[NAME_1_LAST]"). Any kept name can be the source for this link, because it changes only the number and masks nothing new; finding new words to mask still needs a firm source (confidence 0.7). Two different people who share the word are never linked. The link works inside one text. A bare surname in a later paste is not linked to a full name from an earlier paste, because the token store would have to guess who the surname means and a wrong guess restores the wrong name.

### Roster matching (`roster.ts`, `rosterMatch.ts`)

Names are indexed by family name, given name forms (with a nickname table) and organizations. Pass 1 finds surnames (exact, plural, or within a small edit distance) and extends left and right into full names. Pass 2 finds first names alone, gated by a list of common words. Pass 3 finds trusts and companies. A surname followed by a firm word ("Bishop Capital Partners") is treated as a firm.

The list is vetted line by line as it loads (`Roster.vet`). A line made only of heading words (name, client, SSN, notes, status and similar), a line ending in a colon, or a long line of ordinary lower case words is left out, and an ID label next to a name ("SSN Whitfield") is dropped from the name. A table whose header has some columns the tool does not read is still used, with the skipped columns named. Each case adds a `RosterWarning` with the line number the person typed, and `formatRosterWarnings` turns them into short sentences for the page, the extension popup (`rosterWarnings` in the engine status), the command line and the hosted API (`rosterWarnings` on session creation). Before this check, a lone "SSN" line made every "SSN" in a prompt come out as a name token.

### Tables (`columns.ts`, `xlsx.ts`)

The header row is found even below a preamble. Each column is classified by its header and its values as mask, keep or scan. Keep columns are still scanned for ID shaped values only. ExcelJS (MIT) reads and writes the workbook so original strings do not survive in the shared strings part. A test unzips the output and searches every part for the originals.

## Tokens and the vault (`vault.ts`)

Tokens are typed and numbered per entity, with `_FIRST` and `_LAST` forms for partial names, so the AI sees that `[NAME_1]` and `[NAME_1_FIRST]` are one person. The vault maps tokens to the first surface form seen, which means restored text uses the canonical spelling, not necessarily the spelling in the source. Restore tolerates missing or escaped brackets. The key can be exported as an encrypted file (PBKDF2 SHA-256, 250,000 iterations, AES-GCM, random salt and IV, through WebCrypto).

## The single file build (`scripts/build.ts`)

### Word and PDF (`docx.ts`, `pdf/extract.ts`)

`maskDocx` opens the package with JSZip and scans each part with a small tag scanner (no DOM, so it behaves the same in the page and in Node). Text nodes (`w:t`, `w:delText`, `a:t`) are grouped by paragraph, the paragraphs are joined into one text so the detector sees context and names split over runs, and each mask is written back into the original runs so the formatting stays. Field codes, `customXml`, link targets in the relationship parts, comment and revision authors and the core, app and custom properties are handled separately. The thumbnail is removed. Pictures, charts and embedded objects are listed as warnings because their contents are not read. A test unzips the output and searches every part for the originals.

`extractPdf` uses pdf.js (Apache-2.0) with its worker run on the main thread, because the page's policy forbids workers. It reads the text layer only. Pages with no text are returned in `emptyPages` so scans are never skipped silently. The result is text, which then goes through the normal text path. A redacted PDF (black boxes over the original) is not built. Scans are read by the Node tier only (see above).

esbuild bundles the app, ExcelJS, JSZip and pdf.js into one script, inlined into the HTML. The build computes SHA-256 hashes of the inline script and style and writes them into the page's policy:

```
default-src 'none'; script-src 'sha256-...'; style-src 'sha256-...'; img-src data:;
connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; worker-src 'none'
```

`tests/e2e/test_app.py` loads the built file in headless Chrome, runs every flow, proves `fetch` and XHR are blocked, and checks that the app made no external requests.

## Quality gates

* `npm run check`: strict type check and 127 unit tests, including the model parity tests.
* `npm run realistic`: a hand written pack of 14 messy advisor documents in `bench/realistic`, marked with `[[must mask]]` and `{{must keep}}`, scored with and without the client list. Add your own documents (fake names, real structure) to the folder.
* `npm run bench`: seeded synthetic benchmark, six modes (rules only and with the name model, each with and without a client list, standard and strict). The generator holds out third party first names so results measure rules, not memorized names. Model results are cached under `bench/out`.
* `npm run e2e`: browser test of the shipped file. `npm run e2e:license` and `npm run e2e:hosted` cover license limits and the account site. `npm run e2e:ext` loads the extension into Chrome and drives it on stand in chat pages.
* `npm run licenses` and `npm audit`: dependency checks.

## Audit receipts (`src/core/receipt.ts`)

`Session.receipt()` builds a small JSON record of one run: date, program version, settings, masked counts by type, review counts, and SHA 256 fingerprints of the input and the output (computed with the platform's `crypto.subtle`, so it works in the page, the extension, Node and the gateway). It holds counts and fingerprints only: no values, no file names, no names of people. The `digest` is a SHA 256 of the rest of the receipt. It is a checksum, not a signature, because there is no signing key on the user's computer, so it catches accidental edits and nothing more. `verifyReceipt()` recomputes it. The page offers the receipt as a download for text, CSV, Word and Excel results, and the command line writes it with `--receipt`.

## Industry profiles (`src/core/profiles.ts`)

A profile is data plus a few detectors, layered onto the normal pipeline through the hooks it already has, so the core stays untouched. Each of the ten profiles (`advisor`, `cpa`, `insurance`, `legal`, `healthcare`, `brokerdealer`, `devops`, `mortgage`, `hr`, `crm`) supplies: custom patterns that need a label right before the value ("policy number:", "claim #", "MRN"), an allow list of firms, carriers, courts and systems that must stay readable, spreadsheet column rules, and name labels that introduce a person ("insured", "plaintiff", "patient"). Several profiles can run together; `resolveProfiles` merges them and drops duplicates.

* The `devops` profile adds cloud account IDs (also inside an ARN), tenant and subscription GUIDs, user names after a label (system accounts such as admin and root are skipped), MAC addresses and SSH or certificate fingerprints. The `hr` profile masks a date only after an employment label (hired, terminated, leave start and similar), not every date.
* New entity types: POLICY, CLAIM, CASE, MRN, MEMBER, LICENSE, PASSPORT, VIN, CLIENTID, PIN, IP, URL. `TYPE_WORDS` in `types.ts` is the one label map that the page, the extension and the command line share.
* A VIN is accepted only with a valid check digit when it is not labeled, and its identity key is lowercased so the labeled and unlabeled spellings get one token.
* The legal profile masks the parties in a case caption ("Smith v. Jones") but leaves published cases with a reporter citation alone.
* The healthcare profile turns on masking of every date and also masks ZIP codes, URLs and IP addresses. It follows the shape of the HIPAA identifier list as a convenience. It is not a de identification tool and the project makes no HIPAA claim. A person must read the result.
* `tests/profiles.test.ts` and `bench/profiles.ts` (a pack of messy documents per industry, run with `npm run profiles`) guard the rules. The pack drove fixes, so like the realistic pack it is a regression guard and not an honest accuracy figure.
* A known conservative miss: an adviser's own firm named after a person is masked as a name.

## Team rules file (`src/core/rules.ts`)

One encrypted JSON file (`controlwright-redact-rules`, version 1) that carries the client list, the never hide list, chosen profiles, custom patterns, column rules and a few switches. It is sealed with PBKDF2 SHA-256 (250,000 iterations) and AES-GCM, with the header bound as additional authenticated data so the header cannot be swapped. It is always encrypted because the client list is personal data, and the passphrase has to be at least 12 characters.

A rules file made by someone else is untrusted input. Every field is checked and bounded before use: sizes and counts are capped, profile names must exist, entity types must be known, and each custom pattern goes through the same regular expression safety check as one typed into the page (a heuristic screen for nested repeats that cause catastrophic backtracking, plus length limits). `tests/rules.test.ts` covers tampering, wrong passphrase, hostile patterns and oversized input, and `tests/cli-rules.test.ts` covers the command line.

## Reading scans and pictures (`src/ocr/`, `src/pdf/images.ts`)

Node tier only. The page has a Content Security Policy of `default-src 'none'` with no workers and no WebAssembly, and the extension is bound by the same reasoning, so a text reader cannot run there without loosening the policy that the privacy claim depends on. They report scanned pages and say to use the command line or the server.

* **Reader.** Tesseract.js 7 (Apache-2.0) in LSTM only mode with the bundled English `best_int` data, run in Node worker threads through a scheduler (`TesseractOcr`, `CW_OCR_WORKERS` or at most three). `cacheMethod: 'none'` and a local `langPath` mean nothing is downloaded or cached. A job that runs longer than 180 seconds closes the scheduler and reports an error in plain words.
* **Pictures in a PDF.** `pageImages` walks the pdf.js operator list for the pages that came back with no text and collects the stored pictures (`paintImageXObject`, inline images and stencil masks, whose pixels are named by an object id instead of carried). Some scanner formats, including the fax style file in the tests, are decoded by code that pdf.js keeps as WebAssembly files (JBIG2 and JPEG 2000 among them), so `ocrFiles()` passes their folder to the reader as `wasmUrl`. Pixel data in three layouts (1 bit, RGB, RGBA) is turned into a PNG by `src/ocr/png.ts` (an own encoder, so there is no image library to ship). A picture declared far larger than memory allows is refused.
* **Session.** `Session.scrubPdf` reads pages with no text through the `OcrProvider` interface when the license allows it (`limits.ocr`) and merges the text back in page order with the typed pages. It returns `ocrPages`, `emptyPages` and `ocrBlocked`, so a skipped scan is never silent. `Session.scrubImage` is the same for a single picture.
* **Packaging.** `scripts/build-cli.ts` bundles tesseract's worker script to `dist/cli/ocr/ocr-worker.cjs` with esbuild, copies the language data, the PDF decoders and the three LSTM engine builds beside it, and points every engine request at the LSTM build (tesseract.js 7 passes a flag where it tests for an engine mode, so it asks for the full builds even in LSTM only mode). The engine loaders are renamed `.cjs` so they load as scripts wherever the folder is unpacked. Each loader finds its `.wasm` by its own name in its own folder.
* **Verification.** `tests/ocr.test.ts` covers the PNG writer, picture extraction in each scanner format, mixed documents, a hostile image size, the license block, a missing reader, and the server and command line paths. `tests/ocr-offline.test.ts` runs the real command line with every network call recorded and refused. `tools/make-ocr-fixtures.py` makes the fixtures.
* **Limits.** English only. No handwriting. No detection of a rotated or upside down page. The output is text; the picture is not changed or redacted. Digits can be misread, which is why every result carries a warning to compare it with the picture.

## Server tier (`src/server/`)

`RedactService` holds sessions in memory with an idle timeout and a cap, and takes the team rules and the text reader as options. `InferencePool` runs the name model on worker threads. `NameModel` takes a `runner` option so all windows of a text run at once and the results are combined in window order, which gives exactly the same answer as the single thread path (there is a test for it). `http.ts` is the REST layer (including `scrub-image`, and `ocr` in the health check): loopback by default, bearer API keys compared in constant time, request size limit, no request bodies in logs, `cache-control: no-store`. `cli.ts` is the command line. `scripts/build-cli.ts` bundles it to `dist/cli/` with the worker, the model file and the web page beside it.

## Licensing (`src/license/`)

`CWR1.<payload>.<signature>`: JSON payload (id, plan, holder, seats, issued, expires) signed with Ed25519 over the exact payload text, using WebCrypto so the page, the command line and the server share one implementation. Expiry covers the whole last day, and a one day clock allowance is given on the start date. `Session.license` holds the state and `Session` enforces text size, table rows, client list size and Excel. The server refuses to start without a plan that includes it and answers over limit requests with HTTP 402. Build time constants `CW_LICENSE_PUBKEY` and `CW_ENFORCE_LICENSE` are substituted by esbuild so a release cannot be switched off from the environment. The signing tool is `scripts/license-tool.ts` and the private key is never in the repository.

## Chrome extension (`src/extension/`)

Manifest V3 with a pinned public key (`key` in `src/extension/manifest.json`), so the ID is `nemcpibioikcnoboigaaeaiohodlafac` in every folder and storage stays with the extension across updates. The private half was discarded, because loading unpacked needs only the public key; a Chrome Web Store release gets its own ID from the store and the key must then be reviewed. A unit test checks that the key still gives that ID. Built by `scripts/build-extension.ts` (esbuild, one bundle per entry point; the engine, the name model file and the licenses are copied in; the build zips the folder). The engine is the same `Session`, `Roster` and `NameModel` code as the page, with the heavy file formats stubbed out so the bundle stays small (about 1.9 MB unpacked, mostly the name model).

Where each part runs, and why:

* `sw.js`, the service worker, only routes. It cannot start a Worker and sleeps when idle, so it holds nothing. It creates the engine page when needed, reads browser storage for it, forwards requests to it, keeps the token map after each reply, and turns the two keyboard shortcuts into messages to the active tab. If the tab has no page script (a site outside the list) it injects one, which the shortcut itself authorizes through `activeTab`.
* `offscreen.html` and `offscreen.js` are an offscreen document (reason WORKERS) that starts `engine-worker.js`. An offscreen page can use `chrome.runtime` and nothing else, so it reads no storage. The service worker sends it a boot packet (settings, the decrypted client list, the saved token map, the license key) when it starts or when the popup asks for a reload, and the engine page answers `needBoot` if it is asked something before it has one. The browser may close the page at any time, so the token map is written back to `chrome.storage.session` after every scrub and is loaded again on the next start. A test closes the page in the middle of a session and checks that tokens stay the same.
* `engine-worker.js` is the engine. It handles one request at a time. A re-run for a leftover word uses `session.checkpoint()` and `rollback()` so the token numbers do not drift, and manually added terms last for the session.
* `content.js` is injected on the nine chat sites. It draws a small bar in a closed Shadow DOM with a constructable style sheet, because those pages forbid inline styles and a style tag would be refused. It finds the prompt box (the focused editable, else the lowest visible one among known selectors), reads it, asks the engine, and writes the result back. A textarea is written through the native value setter and `input` and `change` events, so React style inputs notice. A rich editor is written by selecting all and sending a paste event, then verified by reading the text back with whitespace ignored. If that fails the text is put on the clipboard and the panel says so. Nothing is ever reported as masked when the box still shows the original.
* `popup.html` and `popup.js` hold the client list and settings. The list is encrypted with PBKDF2 (SHA-256, 250,000 iterations) and AES-GCM (`seal.ts`) before it is stored in `chrome.storage.local`. The passphrase is kept only in `chrome.storage.session`, which is memory only and is cleared when the browser closes, so the list is locked again at the next start.

Send guard (`content.ts`, `Session.check`): the prompt box is checked without changing anything. `Session.check(text)` runs detection and returns a count per type, and does not touch the token vault, so a check never uses up a token number. The page script keeps up to eight answers, keyed by the text with whitespace removed so a re-wrapped box still matches, and drops them all when any setting changes. A check runs 500 ms after typing stops (text over 2000 characters is checked only when Enter is pressed, because the name model takes about three seconds per page). Two capture listeners sit on the document, before the site's own handlers: `keydown` for a plain Enter (not Shift or Alt, not while composing, only from a real key press, only inside the multi line prompt box, never an `input` element) and `click` on a button whose label, title or test id says send or submit and which sits beside the prompt box. If the box holds personal data, the event is stopped and a panel offers Mask now, Send anyway and Cancel. Send anyway covers one send: it presses the site's own button for you, and the waiver is spent at once, so the same text typed again is checked again. A plain Enter is never replayed for you, because on some sites Enter only starts a new line. If the engine cannot answer, the panel says so and the next try goes through. The guard can be switched off in the popup (`sendGuard`).

File guard (`content.ts`): three capture listeners on the document, for `input` and `change` on a file field, `drop` with files, and `paste` with files and no text. Each stops the event and calls `gateFiles`. A text file (by type or extension, at most 100 KB and 12,000 characters, because the name model costs about three seconds per page) is read in the page script and checked with the engine's `check` op. Anything else is reported as not checked, with a plain word for its kind. If every file is clean the event is replayed at once; otherwise a panel lists each file and offers Mask and attach (the `scrub` op on each found text file, giving a new `File` named `<name> masked.<ext>` and the same tokens as the prompt), Attach anyway or Cancel. A replay sets the field's `files` from a `DataTransfer` and dispatches `input` and `change`, or dispatches a new `drop` or `paste` event with a `DataTransfer` on the original target. Released files are remembered for 30 seconds by name, size and date, so the replayed event is not stopped again. A file pick fires `input` and then `change`, and the second is held back with the first. A newer pick replaces an older one that is still being checked. A paste that also carries text is not stopped. The guard is a popup setting (`fileGuard`).

Any field command (`mask-field`, Alt+Shift+X): the service worker sends it to the tab in front, and injects the content script first when the site is not on the list (the shortcut grants `activeTab`). `focusedEditable()` in `dom.ts` takes only the field that has the cursor, looking through open shadow roots, and never falls back to guessing another box. `readSelection()` and `writeSelection()` replace only the selected part: a text field by offsets, a rich editor through `insertText` on the saved selection. Password fields are never masked, and a rich editor's leftover words are listed without Mask it buttons (select them and press the shortcut again).

Privacy properties, each checked by `tests/e2e/test_extension.py` or by reading the manifest:

* The extension pages carry `default-src 'none'; connect-src 'self'`, so they can reach nothing but the extension's own files. The test records every request the browser makes during a full session and fails on any address outside the stand in pages and the extension.
* Content scripts make no requests. The AI site's own scripts cannot read the extension's world.
* Tokens, not real values, are what the page's editor and the AI site receive. Restore shows real values only in the extension's panel.
* The only permissions are `storage`, `offscreen`, `activeTab`, `scripting` and `clipboardWrite`, and site access is limited to the listed sites (the eight chat sites, Kimi, Qwen and the Zendesk agent screen).

Tests: `tests/extension-seal.test.ts` and `tests/extension-dom.test.ts` (Vitest, jsdom for the page helpers) and `tests/e2e/test_extension.py`, which loads the test build into Chrome for Testing, serves stand in pages at the real claude.ai, chatgpt.com, gemini.google.com and perplexity.ai addresses (a real ProseMirror editor, a plain editable box, a textarea that keeps its own state, one page with a policy that forbids inline styles), and checks masking, undo, shortcuts, stable tokens across prompts and sites, restore with and without a selection, engine restart, locking and a wrong passphrase, and the send guard (Enter and Send blocked with personal data, Send anyway, Mask now then send, clean messages, Cancel, a search box left alone, a ProseMirror editor, the guard switched off) and the file guard (clean and flagged text files through the picker, Cancel, Mask and attach, Attach anyway, a PDF, a dropped file, pasted pictures with and without text, the guard switched off). The test build (`CW_EXT_TEST=1`) differs only in having an open Shadow DOM so the test can see inside it.

## Masking gateway (`src/gateway/`)

A Node program that Claude desktop starts over standard input and output (the Model Context Protocol), packaged as a `.mcpb` extension file by `scripts/build-gateway.ts`. It shares the detection engine with everything else and adds five parts.

* `config.ts` checks a firm's description of a system as untrusted input. Only GET operations exist in the format, `baseUrl` needs https (plain http only for this computer), and no credential may sit in the file.
* `http.ts` is the only code that talks to a system. It sends GET, stays on the configured origin, does not follow redirects, caps the answer at 2 MB and 20 seconds, encodes path values, and never repeats what a system said in an error.
* `fields.ts` masks a JSON answer in four steps: learn every name and identifier in typed fields so the notes beside them are recognised, mask typed fields, run the full detection on text fields (each distinct text once), then rename keys that are values in disguise and remove dropped fields. Account titles are cleaned before names are learned, so words such as IRA and JTWROS are never learned as people.
* `gateway.ts` turns operations into tools, serialises calls (masking reads and changes the session), swaps tokens back to real values for handle parameters, fails closed (real value still present, or SSN, EIN or card shape found), writes finished documents through the restore step with no overwrite, keeps the audit log, and can keep the token map encrypted on disk.
* `mcp.ts` and `main.ts` expose the tools through the MCP SDK and read the extension settings from the environment. Standard output is reserved for the protocol, so every message for a person goes to standard error.

The PDF reader is replaced by a stub in this build, which makes the package about 1.8 MB with the name model. Tests: `tests/gateway*.test.ts` (units and an in memory MCP client) and `tests/e2e/gateway-stdio.ts`, which unpacks the built `.mcpb` and drives it over stdio with a real MCP client. The sample system in `sample.ts` is invented and does not match any vendor's interface.

## Plan for the full tier

Done: speed (worker pool), local service and command line, single tenant container files, license keys, Chrome extension, industry profiles, team rules files, reading scans, hosted account site code (`hosted/`, not deployed). Still open: deploying the hosted site (needs approval, pricing and legal text), building the container image on a host with Docker, real sample evaluation.

1. **Local companion service** for firms that want a larger model than the built in one (Presidio plus a transformer on localhost). The page would use it through a build that allows `connect-src` for one loopback address, and fall back to the built in model otherwise.
2. **Speed.** The model is the slow part. Options are a worker pool (needs `worker-src blob:`, which still inherits `connect-src 'none'`), or a hand written WebAssembly kernel (needs `wasm-unsafe-eval`). Neither is needed for ordinary emails and notes.
3. **Hosted app.** Static hosting of the same file, plus accounts, billing and license keys. The page still processes everything locally.
4. **Single tenant container** for firms that need the app inside their own cloud account.
5. **Evaluation on real samples.** Run the scorer on a firm's own redacted documents before any accuracy claim is made to customers.

## Known limits

* The name model finds full names only. A client first name or surname that stands alone in lowercase text, with no client list loaded, is missed. Very unusual names and names with a middle initial that the model has not seen can also be missed, which is what the review screen is for.
* Word pictures, charts and embedded objects are not read. The tool reports them. Scanned PDF pages and picture files are read only on the command line and the server, with the limits above. The single page and the extension skip scanned pages and say so.
* The extension has not been run on the live AI sites. Its page selectors follow how those sites are built and are tested on stand in pages with the same kinds of editor, and the sites change without notice, so each one needs a check in a real browser. A paste into a ProseMirror box turns blank lines into paragraph breaks. The file guard does not see a file picker that a site opens from a script without a field on the page, and it only reads plain text files (PDF, Word, spreadsheets and pictures are reported as not checked). The send guard is tested only on stand in pages: whether it catches Enter and the Send button on each live site is not yet confirmed, and a site that sends through an unlabeled control is not covered. The extension does not rewrite a reply on the page. A long prompt takes about three seconds per page of text because the name model runs on one thread.
* A PDF comes back as masked text, not as a PDF. Table layout in a PDF turns into lines of text, so column headers can end up far from their values.
* Long documents are slow with the model on (about four milliseconds per word piece on a slow machine).
* A surname shared with a firm name is ambiguous. Use the never hide list.
* Restored text uses the first spelling seen for each token.
* Custom regular expressions run in the page and can be slow if written badly. They only affect the person who writes them.
* The benchmark is synthetic. Real world accuracy has to be measured on real redacted samples.
