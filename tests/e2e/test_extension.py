"""Loads the built extension into a real Chrome and drives it on mock pages that live at the real site addresses."""
import asyncio, os, subprocess, sys, tempfile, shutil
from playwright.async_api import async_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
CHROME = os.environ.get("CHROME_PATH", "/usr/bin/google-chrome")
EXT = os.path.join(ROOT, "dist", "extension-test")

def run(cmd, env=None):
    e = dict(os.environ); e.update(env or {})
    r = subprocess.run(cmd, cwd=ROOT, env=e, capture_output=True, text=True)
    if r.returncode != 0:
        print(r.stdout, r.stderr); sys.exit(1)

run(["npx", "tsx", "scripts/build-extension.ts"], {"CW_EXT_TEST": "1"})
PM = os.path.join(tempfile.mkdtemp(), "pm.js")
run(["npx", "esbuild", "tests/e2e/ext/pm-page.ts", "--bundle", "--minify", "--format=iife", f"--outfile={PM}", "--log-level=error"])
PM_JS = open(PM).read()

PAGES = {
    # ProseMirror, strict page policy: no inline styles allowed at all
    "https://claude.ai/chat": ("""<!doctype html><title>Claude mock</title><body>
<div id="chat"><div class="font-claude-response" id="reply">Hello</div></div>
<div id="editor-host" data-id=""></div><script>%s</script></body>""" % PM_JS,
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'self'; connect-src 'none'"),
    "https://chatgpt.com/": ("""<!doctype html><title>ChatGPT mock</title><body>
<div data-message-author-role="assistant" id="reply">Hello</div>
<div id="editor-host" data-id="prompt-textarea"></div><script>%s</script></body>""" % PM_JS, None),
    # plain contenteditable, like a Quill box
    "https://gemini.google.com/app": ("""<!doctype html><title>Gemini mock</title><body>
<model-response><message-content id="reply">Hello</message-content></model-response>
<rich-textarea><div class="ql-editor" contenteditable="true" id="box"></div></rich-textarea>
<script>
// An editor that clears itself on Delete without announcing it as an input event, the way the live sites' editors can.
document.getElementById('box').addEventListener('keydown',e=>{ if(e.key==='Delete'){ e.preventDefault(); e.target.textContent=''; } });
</script></body>""", None),
    # a help desk agent screen: a one line subject, a rich reply editor, an internal note and an email field, all on one page
    "https://acme.zendesk.com/agent/tickets/4": ("""<!doctype html><title>Zendesk mock</title><body>
<input id="subject" type="text" placeholder="Subject" style="width:300px;height:24px">
<div id="reply" contenteditable="true" role="textbox" style="min-height:80px;width:400px;border:1px solid #888"></div>
<textarea id="note" rows="3" cols="60"></textarea>
<input id="email" type="email" style="width:300px;height:24px">
<script>
window.__note='';window.__subject='';
document.getElementById('note').addEventListener('input',e=>{window.__note=e.target.value});
document.getElementById('subject').addEventListener('input',e=>{window.__subject=e.target.value});
</script></body>""", None),
    # sites that only need to be on the list: a Kimi style box and a Qwen style box
    "https://www.kimi.com/": ("""<!doctype html><title>Kimi mock</title><body>
<div id="reply" class="markdown">Hello</div><div id="box" contenteditable="true" role="textbox" style="min-height:60px;width:400px;border:1px solid #888"></div></body>""", None),
    "https://chat.qwen.ai/": ("""<!doctype html><title>Qwen mock</title><body>
<div class="markdown" id="reply">Hello</div><textarea id="box" rows="3" cols="60"></textarea></body>""", None),
    # a textarea that keeps its own copy of the value, like a React controlled input
    "https://www.perplexity.ai/": ("""<!doctype html><title>Perplexity mock</title><body>
<div class="prose" id="reply">Hello</div>
<textarea id="box" placeholder="Ask anything" rows="3" cols="60"></textarea>
<button id="go" type="button" aria-label="Submit" style="width:60px;height:30px">Go</button>
<input id="q" type="text" placeholder="Search chats">
<input id="f" type="file" multiple>
<div id="drop" style="width:200px;height:60px;border:1px solid #888">drop here</div>
<script>
window.__state='';window.__sent=[];window.__qsent=[];window.__files=[];window.__pasted=null;
async function rec(fs,via){ for(const f of Array.from(fs)){ window.__files.push({via,name:f.name,text:await f.text()}); } }
document.getElementById('f').addEventListener('change',e=>{ rec(e.target.files,'input'); });
const dz=document.getElementById('drop');
dz.addEventListener('dragover',e=>e.preventDefault());
dz.addEventListener('drop',e=>{ e.preventDefault(); rec(e.dataTransfer.files,'drop'); });
document.getElementById('box').addEventListener('paste',e=>{ window.__pasted=e.clipboardData.getData('text/plain'); if(e.clipboardData.files.length){ e.preventDefault(); rec(e.clipboardData.files,'paste'); } });
const box=document.getElementById('box');
box.addEventListener('input',e=>{window.__state=e.target.value});
function send(){ if(!box.value.trim()) return; window.__sent.push(box.value); box.value=''; window.__state=''; }
box.addEventListener('keydown',e=>{ if(e.key==='Enter'&&!e.shiftKey&&!e.defaultPrevented){ e.preventDefault(); send(); } });
document.getElementById('go').addEventListener('click',send);
document.getElementById('q').addEventListener('keydown',e=>{ if(e.key==='Enter') window.__qsent.push(e.target.value) });
</script></body>""", None),
}

results = []
def check(name, cond, extra=""):
    results.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name + ("" if cond else f"   [{extra}]"))

PROMPT1 = "Robert J. Hendricks (SSN 412-67-9034) asked about the IRA rollover."
PROMPT2 = "Call Bob at 239-555-0148 about the trust."

async def masked(pg, timeout=120000):
    try:
        await pg.wait_for_selector("[data-controlwright-redact] >> .card h4:has-text('Masked')", timeout=timeout)
    except Exception:
        txt = await pg.evaluate("(document.querySelector('[data-controlwright-redact]').shadowRoot.querySelector('.card')||{}).innerText || '(no panel)'")
        raise RuntimeError("the panel never said Masked; it says: " + txt)

async def poll(fn, tries=150, delay=200):
    for _ in range(tries):
        v = await fn()
        if v: return v
        await asyncio.sleep(delay / 1000)
    return None

async def main():
    udd = tempfile.mkdtemp()
    requests = []
    async with async_playwright() as p:
        ctx = await p.chromium.launch_persistent_context(
            udd, executable_path=CHROME, headless=False,
            args=["--headless=new", "--no-sandbox", f"--disable-extensions-except={EXT}", f"--load-extension={EXT}"])
        ctx.on("request", lambda r: requests.append(r.url))

        async def handler(route):
            url = route.request.url.split("#")[0]
            hit = PAGES.get(url) or PAGES.get(url.rstrip("/")) or PAGES.get(url + "/")
            if hit:
                headers = {"content-type": "text/html"}
                if hit[1]: headers["content-security-policy"] = hit[1]
                await route.fulfill(status=200, headers=headers, body=hit[0])
            else:
                await route.abort()
        await ctx.route("https://**/*", handler)

        sw = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event("serviceworker")
        ext_id = sw.url.split("/")[2]
        check("extension loaded with its service worker", ext_id and sw.url.endswith("sw.js"), sw.url)
        check("the extension has its pinned ID, whatever folder it is loaded from", ext_id == "nemcpibioikcnoboigaaeaiohodlafac", ext_id)

        # ---- popup: status, then save an encrypted client list
        pop = await ctx.new_page()
        await pop.goto(f"chrome-extension://{ext_id}/popup.html")
        async def status_text():
            t = await pop.inner_text("#status")
            return t if "Name model" in t else None
        st = await poll(status_text)
        check("popup shows the name model running", st and "Name model running" in st, st)
        await pop.fill("#roster", "Robert J. Hendricks | Bob\nHendricks Family Trust")
        await pop.fill("#pass", "a-long-passphrase")
        await pop.click("#saveRoster")
        msg = await poll(lambda: _msg(pop, "Saved encrypted and loaded"))
        check("client list saved encrypted and loaded", msg, await pop.inner_text("#rosterMsg"))
        blob = await pop.evaluate("chrome.storage.local.get('rosterBlob').then(r => r.rosterBlob || '')")
        check("the saved list is encrypted, not readable", blob and "Hendricks" not in blob and "controlwright-redact-sealed" in blob)
        st2 = await pop.inner_text("#status")
        check("status counts the loaded client list", "Client list loaded (" in st2, st2)

        # A stray heading line in the client list is left out and the popup says so.
        await pop.fill("#roster", "SSN\nRobert J. Hendricks | Bob\nHendricks Family Trust")
        await pop.click("#saveRoster")
        noted = await poll(lambda: pop.evaluate("document.getElementById('status').innerText.includes('column heading')"))
        st_note = await pop.inner_text("#status")
        check("a heading line in the client list is reported in the popup", noted, st_note)
        check("the note names the line and says it was left out", "Line 1" in st_note and '"SSN"' in st_note and "left out" in st_note, st_note)
        check("the list still loads with the real client", "Client list loaded (1 person)" in st_note, st_note)
        check("the save message points to the notes", "Notes about the list" in await pop.inner_text("#rosterMsg"), await pop.inner_text("#rosterMsg"))
        await pop.fill("#roster", "Robert J. Hendricks | Bob\nHendricks Family Trust")
        await pop.click("#saveRoster")
        clean = await poll(lambda: pop.evaluate("(() => { const t = document.getElementById('status').innerText; return t.includes('Client list loaded') && !t.includes('column heading'); })()"))
        check("the note goes away once the heading line is removed", clean, await pop.inner_text("#status"))

        # The older checks below press Enter inside the editor to make a new paragraph, so the send guard is off for them.
        await pop.uncheck("#sendGuard")
        await poll(lambda: pop.evaluate("chrome.storage.local.get('settings').then(r => !!r.settings && r.settings.sendGuard === false)"))

        # ---- Claude mock: ProseMirror under a strict page policy
        page = await ctx.new_page()
        console = []
        page.on("console", lambda m: console.append(m.text))
        await page.goto("https://claude.ai/chat")
        await page.wait_for_selector("[data-controlwright-redact]", state="attached", timeout=20000)
        check("the Redact bar appears on the Claude page", await page.locator("[data-controlwright-redact] >> .bar").count() == 1)
        bg = await page.evaluate("getComputedStyle(document.querySelector('[data-controlwright-redact]').shadowRoot.querySelector('.bar')).backgroundColor")
        check("the bar is styled even though the page forbids inline styles", bg == "rgb(20, 33, 61)", bg)

        await page.click(".ProseMirror")
        await page.keyboard.type(PROMPT1)
        await page.keyboard.press("Enter")
        await page.keyboard.type("Second paragraph with Bob again.")
        paras = await page.evaluate("window.__paras()")
        check("the editor holds what was typed", len(paras) == 2 and "Hendricks" in paras[0], str(paras))

        await page.get_by_role("button", name="Mask", exact=True).click()
        await masked(page)
        paras = await page.evaluate("window.__paras()")
        joined = "\n".join(paras)
        check("the editor's own document now holds masked text", "[NAME_" in joined and "[SSN_1]" in joined, joined)
        check("no original value is left in the editor", not any(w in joined for w in ["Hendricks", "412-67-9034", "Robert", "Bob"]), joined)
        check("two paragraphs stay two paragraphs", len(paras) == 2, str(paras))
        card = await page.inner_text("[data-controlwright-redact] >> .card")
        check("the panel says what was masked", "SSN" in card and "name" in card, card)
        name_tok = __import__("re").search(r"\[NAME_\d+\]", paras[0]).group(0)

        # undo
        await page.get_by_role("button", name="Undo").click()
        await poll(lambda: _has(page, "Hendricks"))
        paras = await page.evaluate("window.__paras()")
        check("undo puts the original text back", "Hendricks" in paras[0] and "412-67-9034" in paras[0], str(paras))

        # mask again with the hotkey path (the same message the keyboard shortcut sends)
        async def command(cmd, url):
            await sw.evaluate("async (c) => { const tabs = await chrome.tabs.query({}); for (const t of tabs) { try { await chrome.tabs.sendMessage(t.id, {cw: 'command', command: c}); } catch (e) {} } }", cmd)
        await command("mask-prompt", "https://claude.ai/*")
        await masked(page)
        paras = await page.evaluate("window.__paras()")
        check("the shortcut masks the prompt box too", "[SSN_1]" in "\n".join(paras), str(paras))
        check("the same person keeps the same token", name_tok in "\n".join(paras), f"{name_tok} / {paras}")

        # ---- restore: a reply that uses the tokens
        reply = f"Thanks. For {name_tok} we should review [SSN_1] before the rollover."
        await page.evaluate("t => { document.getElementById('reply').textContent = t }", reply)
        await page.evaluate("() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('reply')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }")
        await page.get_by_role("button", name="Restore", exact=True).click()
        await page.wait_for_selector("[data-controlwright-redact] >> .card pre", timeout=20000)
        shown = await page.inner_text("[data-controlwright-redact] >> .card pre")
        check("restore shows the real values in a panel", "Robert J. Hendricks" in shown and "412-67-9034" in shown, shown)
        page_reply = await page.inner_text("#reply")
        check("the page's own reply is left untouched", name_tok in page_reply and "412-67-9034" not in page_reply, page_reply)

        # restore with no selection reads the last reply
        await page.evaluate("() => getSelection().removeAllRanges()")
        await page.get_by_role("button", name="Close").click()
        await page.get_by_role("button", name="Restore", exact=True).click()
        await page.wait_for_selector("[data-controlwright-redact] >> .card pre", timeout=20000)
        shown2 = await page.inner_text("[data-controlwright-redact] >> .card pre")
        check("restore with nothing selected finds the last reply", "412-67-9034" in shown2, shown2)

        # ---- a second prompt in the same session: new value gets the next token, old values keep theirs
        await page.get_by_role("button", name="Close").click()
        await page.evaluate("() => { const v = window.__pm; v.dispatch(v.state.tr.delete(0, v.state.doc.content.size)); }")
        await page.click(".ProseMirror")
        await page.keyboard.type(PROMPT2)
        await page.get_by_role("button", name="Mask", exact=True).click()
        await masked(page)
        p2 = "\n".join(await page.evaluate("window.__paras()"))
        first_tok = name_tok[:-1] + "_FIRST]"
        check("a second prompt masks the phone number and the nickname", "[PHONE_1]" in p2 and first_tok in p2 and "239-555" not in p2 and "Bob" not in p2, p2)

        # ---- the engine page can be closed by the browser; the tokens survive
        await sw.evaluate("chrome.offscreen.closeDocument()")
        await asyncio.sleep(0.5)
        await page.get_by_role("button", name="Close").click()
        await page.evaluate("() => { const v = window.__pm; v.dispatch(v.state.tr.delete(0, v.state.doc.content.size)); }")
        await page.click(".ProseMirror")
        await page.keyboard.type("Robert J. Hendricks called 239-555-0148 again.")
        await page.get_by_role("button", name="Mask", exact=True).click()
        await masked(page)
        p3 = "\n".join(await page.evaluate("window.__paras()"))
        check("tokens are the same after the engine page was restarted", name_tok in p3 and "[PHONE_1]" in p3, p3)

        # ---- ChatGPT mock: the box is found by its id
        gpt = await ctx.new_page()
        await gpt.goto("https://chatgpt.com/")
        await gpt.wait_for_selector("[data-controlwright-redact]", state="attached", timeout=20000)
        await gpt.click("#prompt-textarea")
        await gpt.keyboard.type("Please summarize for Robert J. Hendricks, SSN 412-67-9034.")
        await gpt.get_by_role("button", name="Mask", exact=True).click()
        await masked(gpt)
        g = "\n".join(await gpt.evaluate("window.__paras()"))
        check("ChatGPT style editor: masked, same tokens as before", name_tok in g and "[SSN_1]" in g and "412-67" not in g, g)
        await gpt.evaluate("t => { document.querySelector('[data-message-author-role=assistant]').textContent = t }", f"Ok, {name_tok} noted.")
        await gpt.get_by_role("button", name="Restore", exact=True).click()
        await gpt.wait_for_selector("[data-controlwright-redact] >> .card pre", timeout=20000)
        check("ChatGPT style reply is found without a selection", "Robert J. Hendricks" in await gpt.inner_text("[data-controlwright-redact] >> .card pre"))

        # ---- Gemini mock: plain contenteditable
        gem = await ctx.new_page()
        await gem.goto("https://gemini.google.com/app")
        await gem.wait_for_selector("[data-controlwright-redact]", state="attached", timeout=20000)
        await gem.click(".ql-editor")
        await gem.keyboard.type("Email robert@hendricksfamily.com about the trust.")
        await gem.get_by_role("button", name="Mask", exact=True).click()
        await masked(gem)
        gt = await gem.inner_text(".ql-editor")
        check("Gemini style box: email masked", "[EMAIL_" in gt and "hendricksfamily" not in gt, gt)

        # ---- Perplexity mock: textarea that tracks its value from input events
        pplx = await ctx.new_page()
        await pplx.goto("https://www.perplexity.ai/")
        await pplx.wait_for_selector("[data-controlwright-redact]", state="attached", timeout=20000)
        await pplx.click("#box")
        await pplx.keyboard.type("What did Robert J. Hendricks pay? SSN 412-67-9034")
        await pplx.get_by_role("button", name="Mask", exact=True).click()
        await masked(pplx)
        state = await pplx.evaluate("window.__state")
        check("textarea: the page's own state sees the masked text", "[SSN_1]" in state and "412-67" not in state, state)

        # ---- send guard
        await pop.bring_to_front()
        await pop.check("#sendGuard")
        await poll(lambda: pop.evaluate("chrome.storage.local.get('settings').then(r => !!r.settings && r.settings.sendGuard === true)"))
        g1 = await ctx.new_page()
        await g1.goto("https://www.perplexity.ai/")
        await g1.wait_for_selector("[data-controlwright-redact]", state="attached", timeout=20000)
        sent = lambda: g1.evaluate("window.__sent")
        bar_text = "(document.querySelector('[data-controlwright-redact]').shadowRoot.querySelector('.warn.on')||{}).textContent || ''"
        card_h4 = lambda t: f"[data-controlwright-redact] >> .card h4:has-text('{t}')"
        async def press_until_sent(pg, want, tries=6):
            for _ in range(tries):
                await pg.keyboard.press("Enter")
                got = await poll(lambda: pg.evaluate(f"window.__sent.length >= {want}"), tries=15, delay=200)
                if got: return True
            return False

        LEAKY = "Please check on Robert J. Hendricks, SSN 412-67-9034."
        await g1.click("#box")
        await g1.keyboard.type(LEAKY)
        badge = await poll(lambda: g1.evaluate(bar_text))
        check("the bar warns while personal data is still visible in the box", badge and "unmasked" in badge, str(badge))
        await g1.keyboard.press("Enter")
        await g1.wait_for_selector(card_h4("Stopped before sending"), timeout=60000)
        check("Enter is stopped and nothing is sent", await sent() == [], str(await sent()))
        check("the stopped Enter adds no new line and keeps the text", await g1.evaluate("document.getElementById('box').value") == LEAKY)
        panel = await g1.inner_text("[data-controlwright-redact] >> .card")
        check("the panel says what is still visible", "SSN" in panel and "name" in panel, panel)

        await g1.get_by_role("button", name="Send anyway").click()
        went = await poll(lambda: g1.evaluate("window.__sent.length >= 1"))
        check("Send anyway sends the message as it is", went and (await sent())[0] == LEAKY, str(await sent()))

        await g1.click("#box")
        await g1.keyboard.type(LEAKY)
        await g1.keyboard.press("Enter")
        await g1.wait_for_selector(card_h4("Stopped before sending"), timeout=60000)
        await g1.get_by_role("button", name="Mask now").click()
        await masked(g1)
        panel = await g1.inner_text("[data-controlwright-redact] >> .card")
        check("after Mask now the panel says to read it and send", "Read it" in panel, panel)
        boxv = await g1.evaluate("document.getElementById('box').value")
        check("Mask now masked the box without sending", "[SSN_1]" in boxv and "412-67" not in boxv and len(await sent()) == 1, boxv)
        gone = await poll(lambda: g1.evaluate(f"!({bar_text})"))
        check("the unmasked count goes away once the box is masked", gone)
        ok = await press_until_sent(g1, 2)
        s2 = (await sent())[1] if len(await sent()) > 1 else ""
        check("the masked message is sent on the next Enter", ok and "[SSN_1]" in s2 and "Hendricks" not in s2 and "412-67" not in s2, s2)

        await g1.click("#box")
        await g1.keyboard.type("What is the capital of France?")
        ok = await press_until_sent(g1, 3)
        check("a message with nothing to mask goes out", ok and (await sent())[2] == "What is the capital of France?", str(await sent()))

        await g1.click("#box")
        await g1.keyboard.type(LEAKY)
        await g1.click("#go")
        await g1.wait_for_selector(card_h4("Stopped before sending"), timeout=60000)
        check("clicking Send is stopped too", len(await sent()) == 3, str(await sent()))
        await g1.get_by_role("button", name="Cancel").click()
        check("Cancel closes the panel and keeps the text", await g1.locator("[data-controlwright-redact] >> .card").count() == 0 and await g1.evaluate("document.getElementById('box').value") == LEAKY)

        await g1.click("#box")
        await g1.keyboard.press("Control+A")
        await g1.keyboard.type("Thanks, that is all.")
        await g1.click("#go")
        ok = await poll(lambda: g1.evaluate("window.__sent.length >= 4"))
        check("clicking Send on a clean message sends it once after the check", ok and (await sent())[3] == "Thanks, that is all." and len(await sent()) == 4, str(await sent()))

        await g1.click("#q")
        await g1.keyboard.type("Robert J. Hendricks 412-67-9034")
        await g1.keyboard.press("Enter")
        await asyncio.sleep(1)
        check("a single line field such as a search box is never guarded", await g1.evaluate("window.__qsent.length") == 1)

        # ProseMirror: the guard holds back the Enter that would split the paragraph
        cl = await ctx.new_page()
        await cl.goto("https://claude.ai/chat")
        await cl.wait_for_selector("[data-controlwright-redact]", state="attached", timeout=20000)
        await cl.click(".ProseMirror")
        await cl.keyboard.type(LEAKY)
        await cl.keyboard.press("Enter")
        await cl.wait_for_selector(card_h4("Stopped before sending"), timeout=60000)
        check("in a rich editor the stopped Enter makes no new paragraph", len(await cl.evaluate("window.__paras()")) == 1)
        await cl.get_by_role("button", name="Mask now").click()
        await masked(cl)
        for _ in range(6):
            await cl.keyboard.press("Enter")
            if await poll(lambda: cl.evaluate("window.__paras().length >= 2"), tries=15, delay=200): break
        check("after masking, Enter reaches the rich editor again", len(await cl.evaluate("window.__paras()")) >= 2)
        # An editor may clear itself on Delete without announcing an input event, so the count must still go away.
        gm = await ctx.new_page()
        await gm.goto("https://gemini.google.com/app")
        await gm.wait_for_selector("[data-controlwright-redact]", state="attached", timeout=20000)
        await gm.click("#box")
        await gm.keyboard.type(LEAKY)
        badge = await poll(lambda: gm.evaluate(bar_text))
        check("the unmasked count shows in a plain editable box", badge and "unmasked" in badge, str(badge))
        await gm.keyboard.press("Control+A")
        await gm.keyboard.press("Delete")
        gone = await poll(lambda: gm.evaluate(f"!({bar_text})"))
        check("the unmasked count goes away when an editor clears itself without an input event", gone)

        # switching the guard off lets everything through at once
        await pop.bring_to_front()
        await pop.uncheck("#sendGuard")
        await poll(lambda: pop.evaluate("chrome.storage.local.get('settings').then(r => !!r.settings && r.settings.sendGuard === false)"))
        await asyncio.sleep(0.5)
        await g1.bring_to_front()
        await g1.click("#box")
        await g1.keyboard.type(LEAKY)
        await g1.keyboard.press("Enter")
        went = await poll(lambda: g1.evaluate("window.__sent.length >= 5"), tries=25)
        check("with the guard switched off a message goes straight out", went and (await sent())[4] == LEAKY and await g1.locator("[data-controlwright-redact] >> .card").count() == 0, str(await sent()))
        await pop.check("#sendGuard")
        await poll(lambda: pop.evaluate("chrome.storage.local.get('settings').then(r => !!r.settings && r.settings.sendGuard === true)"))

        # ---- file guard
        await pop.bring_to_front()
        await pop.check("#fileGuard")
        await poll(lambda: pop.evaluate("chrome.storage.local.get('settings').then(r => !!r.settings && r.settings.fileGuard === true)"))
        await g1.bring_to_front()
        files = lambda: g1.evaluate("window.__files")
        any_card = "[data-controlwright-redact] >> .card"
        PII_TXT = b"Client: Robert J. Hendricks\nSSN 412-67-9034\n"
        CLEAN_TXT = b"Agenda for the quarterly review.\nItems: fees, rebalancing and benchmarks.\n"
        await g1.set_input_files("#f", {"name": "clean.txt", "mimeType": "text/plain", "buffer": CLEAN_TXT})
        ok = await poll(lambda: g1.evaluate("window.__files.length >= 1"))
        fl = await files()
        check("a text file with nothing to mask is attached without a prompt", ok and fl[0]["name"] == "clean.txt" and fl[0]["text"] == CLEAN_TXT.decode(), str(fl))
        await poll(lambda: g1.evaluate("!document.querySelector('[data-controlwright-redact]').shadowRoot.querySelector('.card')"))

        await g1.set_input_files("#f", {"name": "client.txt", "mimeType": "text/plain", "buffer": PII_TXT})
        await g1.wait_for_selector(card_h4("Stopped before attaching"), timeout=60000)
        check("a text file with personal data is stopped and not attached", len(await files()) == 1)
        panel = await g1.inner_text(any_card)
        check("the panel names the file and what it holds", "client.txt" in panel and "SSN" in panel and "Mask and attach" in panel, panel)
        await g1.get_by_role("button", name="Cancel").click()
        check("Cancel leaves the file out and empties the picker", len(await files()) == 1 and await g1.evaluate("document.getElementById('f').value") == "")

        await g1.set_input_files("#f", {"name": "client.txt", "mimeType": "text/plain", "buffer": PII_TXT})
        await g1.wait_for_selector(card_h4("Stopped before attaching"), timeout=60000)
        await g1.get_by_role("button", name="Mask and attach").click()
        ok = await poll(lambda: g1.evaluate("window.__files.length >= 2"))
        await asyncio.sleep(0.5)
        fl = await files()
        f2 = fl[1] if len(fl) > 1 else {}
        check("Mask and attach gives the page a masked copy under a new name", ok and f2.get("name") == "client masked.txt" and "[SSN_1]" in f2.get("text", "") and "412-67" not in f2.get("text", "") and "Hendricks" not in f2.get("text", ""), str(f2))
        check("the page saw one file for one pick", len(fl) == 2, str(fl))

        await g1.set_input_files("#f", {"name": "client2.txt", "mimeType": "text/plain", "buffer": PII_TXT})
        await g1.wait_for_selector(card_h4("Stopped before attaching"), timeout=60000)
        await g1.get_by_role("button", name="Attach anyway").click()
        ok = await poll(lambda: g1.evaluate("window.__files.length >= 3"))
        fl = await files()
        check("Attach anyway gives the page the file as it is", ok and fl[2]["name"] == "client2.txt" and fl[2]["text"] == PII_TXT.decode(), str(fl[2:] if len(fl) > 2 else fl))

        await g1.set_input_files("#f", {"name": "statement.pdf", "mimeType": "application/pdf", "buffer": b"%PDF-1.4 stand in"})
        await g1.wait_for_selector(card_h4("Not checked before attaching"), timeout=60000)
        panel = await g1.inner_text(any_card)
        check("a PDF is held back as not checked and the panel says to mask it first", "statement.pdf" in panel and "PDF" in panel and "Mask and attach" not in panel and len(await files()) == 3, panel)
        await g1.get_by_role("button", name="Cancel").click()
        await g1.set_input_files("#f", {"name": "statement.pdf", "mimeType": "application/pdf", "buffer": b"%PDF-1.4 stand in"})
        await g1.wait_for_selector(card_h4("Not checked before attaching"), timeout=60000)
        await g1.get_by_role("button", name="Attach anyway").click()
        ok = await poll(lambda: g1.evaluate("window.__files.length >= 4"))
        check("a PDF goes through when the person chooses Attach anyway", ok and (await files())[3]["name"] == "statement.pdf")

        dt = await g1.evaluate_handle("() => { const d = new DataTransfer(); d.items.add(new File(['Account holder Robert J. Hendricks, SSN 412-67-9034'], 'drop.txt', {type: 'text/plain'})); return d; }")
        await g1.dispatch_event("#drop", "dragover", {"dataTransfer": dt})
        await g1.dispatch_event("#drop", "drop", {"dataTransfer": dt})
        await g1.wait_for_selector(card_h4("Stopped before attaching"), timeout=60000)
        check("a dropped file with personal data is stopped", len(await files()) == 4)
        await g1.get_by_role("button", name="Mask and attach").click()
        ok = await poll(lambda: g1.evaluate("window.__files.length >= 5"))
        fl = await files()
        f5 = fl[4] if len(fl) > 4 else {}
        check("a dropped file arrives masked, through the page's own drop handler", ok and f5.get("via") == "drop" and "[SSN_1]" in f5.get("text", "") and "412-67" not in f5.get("text", ""), str(f5))

        await g1.evaluate("() => { const d = new DataTransfer(); d.items.add(new File(['x'], 'shot.png', {type: 'image/png'})); document.getElementById('box').dispatchEvent(new ClipboardEvent('paste', {clipboardData: d, bubbles: true, cancelable: true})); }")
        await g1.wait_for_selector(card_h4("Not checked before attaching"), timeout=60000)
        panel = await g1.inner_text(any_card)
        check("a pasted picture is held back as not checked", "picture" in panel and len(await files()) == 5, panel)
        await g1.get_by_role("button", name="Attach anyway").click()
        ok = await poll(lambda: g1.evaluate("window.__files.length >= 6"))
        check("a pasted picture reaches the page after Attach anyway", ok and (await files())[5]["via"] == "paste")

        await g1.evaluate("() => { const d = new DataTransfer(); d.items.add(new File(['x'], 'cells.png', {type: 'image/png'})); d.setData('text/plain', 'plain pasted words'); document.getElementById('box').dispatchEvent(new ClipboardEvent('paste', {clipboardData: d, bubbles: true, cancelable: true})); }")
        ok = await poll(lambda: g1.evaluate("window.__files.length >= 7"))
        check("a paste that carries text is left alone and reaches the page at once", ok and await g1.evaluate("window.__pasted") == "plain pasted words" and (await files())[6]["name"] == "cells.png" and await g1.locator(any_card).count() == 0)

        await pop.bring_to_front()
        await pop.uncheck("#fileGuard")
        await poll(lambda: pop.evaluate("chrome.storage.local.get('settings').then(r => !!r.settings && r.settings.fileGuard === false)"))
        await asyncio.sleep(0.5)
        await g1.bring_to_front()
        await g1.set_input_files("#f", {"name": "client3.txt", "mimeType": "text/plain", "buffer": PII_TXT})
        ok = await poll(lambda: g1.evaluate("window.__files.length >= 8"))
        check("with the file guard switched off a file goes straight in", ok and (await files())[7]["text"] == PII_TXT.decode() and await g1.locator(any_card).count() == 0)
        await pop.bring_to_front()
        await pop.check("#fileGuard")
        await poll(lambda: pop.evaluate("chrome.storage.local.get('settings').then(r => !!r.settings && r.settings.fileGuard === true)"))

        # ---- locking the client list
        await pop.bring_to_front()
        await pop.click("#lock")
        locked = await poll(lambda: _msg(pop, "locked"))
        check("locking the client list is shown", locked, await pop.inner_text("#rosterMsg"))
        # The engine page restarts after a lock, so the status line catches up a moment later.
        await poll(lambda: pop.evaluate("document.getElementById('status').innerText.toLowerCase().includes('locked')"))
        st3 = await pop.inner_text("#status")
        check("status says the client list is locked", "locked" in st3.lower(), st3)
        await pop.fill("#pass", "wrong-passphrase")
        await pop.click("#unlock")
        bad = await poll(lambda: _msg(pop, "Wrong passphrase"))
        check("a wrong passphrase is refused", bad, await pop.inner_text("#rosterMsg"))
        await pop.fill("#pass", "a-long-passphrase")
        await pop.click("#saveRoster")  # no text visible while locked, so nothing saves
        await pop.fill("#pass", "")

        # ---- industry profile from the popup
        await pop.bring_to_front()
        await pop.check("#prof-insurance")
        await poll(lambda: pop.evaluate("chrome.storage.local.get('profiles').then(r => (r.profiles || []).includes('insurance'))"))
        ind = await ctx.new_page()
        await ind.goto("https://gemini.google.com/app")
        await ind.wait_for_selector("[data-controlwright-redact]", state="attached", timeout=20000)
        await ind.click(".ql-editor")
        await ind.keyboard.type("Policy number: HO3-4481920-01 and claim # CL-2024-889123. Policy limit of $500,000 applies.")
        await ind.get_by_role("button", name="Mask", exact=True).click()
        await masked(ind)
        it = await ind.inner_text(".ql-editor")
        check("an industry profile switched on in the popup masks policy and claim numbers", "[POLICY_1]" in it and "[CLAIM_1]" in it and "HO3-" not in it and "$500,000" in it, it)

        # ---- team rules file: built with the command line tool, opened in the popup
        rules_dir = tempfile.mkdtemp()
        open(os.path.join(rules_dir, "clients.txt"), "w").write("Dana Whitfield | Dana\nWhitfield Family Trust\n")
        open(os.path.join(rules_dir, "patterns.json"), "w").write('[{"name":"Household","regex":"HH-\\\\d{5}","type":"CLIENTID"}]')
        rules_file = os.path.join(rules_dir, "team.cwrules")
        run(["npx", "tsx", "src/server/cli.ts", "rules", "build", "--out", rules_file, "--name", "Naples office", "--roster", os.path.join(rules_dir, "clients.txt"), "--profile", "advisor", "--patterns", os.path.join(rules_dir, "patterns.json")], {"CW_RULES_PASSPHRASE": "shared rules passphrase"})
        await pop.bring_to_front()
        await pop.fill("#rulesPass", "wrong wrong wrong wrong")
        await pop.set_input_files("#rulesFile", rules_file)
        wrong = await poll(lambda: pop.evaluate("document.getElementById('rulesMsg').textContent.includes('Wrong passphrase')"))
        check("a wrong passphrase does not open the team rules file", wrong, await pop.inner_text("#rulesMsg"))
        await pop.fill("#rulesPass", "shared rules passphrase")
        await pop.set_input_files("#rulesFile", rules_file)
        opened = await poll(lambda: pop.evaluate("document.getElementById('rulesMsg').textContent.startsWith('Loaded')"))
        check("the team rules file opens in the popup", opened, await pop.inner_text("#rulesMsg"))
        stored = await pop.evaluate("chrome.storage.local.get(['rosterBlob','team','profiles']).then(r => JSON.stringify(r))")
        check("the stored client list from the rules file stays encrypted", "Whitfield" not in stored and "controlwright-redact-sealed" in stored, stored[:200])
        check("the rules file switched the industries", await pop.is_checked("#prof-advisor") and not await pop.is_checked("#prof-insurance"))
        team = await ctx.new_page()
        await team.goto("https://gemini.google.com/app")
        await team.wait_for_selector("[data-controlwright-redact]", state="attached", timeout=20000)
        await team.click(".ql-editor")
        await team.keyboard.type("Dana Whitfield, household HH-20871, passport no. 543219876, trust: Whitfield Family Trust.")
        await team.get_by_role("button", name="Mask", exact=True).click()
        await masked(team)
        tt = await team.inner_text(".ql-editor")
        check("loaded team rules mask the listed client, the firm pattern and the industry number", "Whitfield" not in tt and "HH-20871" not in tt and "543219876" not in tt and "[CLIENTID_1]" in tt and "[PASSPORT_1]" in tt, tt)
        await pop.bring_to_front()
        await pop.click("#dropRules")
        dropped = await poll(lambda: pop.evaluate("document.getElementById('rulesMsg').textContent.startsWith('Stopped')"))
        check("the team rules can be dropped", dropped, await pop.inner_text("#rulesMsg"))

        # ---- the any field hotkey, on a help desk page, and the new sites
        async def command_to(pg, cmd):
            # Like the real shortcut, it goes to the tab in front, and only that one.
            await pg.bring_to_front()
            await sw.evaluate("async (c) => { const tabs = await chrome.tabs.query({active: true, lastFocusedWindow: true}); for (const t of tabs) { try { await chrome.tabs.sendMessage(t.id, {cw: 'command', command: c}); } catch (e) {} } }", cmd)
        async def panel_text(pg):
            return await pg.evaluate("(document.querySelector('[data-controlwright-redact]').shadowRoot.querySelector('.card')||{}).innerText || ''")
        async def close_panel(pg):
            await pg.evaluate("(() => { const b = [...document.querySelector('[data-controlwright-redact]').shadowRoot.querySelectorAll('.card button')].find(x => /^(close|ok|done)$/i.test(x.textContent.trim())); if (b) b.click(); })()")

        zd = await ctx.new_page()
        await zd.goto("https://acme.zendesk.com/agent/tickets/4")
        await zd.wait_for_selector("[data-controlwright-redact]", state="attached", timeout=20000)
        check("the Zendesk agent screen is on the site list", True)

        # a selection in a text area: only the selected words are masked
        await zd.click("#note")
        await zd.keyboard.type("Intro line stays. SSN 412-67-9034 inside. Trailing 239-555-0199 stays.")
        await zd.evaluate("(() => { const t = document.getElementById('note'); const a = t.value.indexOf('SSN'); const b = t.value.indexOf(' inside.') + ' inside.'.length; t.focus(); t.setSelectionRange(a, b); })()")
        await command_to(zd, "mask-field")
        await masked(zd)
        note = await zd.evaluate("document.getElementById('note').value")
        check("any field hotkey masks only the selected part of a text area", "Intro line stays. " in note and "[SSN_" in note and "412-67-9034" not in note and note.endswith(" Trailing 239-555-0199 stays."), note)
        check("the page's own state sees the partial change", await zd.evaluate("window.__note") == note)
        check("the panel says it masked the selection", "in the selection" in await panel_text(zd), await panel_text(zd))
        await close_panel(zd)

        # a one line field with nothing selected: the whole value
        await zd.click("#subject")
        await zd.keyboard.type("Re: SSN 412-67-9034 for the rollover")
        await command_to(zd, "mask-field")
        await masked(zd)
        subj = await zd.evaluate("document.getElementById('subject').value")
        check("any field hotkey masks a one line field", "[SSN_" in subj and "412-67-9034" not in subj and subj.startswith("Re: ") and subj.endswith(" for the rollover"), subj)
        check("the page sees the one line field change", await zd.evaluate("window.__subject") == subj)
        await close_panel(zd)

        # an email type field
        await zd.click("#email")
        await zd.keyboard.type("robert@hendricksfamily.com")
        await command_to(zd, "mask-field")
        await masked(zd)
        em = await zd.evaluate("document.getElementById('email').value")
        check("any field hotkey masks an email type field", "hendricksfamily" not in em and "[EMAIL_" in em, em)
        await close_panel(zd)

        # a rich editor: the selected sentence only
        await zd.click("#reply")
        await zd.keyboard.type("Keep this. Call 239-555-0148 now. Keep that.")
        await zd.evaluate("(() => { const r = document.getElementById('reply'); const n = r.firstChild; const a = n.data.indexOf('Call'); const b = n.data.indexOf(' Keep that.'); r.focus(); const s = getSelection(); s.setBaseAndExtent(n, a, n, b); })()")
        await command_to(zd, "mask-field")
        await masked(zd)
        rich = await zd.inner_text("#reply")
        check("any field hotkey masks only the selected sentence in a rich editor", "Keep this." in rich and "Keep that." in rich and "[PHONE_" in rich and "555-0148" not in rich, rich)
        await close_panel(zd)

        # no field focused: nothing is guessed
        await zd.evaluate("document.activeElement && document.activeElement.blur()")
        before_note = await zd.evaluate("document.getElementById('note').value")
        await command_to(zd, "mask-field")
        await zd.wait_for_selector(card_h4("Nothing was changed"), timeout=20000)
        check("with no field focused the hotkey changes nothing and says so", "not in a text field" in await panel_text(zd) and await zd.evaluate("document.getElementById('note').value") == before_note, await panel_text(zd))
        await close_panel(zd)

        for host_url, name in (("https://www.kimi.com/", "Kimi"), ("https://chat.qwen.ai/", "Qwen")):
            pg = await ctx.new_page()
            await pg.goto(host_url)
            try:
                await pg.wait_for_selector("[data-controlwright-redact]", state="attached", timeout=20000)
                ok = True
            except Exception:
                ok = False
            check(f"{name} is on the site list: the Redact bar appears", ok)
            if ok:
                await pg.click("#box")
                await pg.keyboard.type("Wire for SSN 412-67-9034 please.")
                await pg.get_by_role("button", name="Mask", exact=True).click()
                await masked(pg)
                txt = await pg.evaluate("(document.getElementById('box').value !== undefined) ? document.getElementById('box').value : document.getElementById('box').innerText")
                check(f"{name} box masked", "[SSN_" in txt and "412-67-9034" not in txt, txt)
            await pg.close()

        # ---- no outside traffic from any page or from the extension
        outside = [u for u in requests if not u.startswith(("chrome-extension://", "data:", "blob:")) and not any(u.startswith(h) for h in ("https://claude.ai/", "https://chatgpt.com/", "https://gemini.google.com/", "https://www.perplexity.ai/", "https://acme.zendesk.com/", "https://www.kimi.com/", "https://chat.qwen.ai/"))]
        check("nothing was requested outside the mock pages and the extension", not outside, str(outside))
        csp_errs = [c for c in console if "Content Security Policy" in c or "Refused to" in c]
        check("the strict page policy caused no refusals from the extension", not csp_errs, str(csp_errs))
        await ctx.close()

async def _has(pg, needle):
    return needle in "\n".join(await pg.evaluate("window.__paras()"))

async def _msg(pop, needle):
    t = await pop.inner_text("#rosterMsg")
    return needle.lower() in t.lower()

asyncio.run(main())
passed = sum(1 for _, ok in results if ok)
print(f"\n{passed}/{len(results)} checks passed")
sys.exit(0 if passed == len(results) else 1)
