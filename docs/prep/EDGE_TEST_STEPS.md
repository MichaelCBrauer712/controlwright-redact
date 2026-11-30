# Testing the extension in a real Edge

Why: the extension is a Chrome extension. Microsoft documents that Chrome extensions run in Edge and that the offscreen page our engine uses is supported, and nothing in our manifest conflicts. That is a paper check. It has never been loaded in a real Edge, and a prospect's firm may use Edge. This test takes about 15 minutes. Use made up data only.

## What you need

* The file `controlwright-redact-extension-0.14.0.zip` (rebuilt tonight with the latest fixes).
* Microsoft Edge on your Windows computer.

## Steps

1. Unzip the file into a folder you will keep, for example `C:\Controlwright\extension`. Edge needs the folder, not the zip.
2. In Edge, open `edge://extensions`.
3. Turn on **Developer mode** (a switch in the left column or bottom left, depending on the version).
4. Click **Load unpacked** and choose the unzipped folder.
5. The extension should appear as Controlwright Redact 0.14.0. Its ID should read `nemcpibioikcnoboigaaeaiohodlafac`. If the ID is different, write down what it shows.
6. If the card shows a red **Errors** button, click it and copy what it says. That is the most useful single thing you can send back.
7. Pin the extension (puzzle piece icon in the toolbar, then the pin) so you can open its popup.

## Checks

Use a made up person. For example: "Please update Marguerite Delacroix, SSN 412 55 7908, phone (239) 555 0142."

| # | Check | What should happen |
| --- | --- | --- |
| 1 | Open claude.ai or chatgpt.com, type the sentence above in the message box, press Alt+Shift+S | The name, SSN and phone become tokens in the box |
| 2 | Press Alt+Shift+R | A panel shows the real values for the tokens |
| 3 | Type the sentence again and press Enter without masking | The send is held with a choice: Mask now, Send anyway, Cancel |
| 4 | Click in any text box on any other page (for example a search box or a form), type the sentence, press Alt+Shift+X | That field is masked. A password field is never touched |
| 5 | Open the popup from the toolbar | It opens, shows the version, and lets you paste a client list |
| 6 | Attach a small .txt file with the sentence in it on a chat site | A masked copy is attached |

## If a shortcut does nothing

Edge or another extension may already use that key combination. Open `edge://extensions/shortcuts`, find Controlwright Redact, and see what is assigned. Write down any conflict. Changing a shortcut there is fine for the test.

## What to send back

* Whether each check passed.
* The ID shown on the extension card.
* Any text from the Errors button.
* The Edge version (`edge://version`, first line).

## After the test

Edge Add-ons is a separate store from the Chrome Web Store with its own free developer account. Do not apply for either until the pricing and the privacy policy are settled (see the attorney handout).
