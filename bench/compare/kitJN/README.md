# Same file test kit

Purpose: run the same invented files through two tools and score both outputs the same way, so the comparison for a prospect rests on results and not on claims.

Everything in the files is invented (the Castellane household). No client data is in them.

## What is in this folder

| Item | What it is |
| --- | --- |
| `01_tax_lots_csv.txt`, `02_trust_agreement.txt`, `03_review_notes_and_email.txt`, `manual/04_scanned_will.txt` | The answer key. `[[text\|TAG]]` must be masked, `{{text}}` must stay readable. Never send these to anyone. |
| `roster.txt` | A client list for the "with client list" run |
| `build-handouts.ts` | Strips the markers and builds the files a firm is handed: a CSV, a trust agreement as text and as PDF, review notes with an outgoing email, and an image only scanned will |
| `FIRM_STEPS.txt` | The plain instructions that go to the firm with the handouts |
| `run-controlwright.ts` | Runs Controlwright over the handouts the way a person would send them |
| `score-outputs.ts` | Scores any folder of masked output files against the key |

## Steps

1. Build the handouts: `npx tsx bench/compare/kitJN/build-handouts.ts` (writes to `bench/out/kitJN/handouts`). Send the firm the files in that folder, with `FIRM_STEPS.txt`.
2. The firm runs each file through PrivacyScrubber under its own key, once, no retries, and sends back a folder of outputs.
3. Score theirs: `npx tsx bench/compare/kitJN/score-outputs.ts <their outputs folder> --verbose`
4. Run ours the same way and score it:
   `npx tsx bench/compare/kitJN/run-controlwright.ts bench/out/kitJN/handouts bench/out/kitJN/cw --profiles=advisor,legal --ocr`
   `npx tsx bench/compare/kitJN/score-outputs.ts bench/out/kitJN/cw --verbose`
   Add `--list` for the run with the client list. Leave off `--ocr` to see what the browser page and extension do with the scan (they have no scan reader).

## How scoring works

The scorer reads only the output files. Each file belongs to the key document with the same number at the start of its name. A document with no output counts as missed. Text, CSV and text PDFs are scored by the script. A picture, or a PDF with no text layer (a redacted scan), is scored by eye: the script prints a checklist of what must not be readable and what must still be readable.

Two cautions when reading the numbers:

* The key was written by us, after we fixed the faults found in the pilot, so a high score here is optimistic. On documents nobody on our side has seen, expect 70 to 85 percent fully masked.
* Masking is not anonymization. The score says how much of the marked personal data was hidden, not whether either tool meets any legal duty. That judgment belongs to the firm's attorney, compliance consultant and IT provider.
