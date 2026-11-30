# Controlwright Redact

Mask client data before it goes into an AI tool, then put the real values back afterward.

Built for registered investment advisers and other firms that handle client names, account numbers and tax IDs. Everything runs inside the browser tab. Nothing is uploaded, stored or sent anywhere, and the page is blocked by its own security policy from making network requests.

Status: 0.14.0. The page, the command line and local server, Word and PDF files, audit receipts, ten industry profiles, shared team rules files, reading of scans and pictures (command line and server), signed license keys and a Chrome extension with a send guard and a file guard, and a masking gateway for Claude desktop are built. The hosted site and the container image are written but not deployed or built. See `docs/ARCHITECTURE.md`.

## What it does

1. **Client list matching.** Paste your clients and households. The tool finds them in any text: full names, nicknames, first names alone, misspelled surnames, "Smith, Robert" order, possessives, couples such as "Robert and Mary Smith", trusts, and exact account, SSN and email values. The list is checked as it loads: a stray heading such as "SSN", "Client Name" or "Notes:", or a pasted sentence, is left out so it cannot be masked as a name, and the page, popup, command line and API each say which line was left out. A table with columns the tool does not read is still used, and the skipped columns are named.
2. **Pattern detection.** SSN and ITIN, EIN, ABA routing numbers (checksum), card numbers (Luhn), accounts, phone numbers, emails, birth dates, street addresses and city, state and ZIP. Also passwords, API keys and tokens, private key blocks, recovery phrases and connection strings (type SECRET), Bitcoin and Ethereum wallet addresses (CRYPTO, checked by checksum), IBANs (mod 97), national IDs such as the UK National Insurance number, Canadian SIN (Luhn), German tax ID, Aadhaar, PAN, CPF, BSN and Medicare numbers (NATIONALID), international phone numbers, IP addresses, personal profile links and links that carry a secret. Labeled policy, claim, member, contract and loan numbers are masked in every mode. Toll free numbers, CUSIPs and ISINs are left readable.
3. **Name finding for people who are not on the list.** A 1.4 MB name model reads the text in any casing, so "spoke with marcus delgado" is found with no title, greeting or capital letter to go on. Rules add titles, greetings, signatures, introductions ("spoke with"), roles ("his CPA, ..."), trusts and a first name dictionary. The model runs inside the page in plain TypeScript and can be switched off in Settings.
4. **Spreadsheets.** CSV and XLSX files get a column plan: mask, keep, or scan for each column. Securities data such as symbols, quantities and market values is left alone. XLSX sheet names, cell notes, headers, footers and document properties are scrubbed as well.
5. **Word and PDF files.** A Word (.docx) file comes back as a Word file with the same formatting. The body, headers, footers, footnotes, comments, tracked changes, field codes, link addresses, author names and document properties are all masked, and the thumbnail is removed. A name that Word split across several formatting runs is still found. Pictures, charts and embedded objects inside a Word file cannot be read, and the tool says so. A PDF is read for its text, which is then masked like pasted text. The result is masked text, not a redacted copy of the PDF.
6. **Scans and pictures.** On the command line and the local server, a PDF page with no text and a picture file (`.png`, `.jpg`, `.bmp`, `.gif`, `.tif`, `.webp`) are read by a text reader that runs on the computer, then masked like any other text. See "Scans and pictures" below for what it can and cannot do. The single page and the Chrome extension cannot do this, because their security policy forbids the workers and WebAssembly a text reader needs, so they report scanned pages and skip them.
7. **Industry profiles.** Pick the kinds of firm you are: financial advisors, CPAs and tax preparers, insurance, legal, healthcare, broker dealers, DevOps and security teams, mortgage and lending, human resources and payroll, or sales and CRM. Each adds the identifiers that kind of firm sees (policy, claim, case, matter and medical record numbers, vehicle numbers, bar numbers, PINs, driver's license and passport numbers, customer, order, ACAT and wire references, cloud account IDs, user names, MAC addresses, loan and MERS numbers, employee numbers and hire dates, CRM record IDs), the labels that introduce a person ("insured:", "plaintiff:", "patient:", "beneficiary:"), column rules for spreadsheets, and a list of well known firms, carriers, courts and systems that must stay readable. Profiles can be combined.
8. **Team rules file.** One person sets up the client list, the never hide list, the industries and the firm's own patterns, and saves them as one encrypted file. Everyone else opens it with the passphrase and starts from the same rules. The file is always encrypted because it carries the client list.
9. **Review screen.** Every mask is highlighted. Click one to leave it visible. Select any text to hide it. A final check lists words that are still visible and might be names.
10. **Reversible tokens.** `[NAME_1]`, `[SSN_1]` and so on. Paste the AI's answer back in and the real values return, even if the AI changed the brackets. The token key can be saved as an encrypted file (PBKDF2 SHA-256 with 250,000 iterations, AES-GCM).
11. **Audit receipts.** After a run, one button (or `--receipt` on the command line) writes a small JSON receipt for the file: the date, the program version, the settings used (industry profiles, strict mode, all dates, name model, whether a team rules file or client list was loaded), how many items of each type were masked, how many were left for review or masked by hand, and SHA 256 fingerprints of the input and the output. It holds no names, no values and no file names, so it can go in a compliance file. The digest at the bottom is a checksum, not a signature: anyone can recompute it, so it shows the receipt was not edited by accident, not that nobody forged it. A label such as a matter number can be added with `--label`.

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

## Chrome extension

The extension masks the box you type in on ChatGPT, Claude, Gemini, Perplexity, Copilot, Grok, Mistral and DeepSeek, and shows the real values for a reply when you ask. It uses the same engine and name model as the page, inside the browser, with no network access.

```bash
npm run build:ext      # writes dist/extension/ and dist/controlwright-redact-extension-<version>.zip
```

Install it while it is not in the Chrome Web Store: open `chrome://extensions`, turn on Developer mode, choose Load unpacked, and pick the `dist/extension` folder (or unzip the zip and pick that folder). To update, unzip the new version over the same folder (or any folder) and press the reload arrow on the extension's card. Since 0.11.1 the extension has a fixed ID (`nemcpibioikcnoboigaaeaiohodlafac`), so the saved client list and settings carry over to a new version from any folder. Copies loaded before 0.11.1 had an ID that came from their folder, so move the client list across once by hand: open the old copy's popup, unlock the list, copy it, then paste it into the new copy and save.

How it is used:

* Type your prompt as usual, then press **Alt+Shift+S** (or the Mask button on the small bar at the bottom right of the page). The box is rewritten with tokens such as `[NAME_1]`, and a panel says what was masked, lists words that look like personal data but were not masked (each with a Mask it button), and offers Undo.
* Send the prompt. When the reply comes back, press **Alt+Shift+R** (or Restore). The panel shows the reply with the real values put back. Select part of the reply first to restore only that part. The page itself is never edited, so the AI site never sees a real value.
* **Any field.** Press **Alt+Shift+X** with the cursor in any text field on any page (a help desk reply, a CRM note, a web form, an email box) to mask that field. Select part of the text first and only the selection is masked, so the rest of the field is not touched. The shortcut works on sites that are not on the list, because pressing it grants the extension access to that one tab. Nothing is guessed: if the cursor is not in a field, the panel says so and changes nothing.
* The toolbar popup holds the client list (saved encrypted with a passphrase you choose, and locked again when the browser closes), the settings, a Forget all tokens button and the license key.
* **Send guard.** While you type, the extension quietly checks the prompt box. If personal data is still visible, the bar shows how many items are unmasked. Pressing Enter or the site's Send button then stops, and a panel lists what is still there with three choices: **Mask now** (masks the box and sends nothing, so you can read the result and press Enter yourself), **Send anyway** (sends the message as it is, once) and **Cancel**. A prompt with nothing to mask goes out as usual. A single line field such as a search box is never held back. Switch it off with the checkbox in the popup. If the check itself fails, the panel says so and the next Enter or Send goes through, so the guard never traps a message.
* **File guard.** When you attach a file, the extension looks at it first. A text file (txt, csv, tsv, json, html, eml and similar, up to 12,000 characters) is checked with the same engine and goes in without a prompt if nothing is found. If it holds personal data, a panel offers **Mask and attach** (the site receives a masked copy named like `notes masked.txt`, with the same tokens as your prompts so Restore still works), **Attach anyway** or **Cancel**. A PDF, Word file, spreadsheet or picture cannot be read inside the extension, so the panel says it was not checked and offers Attach anyway or Cancel; mask those in Controlwright Redact (the page or the command line) first and attach the masked copy. It covers the file picker, dragging a file onto the page and pasting a copied file or picture. A checkbox in the popup switches it off.
* The same person gets the same token in every prompt for the rest of the browser session. Inside one prompt, a bare surname after a title ("Dear Mr. Hendricks") is tied to the full name found earlier or later in that prompt, and comes out as the same person (for example [NAME_1_LAST]). A bare surname in a later prompt gets its own token. The token map is held in memory only and is gone when the browser closes.
* On a site that is not on the list, the popup's Use on this page button adds the bar for that tab only. The shortcuts also work there.

The extension requests no site access beyond the sites above (ChatGPT, Claude, Gemini, Perplexity, Copilot, Grok, Mistral, DeepSeek, Kimi, Qwen and the Zendesk agent screen) and the tab you ask it to use. Its pages are held to a policy that allows no network connection at all. See the privacy notes in `docs/ARCHITECTURE.md`.

What the send guard cannot promise: it catches Enter and clicks on a button that looks like a send button (its label says send or submit), and it was tested on stand in pages with editors of the same kinds as the real sites, not on the live sites. A site that sends through some other control, a mobile app, or a prompt sent by another extension is not covered. Text typed and sent within about half a second may be checked at the moment of sending, which takes a moment longer. The guard looks for personal data the same way Mask does, so anything Mask would miss, it misses too.

What the file guard cannot promise: a site that opens the file picker from a script, without a file field on the page, is not seen. A paste that carries text along with a picture (copied spreadsheet cells do this) is left alone, because the text is covered by the send guard and replaying a mixed paste could lose it. Like the send guard, it was tested on stand in pages and not on the live sites.

What is not built yet: the reply is shown in a panel instead of being rewritten in place. The page selectors for each AI site were written from how those sites are built and tested against editors of the same kind (ProseMirror, a plain editable box, a textarea) on stand in pages, not on the live sites, which change without notice. Check each site in your own browser before you rely on it, and report any site where Mask finds no box or the guard does not stop a send.

## Masking gateway for Claude desktop

`dist/controlwright-gateway-<version>.mcpb` is an extension file for Claude desktop (Settings, Extensions, Install Extension). It lets Claude read from a system your firm uses, one read only request at a time, while names and numbers are replaced with tokens on this computer before Claude sees the answer. Finished documents get their real values back in a file on this computer, and the real values are never returned to Claude. With no configuration file chosen it runs a built in sample system with made up clients. Build it with `npm run build:gateway`. See `docs/GATEWAY.md` for the configuration format, the checks it runs, and its limits.

## Command line, local server and container

```bash
npm run build && npm run build:cli      # writes dist/cli/ (one folder, needs Node 22 or newer)
export CW_PASSPHRASE='a long passphrase'   # protects the key file, never typed on the command line

node dist/cli/controlwright-redact scrub notes.txt --roster clients.txt
node dist/cli/controlwright-redact restore ai-answer.txt --vault notes.cwvault
CW_API_KEY=a-long-random-value node dist/cli/controlwright-redact serve --port 8787
```

`scrub` handles `.txt`, `.md`, `.csv`, `.xlsx`, `.docx`, `.pdf` and picture files (`.png`, `.jpg`, `.jpeg`, `.bmp`, `.gif`, `.tif`, `.tiff`, `.webp`). A Word file comes back as `.scrubbed.docx`, a PDF or a picture as `.scrubbed.txt`; `--pdf-password` opens a protected PDF. It writes an encrypted key file beside the result. Useful options:

* `--profile advisor,cpa,insurance,legal,healthcare,brokerdealer,devops,mortgage,hr,crm` switches on industry rules (any mix). A misspelled name is an error, never a silently weaker mask.
* `--rules team.cwrules` loads a team rules file. `rules build --out team.cwrules --roster clients.txt --profile advisor` makes one, and `rules show team.cwrules` prints counts only, never client names. The passphrase comes from the environment variable named by `--rules-passphrase-env` (default `CW_RULES_PASSPHRASE`) and must have at least 12 characters.
* `--all-dates` masks every date, and `--no-ocr` leaves scans and pictures unread.
* `--receipt` writes an audit receipt next to the result (`<result>.receipt.json`) and prints a short summary. `--label <text>` adds a label to it.

`serve` listens on this computer only unless you pass `--host`, and refuses to listen on any other address without an API key. It serves the same web page at `/` and a small REST API under `/v1/` (sessions, scrub, scrub-csv, scrub-docx, scrub-pdf, scrub-image, restore, `/healthz`; Word, PDF and picture files travel as base64 in the JSON body; a session can name its `profiles`, and `/healthz` says whether the text reader is available). Text is held in memory only and nothing is written to disk or logged. The name model runs on a pool of worker threads, one per core up to eight.

### Scans and pictures

* The text reader is Tesseract (Apache-2.0) with English data, bundled in `dist/cli/ocr/`. It never touches the network. A test (`tests/ocr-offline.test.ts`) runs the real command line on a picture and on scanned PDFs with every connection, name lookup and fetch recorded and refused, reader threads included, and expects none.
* A scanned PDF page is read from the picture stored in it, so JPEG, fax style (CCITT) and stencil mask scans work. A PDF that mixes typed pages and scans keeps the typed pages as they were and reads only the scans.
* The output is text, not a changed picture. The tool does not black out the original image.
* The reader makes mistakes, especially on poor scans, small print and numbers that look alike. Every result says so. Compare it with the picture before you rely on it, because a digit read wrongly can slip past a pattern check.
* Not supported: handwriting, scans that are rotated or upside down, languages other than English, and text inside pictures that are inside Word files.
* It is part of the paid plans. The free demo plan leaves scans unread and says why. Which plan gets it is a pricing choice that has not been made final.
* Reading takes a few seconds per page and uses up to three threads (`CW_OCR_WORKERS` changes that).

The `Dockerfile` and `docker-compose.example.yml` run the same server as a read only, non root, single tenant container for a firm's own network. They have not been built on a machine with Docker yet.

## License keys

Release builds can require a license. A key is a small signed file that the program checks on its own, with no network. The program carries only the public key, so it can verify keys and cannot make them.

```bash
npm run license -- keygen --out license-private.key      # once, on your own computer. Keep the private key in a password manager.
npm run license -- issue --private license-private.key --plan firm --holder "Acme Advisors" --seats 5 --days 365
CW_LICENSE_PUBKEY=<public key> CW_ENFORCE_LICENSE=1 npm run build && npm run build:cli   # a build that enforces licenses
npm run e2e:license                                        # browser test of an enforcing build with throwaway keys
```

Without a key an enforcing build runs as a demo: text up to 4,000 characters, tables up to 50 rows, client lists up to 25 lines, no Excel, no Word, PDFs up to 3 pages, no server. Plans are `solo`, `firm` (adds the local server and API) and `container` (adds the container build). The numbers and plan rules are placeholders in one table, `PLAN_LIMITS` in `src/license/license.ts`, until pricing is decided. Builds without `CW_ENFORCE_LICENSE=1` are open, which is what development and the tests use.

Honest limit: the program runs on the customer's computer and its code is readable, so this stops casual copying and gives you a clean way to sell, expire and renew. It is not copy protection against a determined person. The license agreement is what covers the rest.

## How accurate is it

On 400 synthetic RIA documents with 2,218 labeled items and the client list loaded, the rules alone fully masked 93.2 percent. Adding the name model brought that to 99.9 percent. For people who are not on the client list the figure went from 76.2 to 99.8 percent, and for lowercase chat style text from 66.1 to 98.9 percent. With no client list loaded the figure is 92.6 percent, because client first names and surnames that stand alone can only come from the list. False masks of firm names, custodians and fund names fell as well, from 20 of 531 to 9 (all of them a client named Price next to the firm Price Waterhouse). The full tables are in `docs/BENCHMARK.md`.

I also wrote a separate pack of 14 messy, realistic advisor documents (emails, lowercase chat, call notes, a transfer form, a CRM export, dictated notes) in `bench/realistic`. Before any fixes it fully masked 81.5 percent of the marked items with a client list and 62.9 percent without. The gaps it exposed were fixed: repeat mentions of a name already seen in the same text, birth dates after a "DOB" label, last four digits after an SSN or account label, digits and birth dates spoken as words, lowercase titles, couples, and addresses split by a comma. It now scores 100 percent and 91.7 percent (121 of 132), but the pack drove those fixes, so only the first run is an honest measure. Run it with `npm run realistic`.

### Side by side test against another tool

`bench/compare` scores any tool that turns text into masked text, by the output alone, so it can be pointed at another product or at this one with different settings. A pack is a folder of documents with markers: `[[text|TAG]]` must be masked, `{{text}}` must stay readable. Each item is scored on the words that must be gone, with checks for digits spoken as words and for identifiers split by spaces. The harness also checks that putting the real values back returns the original text exactly. Run `npx tsx bench/compare/run.ts bench/compare/packH`, add `--verbose` to list every miss and `--only "Controlwright (no"` to run one mode.

Six packs of realistic documents are included. Pack F (10 documents) and pack G (10 documents) were used to tune the detectors, so their results are tuned results: with no client list loaded, F went from 61.3 to 100 percent of items and G from 62.4 to 93.5 percent. Pack H (6 documents, 58 items to mask, 65 to keep readable) was written after the detectors were frozen and run once: 72.4 percent fully masked, token recall 79.5 percent, 3 of 65 readable items wrongly masked, and restore exact on 6 of 6. After fixing the gaps it exposed (a preparer tax ID, parcel numbers, private network server names, contract numbers, a second name after "Borrowers:", the surname of a family, a "Jr." suffix), it scores 93.1 percent, but that second figure is a tuned figure. Pack I (7 documents, 74 items to mask) was the next honest test: 77.0 percent fully masked, token recall 78.4 percent. The misses it exposed (a spoken style passphrase, a passport written with letters and a space, a surname first name in capitals, an unlabeled birth date after a question about a DOB, SWIFT and BIC codes, a name that ran into the next form column) were fixed, and it now scores 83.8 percent, which is a tuned figure. Pack J (7 documents, 65 items to mask, 50 to keep readable) was written after those fixes and run once with nothing tuned: **83.1 percent fully masked, token recall 86.8 percent.** Of its 12 readable items that were masked, 6 were mistakes in how the pack was marked (cities and a PO box inside an address that is masked whole), 1 was a card's last four digits, 1 was a signature, and 4 were the firm's own office address and main phone number, which no tool can tell from a client's without a list of the firm's own details (the never hide list exists for that). The pack also exposed one real bug, now fixed: a number earlier on a line could swallow the street address that followed it. So a fair expectation on documents the tool has never seen, with no client list, is roughly 70 to 85 percent of identifiers fully masked, which is why the review screen and a person reading the result stay part of the process. PrivacyScrubber's software was never run, so no claim of being better or worse than it is made here. Pack K (8 documents, 73 items to mask, 45 to keep readable) was written after that and run once with nothing tuned: **71.2 percent fully masked, token recall 77.1 percent, 0 of 45 readable items wrongly masked.** Two of its 21 imperfect items were mistakes in how the pack was scored (the word "next" contains the letters of "ext", and a kept price contains the digits 612 of a masked tax number). The real gaps it exposed (a password introduced with "which is", backup and recovery codes, a social security number typed one digit at a time, a VIN with a typo in its check digit, ids introduced by a few words such as "claim opened as", street names ending in Cove, a UK address with its town and country, a hyphenated given name such as Soon-Ok, a first name typed in lower case, a nickname of a name found earlier, a spoken account number with the word dash, a spoken email, and a first name list that was too short) were fixed, and it now scores 91.8 percent, which is a tuned figure. The four unseen figures so far are 72.4, 77.0, 83.1 and 71.2 percent, so the fair expectation stays at roughly 70 to 85 percent. The next pack is the next honest test.

An adapter for PrivacyScrubber is in `bench/compare/adapters.ts`. It is switched off unless the environment variable `CW_COMPARE_PS` points at an installed copy of their package, and it has not been run. Their license is proprietary and bars reverse engineering and extracting their taxonomies for a competing product, so get a license and have an attorney read it before running it or publishing any comparison.

These numbers are optimistic because the test documents were written by the same team that wrote the rules. The name model was trained by someone else on different data, which is why it is a fair addition to the test, but the names and sentences are still synthetic. Treat the figures as a regression guard. The honest measure is a run on a firm's own redacted samples, and the review screen exists because no automatic tool is perfect. Always read the scrubbed text before it leaves your hands.

Speed: the model costs about four milliseconds per word piece on a slow machine, so a long email takes a few seconds and a ten page document about half a minute. The result of the rules appears as soon as the model is done, and Settings has a switch to turn it off.

## Privacy model

* The healthcare profile masks every date and ZIP code and the identifiers on the HIPAA list, but Controlwright Redact does not claim that its output meets the HIPAA de identification standard. That is a legal question for your attorney and your compliance officer, and a person has to read the result.
* The name model is a file inside the page. It is never downloaded, and it does not need WebAssembly, so the policy below stays as strict as it was.
* No network access. The built file carries a Content Security Policy with `default-src 'none'` and `connect-src 'none'`, and only the page's own script, pinned by hash, may run.
* No storage in the page. Nothing is written to localStorage, cookies or disk. Closing the tab erases the client list and the token key. The extension is the one place something is kept: the client list, if you choose to save it, is stored encrypted (PBKDF2 and AES-GCM) and unreadable without your passphrase, and the token map lives in memory only.
* The token key file is encrypted with a passphrase you choose. Nobody, including Controlwright, can recover a lost passphrase.
* The build is reproducible from this repository. Production dependencies are checked for license problems and known vulnerabilities (`npm audit` reports none).

## Layout

```
src/core/     detection engine, tokens, tables (runs in the browser and in Node)
src/model/    name model: tokenizer, inference engine, detector
models/       the name model file, its license and provenance
tools/        converter that makes the model file from the upstream package
hosted/       account, billing and license site (code only, not deployed)
src/ocr/      text reader for scans and pictures (Node only)
src/pdf/      PDF text and page picture extraction
src/license/  signed license keys and plan limits
src/server/   command line, local server, worker thread pool (Node only)
src/extension/ Chrome extension: service worker, engine page and worker, page script, popup
src/gateway/  masking gateway for Claude desktop: configuration, read only client, field masker, MCP server, sample system
src/web/      the single page app
bench/        synthetic data generator and scorer; bench/compare is the side by side harness and its packs
tests/        unit tests (Vitest) and a browser test (tests/e2e)
scripts/      single file build with a script hash policy, license scan
docs/         architecture, benchmark results, third party licenses
```

## License

Proprietary. Copyright 2026 Controlwright LLC. See `LICENSE`.
