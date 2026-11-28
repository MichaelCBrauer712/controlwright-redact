# Realistic test pack

Fourteen messy advisor documents with made up people. They are written to look like real work: typos, lowercase chat, copy pasted email threads, voice dictation, CRM notes, custodian forms.

Markers in the `.txt` files:

* `[[text]]` is personal data that must be masked.
* `{{text}}` is something that must stay readable (a custodian, a fund, a firm, an ordinary phrase that looks like a name).
* Anything the tool masks that is not marked is reported as a stray, to be judged by eye.

`roster.txt` is the client list used in the "client list loaded" runs. Run the pack with `npm run realistic`.

To add your own: copy a real document, replace every real name and number with a fake one, keep the layout and habits, mark it up with the same brackets and drop it in this folder.

## Results so far

| Run | With client list and model | No client list, model on |
|---|---|---|
| First run, before any fixes | 81.5% | 62.9% |
| After fixes | 100% | 85.9% |

The second row is not an independent measure, because the pack was used to find and fix the gaps. What is left without a client list is almost all bare first names with no cue and no earlier full name in the same text ("Carol", "Walt", "Bob"). Those can only come from the client list.
