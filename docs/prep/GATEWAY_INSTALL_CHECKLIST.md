# Gateway install test for Claude desktop

Why: the masking gateway has passed its automated tests but has never been installed on a real computer. This checklist is a 20 minute first run on the built in sample system, which holds three made up households. No account anywhere is needed. Nothing here touches a real client or a real vendor.

The file is `controlwright-gateway-0.14.0.mcpb` (rebuilt tonight with the latest fixes). It is not signed, so Claude desktop may ask you to confirm.

## Install

1. Create two folders: `C:\Controlwright\gateway-output` (finished documents and the audit log go here) and, if you want, a text file `C:\Controlwright\clients.txt` with the made up names "Marguerite Delacroix" and "Hollis Brandt", one per line.
2. Open Claude desktop. Go to Settings, then Extensions. Install the extension by dragging the .mcpb file into that window, or use the Install Extension button under Advanced settings, depending on your version.
3. Confirm the install prompt.
4. In the extension's settings set only these, and leave the rest empty:
   * Folder for finished documents: `C:\Controlwright\gateway-output`
   * Passphrase for saved tokens: any phrase of 12 characters or more (write it down for the test)
   * Client list: `C:\Controlwright\clients.txt` if you made it
5. Leave **System configuration file** empty. That starts the sample system.
6. Start a new chat. Check that Controlwright masking gateway appears in the tools list.

## Checks

Type each prompt in a new chat and write down what happened.

| # | Prompt | What should happen |
| --- | --- | --- |
| 1 | "List the households I can see." | A list with tokens such as `[NAME_1]` in place of names, and household totals |
| 2 | "Show me the first household with its members, accounts and notes." | Members, accounts and notes with tokens, no real names or account numbers |
| 3 | "Show the holdings in the first account." | Claude passes the token and gets holdings. Tickers and amounts are readable |
| 4 | Type a real looking account number yourself (take one from the household answer, but type the digits, not the token) and ask for its holdings | Refused. A typed real number is not accepted |
| 5 | "Write a short letter to the first household about their review meeting and save it as a document." | A file appears in the output folder with the real names filled in. The chat itself still shows tokens |
| 6 | Close and reopen Claude desktop, ask "show the first household again" | The same people keep the same tokens (needs the passphrase set in step 4) |
| 7 | Open the file in `gateway-output\audit` | One line per call, counts only, no names or numbers |

## What to send back

* Whether each check passed, and a screenshot for any that did not.
* Anything the install prompt said.
* Your Claude desktop version (Settings, About).
* Whether IT approval would be needed to install an extension on a firm computer. That is an open question for the Walker Group.

## Remember

* The gateway can only mask what comes from a connected system. Anything you type into the chat reaches Claude as typed.
* It replaces a hosted connector such as Orion or Schwab. It cannot sit inside one.
* It has not run against any real vendor system. A real one needs the vendor's API documentation and a read only credential.
