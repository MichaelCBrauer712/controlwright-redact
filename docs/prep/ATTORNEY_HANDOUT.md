# Controlwright Redact: items for your attorney

Prepared for Michael Brauer, Controlwright LLC. This is a list of questions and documents to take to an attorney. It is not legal advice and it does not say what the law requires.

## The product in plain terms

Controlwright Redact is software that replaces personal information (names, Social Security numbers, account numbers, addresses, birth dates, emails and phone numbers) with tokens before a person pastes text or opens a file in an AI tool. The real values stay on the user's own computer, and a reply can be turned back into real values there. It is aimed at registered investment advisers and similar firms.

How it runs, as built:
* A single HTML file that blocks all network access by policy, a command line program, a local server or container the firm runs itself, a Chrome extension, and a gateway for Claude desktop. In all of them the text is processed on the user's computer.
* A separate account site (sign in, billing, license keys) is written but not deployed. It would hold an email address, a plan and billing records through Stripe. It would never receive client text.
* License keys are signed files checked offline.
* The software finds personal information with rules, an optional client list, and a small name model. Nothing is perfect: on documents it had not seen it fully masked about 70 to 85 percent of the marked items, and on invented test files after tuning it scored higher. It can miss things.

## Documents to have drafted or reviewed

1. **Software license or terms of use.** Grant, seat or device limits, a ban on resale, a limitation of liability and disclaimer of warranty, and a plain statement that the tool can miss personal information and that the user must review output. Governing law and venue (Florida).
2. **Privacy policy.** One for the website and account site, and one the Chrome Web Store requires for the extension. The extension is designed to send nothing off the computer. Have the attorney confirm the wording matches what the software actually does.
3. **Data processing agreement.** Ask whether one is needed at all when client text never reaches Controlwright. A firm's compliance consultant may still ask for one.
4. **A pilot or evaluation agreement.** For free trials such as the one offered to a prospect: no warranty, no use with live client data unless the firm decides otherwise, who owns feedback, how long it runs.
5. **Website and marketing wording.** What may be said about the product, and what may not.

## Questions

1. **No compliance claims.** The product makes none. It is described as masking, never as anonymization or de identification, and never as HIPAA compliant. Does the attorney want that stated on the site and in the license? Whether a firm's use fits its duties (Regulation S-P, GLBA, vendor oversight, books and records, client agreements) belongs to that firm's attorney and compliance officer.
2. **Limit of liability.** If the tool misses a Social Security number and a firm is harmed, what contract terms and insurance limit Controlwright's exposure? Can a cap be tied to fees paid?
3. **Errors and omissions and cyber insurance.** Ask a broker for software errors and omissions (technology E&O) coverage for a product that handles personal data, and whether claims about missed personal data are excluded. Ask what the quote needs: revenue, customer count, contract terms.
4. **A competitor's license.** PrivacyScrubber's package license requires a key for commercial use and bars reverse engineering and extracting its rules for a competing product, and a public listing calls it MIT while the package says proprietary. Before anyone runs their software next to ours, or before any "better than" claim is published, what is safe? Under the plan chosen, the prospect firm would run their software under its own key and send only output files back.
5. **Comparative advertising.** What proof is needed before statements about another product, and about our own accuracy, can be public? Our figures come from test sets written by us.
6. **Conflict disclosure.** Michael may advise a firm and also offer it his own product. What written disclosure and consent is wise? The reply already sent to the prospect disclosed that Controlwright is building a similar tool.
7. **Name and mark.** Clearance for "Controlwright" and "Controlwright Redact" for software, and whether to register.
8. **Open source and third party parts.** The name model is public domain (CC0) and the scan reader is Apache 2.0. The full list is in `docs/THIRD_PARTY.md` and `docs/THIRD_PARTY_LICENSES.txt`. Does the notice text meet each license?
9. **Existing obligations.** Whether any invention assignment, outside business or confidentiality terms in current or past employment agreements affect who owns this software or how it can be sold.
10. **Entity.** Whether Controlwright LLC is the right owner of the software, and whether a separate entity should hold the product.

## What to bring to the meeting

* This list and the pricing one pager.
* The product description above and `docs/GATEWAY.md` and `docs/ARCHITECTURE.md` from the project.
* The text of PrivacyScrubber's license as shown on their site, once you have a copy. Do not install or run their software for this purpose.
* The reply sent to the prospect (it disclosed the product).
