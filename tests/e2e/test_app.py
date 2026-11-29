import asyncio, json, sys, os
from playwright.async_api import async_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
URL = "file://" + os.path.join(ROOT, "dist", "controlwright-redact.html")
TMP = os.path.join(ROOT, "bench", "out", "e2e")
CHROME = os.environ.get("CHROME_PATH", "/usr/bin/google-chrome")
os.makedirs(TMP, exist_ok=True)

def make_fixtures():
    import openpyxl
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Robert Smith Holdings"
    ws.append(["Account Name", "Account Number", "Symbol", "Quantity", "Market Value"])
    ws.append(["Robert J. Smith", "1234-5678", "AAPL", 100, 18250.5])
    ws.append(["Mary Smith", "9988-7766", "MSFT", 50, 21500])
    wb.properties.creator = "Dana Reyes"
    wb.save(os.path.join(TMP, "positions.xlsx"))
    open(os.path.join(TMP, "positions.csv"), "w").write('Account Name,Account Number,Symbol,Quantity,Market Value\n"Smith, Robert J.",1234-5678,AAPL,100,"$18,250.00"\nLinda Hargrove-Cole IRA,9988-7766,MSFT,50,"$21,500.00"\n')
    open(os.path.join(TMP, "notes.csv"), "w").write('Account Name,Notes\n"Smith, Robert J.","called oluwaseun adeyemi at the CPA firm, then followed up with the trustee"\nMary Smith,"Sent the Form 1099-DIV to the Internal Revenue Service"\n')

    import docx as _docx
    from docx.shared import RGBColor as _RGB
    d = _docx.Document()
    d.core_properties.author = "Dana Reyes"; d.core_properties.title = "Hendricks review"
    d.sections[0].header.paragraphs[0].text = "Confidential: Hendricks Family Trust"
    d.add_heading("Annual review: Robert J. Hendricks", 1)
    para = d.add_paragraph()
    para.add_run("Robert "); r2 = para.add_run("Hendricks"); r2.bold = True; r2.font.color.rgb = _RGB(200, 0, 0)
    para.add_run(" (SSN 412-67-"); para.add_run("9034").italic = True
    para.add_run(") asked about the IRA rollover. His CPA Tom Nguyen is at tom@nguyencpa.com. Account number: 9988-7766-12.")
    d.add_comment(runs=[para.runs[0]], text="Check the SSN", author="Dana Reyes", initials="DR")
    d.save(os.path.join(TMP, "review.docx"))
    from reportlab.lib.pagesizes import letter
    from reportlab.pdfgen import canvas
    c = canvas.Canvas(os.path.join(TMP, "sample.pdf"), pagesize=letter)
    c.drawString(72, 740, "Meeting notes: Robert J. Hendricks (SSN 412-67-9034)")
    c.drawString(72, 722, "Called his CPA Tom Nguyen at 239-555-0148 about the IRA rollover.")
    c.showPage()
    c.drawString(72, 740, "Page two: Carol Hendricks, DOB 4/12/1955, email carol@example.com")
    c.showPage(); c.save()
    c = canvas.Canvas(os.path.join(TMP, "scan.pdf"), pagesize=letter)
    c.rect(100, 100, 300, 300, fill=1); c.showPage(); c.save()
make_fixtures()
results = []
def check(name, cond, extra=""):
    results.append((name, bool(cond), extra))
    print(("PASS " if cond else "FAIL ") + name + (f"  [{extra}]" if extra and not cond else ""))

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=["--no-sandbox"])
        ctx = await b.new_context(accept_downloads=True)
        page = await ctx.new_page()
        console, requests, csp = [], [], []
        page.on("console", lambda m: console.append(f"{m.type}: {m.text}"))
        page.on("pageerror", lambda e: console.append(f"pageerror: {e}"))
        page.on("request", lambda r: requests.append(r.url))
        await page.goto(URL)
        await page.wait_for_selector("#scrubBtn")
        check("page loads with no console errors", not [c for c in console if c.startswith(("error", "pageerror"))], str(console))

        # roster
        await page.click("#tab-roster")
        await page.click("#rosterSample")
        await page.click("#rosterApply")
        status = await page.inner_text("#rosterStatus")
        check("roster loads", "Loaded" in status, status)

        # a stray heading line is left out and the page says so
        await page.fill("#rosterText", "SSN\nRobert J. Smith | Bob")
        await page.click("#rosterApply")
        status_note = await page.inner_text("#rosterStatus")
        check("a heading line in the client list is reported on the page", "Loaded: 1 person" in status_note and "Line 1" in status_note and "left out" in status_note, status_note)
        await page.click("#rosterSample")
        await page.click("#rosterApply")

        # text scrub
        await page.click("#tab-scrub")
        text = "Spoke with Bob Smith today and his wife Mary. SSN 123-45-6789, account 1234-5678. Mike Torres will call. Attorney Jane Whitfield has the trust documents.\n\nThanks,\nDana Reyes"
        await page.fill("#input", text)
        await page.click("#scrubBtn")
        await page.wait_for_selector("#textResult:not(.hidden)")
        out = await page.input_value("#output")
        check("names masked", "Bob" not in out and "Smith" not in out and "Whitfield" not in out and "Reyes" not in out, out)
        check("ids masked", "123-45-6789" not in out and "1234-5678" not in out, out)
        check("allow list respected", "Mike Torres" in out, out)
        marks = await page.locator("mark.m").count()
        check("review highlights shown", marks >= 6, str(marks))

        # click to keep
        first = page.locator("mark.m", has_text="Jane Whitfield")
        await first.click()
        out2 = await page.input_value("#output")
        check("clicking a highlight keeps it visible", "Jane Whitfield" in out2 and "Bob" not in out2, out2)
        kept = await page.locator("#kept button").count()
        check("kept chip shown", kept == 1, str(kept))
        await page.locator("#kept button").first.click()
        out3 = await page.input_value("#output")
        check("chip click masks again", "Whitfield" not in out3, out3)

        # audit receipt for the text result
        import json as _json
        async with page.expect_download() as dr:
            await page.click("#receiptBtn")
        dlr = await dr.value
        pr = TMP + "/receipt.json"
        await dlr.save_as(pr)
        rtext = open(pr).read()
        rec = _json.loads(rtext)
        check("audit receipt downloads from the page", dlr.suggested_filename.startswith("controlwright-receipt-") and rec.get("format") == "controlwright-redact-receipt" and rec.get("kind") == "text" and rec["masked"]["total"] >= 1, rtext[:200])
        check("the receipt holds no client values", "Whitfield" not in rtext and "123-45-6789" not in rtext and "Jane" not in rtext, rtext[:300])
        check("the receipt carries the app version and a digest", rec["app"]["version"] and len(rec["digest"]) == 64, rtext[:200])

        # mask selection
        await page.evaluate("""() => { const r = document.getElementById('review'); const w = document.createTreeWalker(r, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { const i = n.data.indexOf('trust documents'); if (i >= 0) { const range = document.createRange(); range.setStart(n, i); range.setEnd(n, i + 5); const s = getSelection(); s.removeAllRanges(); s.addRange(range); return; } } }""")
        await page.select_option("#maskType", "CUSTOM")
        await page.click("#maskSelBtn")
        out4 = await page.input_value("#output")
        check("mask selection works", "trust" not in out4.lower().split("[")[-1] or "[CUSTOM_1]" in out4, out4)

        # restore
        await page.click("#tab-restore")
        ai = out3.replace("Thanks", "Draft reply to client")
        await page.fill("#restoreIn", ai)
        await page.click("#restoreBtn")
        rest = await page.input_value("#restoreOut")
        check("restore brings back values", "123-45-6789" in rest and "Jane Whitfield" in rest, rest)

        # key file round trip
        await page.fill("#vaultPass", "correct horse battery staple")
        async with page.expect_download() as d:
            await page.click("#vaultExport")
        dl = await d.value
        path = TMP + "/key.crkey"
        await dl.save_as(path)
        content = open(path).read()
        check("key file is encrypted", "123-45-6789" not in content and "Whitfield" not in content and "controlwright-redact-vault" in content)
        await page.click("#vaultClear")
        await page.click("#vaultClear")
        await page.fill("#restoreIn", ai)
        await page.click("#restoreBtn")
        st = await page.inner_text("#restoreStatus")
        check("forget erases the key", "no saved values" in st, st)
        await page.fill("#vaultPass", "correct horse battery staple")
        await page.set_input_files("#vaultFile", path)
        for _ in range(60):
            if (await page.inner_text("#vaultStatus")).startswith("Opened"): break
            await asyncio.sleep(0.25)
        await page.click("#restoreBtn")
        rest2 = await page.input_value("#restoreOut")
        check("restore works after loading the key file", "123-45-6789" in rest2, rest2)

        # CSV
        await page.click("#tab-roster")
        await page.fill("#rosterText", "Robert J. Smith | Bob\nMary Smith\nLinda Hargrove-Cole")
        await page.click("#rosterApply")
        await page.click("#tab-scrub")
        await page.click("#clearBtn")
        await page.set_input_files("#fileInput", TMP + "/positions.csv")
        await page.wait_for_selector("#tableResult:not(.hidden) .plan")
        rows = await page.locator("#tableResult tbody tr").count()
        check("csv column plan shown", rows == 5, str(rows))
        await page.click("#scrubBtn")
        await page.wait_for_selector("#tableOut .counts")
        async with page.expect_download() as d2:
            await page.click("#tableOut .btn.primary")
        dl2 = await d2.value
        p2 = TMP + "/out.csv"
        await dl2.save_as(p2)
        csvout = open(p2).read()
        async with page.expect_download() as d2r:
            await page.click("#tableOut .btn.secondary")
        dl2r = await d2r.value
        p2r = TMP + "/csv-receipt.json"
        await dl2r.save_as(p2r)
        rcsv = _json.loads(open(p2r).read())
        check("csv result offers an audit receipt that counts what was masked", rcsv.get("kind") == "csv" and rcsv["masked"]["total"] >= 1 and "Smith" not in open(p2r).read(), str(rcsv)[:200])
        check("csv masked", "Smith" not in csvout and "Hargrove" not in csvout and "1234-5678" not in csvout and "AAPL" in csvout, csvout)

        # XLSX
        await page.click("#clearBtn")
        await page.set_input_files("#fileInput", TMP + "/positions.xlsx")
        await page.wait_for_selector("#tableResult:not(.hidden) .plan")
        await page.click("#scrubBtn")
        await page.wait_for_selector("#tableOut .btn.primary")
        async with page.expect_download() as d3:
            await page.click("#tableOut .btn.primary")
        dl3 = await d3.value
        p3 = TMP + "/out.xlsx"
        await dl3.save_as(p3)
        import zipfile
        z = zipfile.ZipFile(p3)
        xml = "".join(z.read(n).decode("utf8", "ignore") for n in z.namelist())
        check("xlsx masked everywhere", not any(w in xml for w in ["Smith", "Robert", "Reyes", "1234-5678", "9988-7766"]) and "AAPL" in xml)

        # name model
        await page.click("#clearBtn")
        await page.click("#tab-settings")
        check("name model is on by default", await page.is_checked("#optModel"))
        info = await page.inner_text("#modelInfo")
        check("settings show the model and its license", "CC0" in info and "Rampart" in info, info)
        await page.click("#tab-scrub")
        lower = "please loop in marcus delgado on the beneficiary change. Their allocation to Internal Revenue Service is unchanged."
        await page.fill("#input", lower)
        await page.click("#scrubBtn")
        await page.wait_for_selector("#textResult:not(.hidden)", timeout=120000)
        for _ in range(240):
            if (await page.inner_text("#status")).startswith(("Review", "Nothing")):
                break
            await page.wait_for_timeout(500)
        outm = await page.input_value("#output")
        check("model masks a lowercase name nobody listed", "marcus" not in outm.lower() and "delgado" not in outm.lower(), outm)
        check("model leaves an institution alone", "Internal Revenue Service" in outm, outm)
        await page.click("#tab-settings")
        await page.uncheck("#optModel")
        await page.click("#settingsApply")
        await page.click("#tab-scrub")
        for _ in range(240):
            if (await page.inner_text("#status")).startswith(("Review", "Nothing")):
                break
            await page.wait_for_timeout(500)
        outoff = await page.input_value("#output")
        check("turning the model off falls back to rules only", "marcus delgado" in outoff, outoff)
        await page.click("#tab-settings")
        await page.check("#optModel")
        await page.click("#settingsApply")
        await page.click("#tab-scrub")
        await page.click("#clearBtn")
        await page.set_input_files("#fileInput", TMP + "/notes.csv")
        await page.wait_for_selector("#tableResult:not(.hidden) .plan")
        await page.click("#scrubBtn")
        await page.wait_for_selector("#tableOut .btn.primary", timeout=120000)
        async with page.expect_download() as d4:
            await page.click("#tableOut .btn.primary")
        dl4 = await d4.value
        p4 = TMP + "/notes.out.csv"
        await dl4.save_as(p4)
        notesout = open(p4).read()
        check("model scans free text cells in a spreadsheet", "oluwaseun" not in notesout.lower() and "adeyemi" not in notesout.lower(), notesout)
        check("spreadsheet keeps institutions readable", "Internal Revenue Service" in notesout, notesout)


        # DOCX
        await page.click("#clearBtn")
        await page.set_input_files("#fileInput", TMP + "/review.docx")
        await page.wait_for_selector("#tableResult:not(.hidden) #tableOut", state="attached")
        await page.click("#scrubBtn")
        await page.wait_for_selector("#tableOut .btn.primary", timeout=120000)
        check("word preview shows tokens", "[NAME_" in await page.inner_text("#tableOut .docpreview"))
        async with page.expect_download() as d5:
            await page.click("#tableOut .btn.primary")
        dl5 = await d5.value
        p5 = TMP + "/review.masked.docx"
        await dl5.save_as(p5)
        zd = zipfile.ZipFile(p5)
        alltext = "".join(zd.read(n).decode("utf8", "ignore") for n in zd.namelist() if n.endswith(".xml"))
        check("word file masked in body, header, comments and properties", not any(w in alltext for w in ["Hendricks", "Robert", "Nguyen", "412-67", "9034", "9988-7766", "Reyes", "nguyencpa"]), "")
        check("word file keeps its formatting and has no thumbnail", "<w:b/>" in zd.read("word/document.xml").decode() and not [n for n in zd.namelist() if "thumbnail" in n])

        # PDF
        await page.click("#clearBtn")
        await page.set_input_files("#fileInput", TMP + "/sample.pdf")
        for _ in range(100):
            if "Read 2 pages" in await page.inner_text("#status"): break
            await page.wait_for_timeout(200)
        check("pdf text is read into the box", "Hendricks" in await page.input_value("#input") and "Read 2 pages" in await page.inner_text("#status"), await page.inner_text("#status"))
        await page.click("#scrubBtn")
        await page.wait_for_selector("#textResult:not(.hidden)", timeout=120000)
        pdfout = await page.input_value("#output")
        check("pdf text masked", not any(w in pdfout for w in ["412-67-9034", "239-555-0148", "carol@example.com", "Hendricks"]), pdfout)
        await page.click("#clearBtn")
        await page.set_input_files("#fileInput", TMP + "/scan.pdf")
        for _ in range(100):
            if "No text was found" in await page.inner_text("#status"): break
            await page.wait_for_timeout(200)
        check("a scanned pdf is reported instead of silently empty", "No text was found" in await page.inner_text("#status"), await page.inner_text("#status"))
        csp_errs = [c for c in console if "Content Security Policy" in c]
        check("reading pdf and word files caused no policy violations", not csp_errs, str(csp_errs))

        # industry profiles and the team rules file
        await page.click("#clearBtn")
        await page.click("#tab-settings")
        await page.check("#prof-insurance")
        await page.click("#settingsApply")
        await page.click("#tab-scrub")
        await page.fill("#input", "Insured: Dana Cole. Policy number: HO3-4481920-01. Claim # CL-2024-889123. Policy limit of $500,000 applies.")
        await page.click("#scrubBtn")
        await page.wait_for_selector("#textResult:not(.hidden)", timeout=120000)
        po = await page.input_value("#output")
        check("an industry profile masks policy and claim numbers and keeps amounts", "[POLICY_1]" in po and "[CLAIM_1]" in po and "HO3-4481920-01" not in po and "$500,000" in po, po)
        await page.click("#tab-settings")
        await page.fill("#rulesPass", "short")
        await page.click("#rulesSave")
        check("a short rules passphrase is refused", "at least 12" in await page.inner_text("#rulesStatus"), await page.inner_text("#rulesStatus"))
        await page.fill("#rulesPass", "correct horse battery staple")
        async with page.expect_download() as d6:
            await page.click("#rulesSave")
        dl6 = await d6.value
        p6 = TMP + "/team.cwrules"
        await dl6.save_as(p6)
        rules_blob = open(p6).read()
        check("team rules file is encrypted", "controlwright-redact-rules" in rules_blob and "Hargrove" not in rules_blob and "insurance" not in rules_blob and "Smith" not in rules_blob)
        page2 = await ctx.new_page()
        await page2.goto(URL)
        await page2.click("#tab-settings")
        await page2.fill("#rulesPass", "wrong wrong wrong wrong")
        await page2.set_input_files("#rulesFile", p6)
        for _ in range(60):
            if "Wrong passphrase" in await page2.inner_text("#rulesStatus"): break
            await asyncio.sleep(0.25)
        check("a wrong passphrase does not open the rules file", "Wrong passphrase" in await page2.inner_text("#rulesStatus"), await page2.inner_text("#rulesStatus"))
        await page2.fill("#rulesPass", "correct horse battery staple")
        await page2.set_input_files("#rulesFile", p6)
        for _ in range(60):
            if (await page2.inner_text("#rulesStatus")).startswith("Loaded"): break
            await asyncio.sleep(0.25)
        check("the rules file loads the industry, client list and settings on a fresh page", (await page2.inner_text("#rulesStatus")).startswith("Loaded") and await page2.is_checked("#prof-insurance") and "Hargrove" in await page2.input_value("#rosterText"), await page2.inner_text("#rulesStatus"))
        await page2.click("#tab-scrub")
        await page2.fill("#input", "Linda Hargrove-Cole filed claim # CL-2024-889123 on policy number: HO3-4481920-01.")
        await page2.click("#scrubBtn")
        await page2.wait_for_selector("#textResult:not(.hidden)", timeout=120000)
        po2 = await page2.input_value("#output")
        check("loaded rules mask the listed client and the industry numbers", "Hargrove" not in po2 and "[CLAIM_1]" in po2 and "[POLICY_1]" in po2, po2)
        await page2.click("#tab-settings")
        await page2.click("#rulesClear")
        check("rules can be dropped again", "Stopped using" in await page2.inner_text("#rulesStatus"))
        await page2.close()

        # network lockdown
        ext_before_probe = [u for u in requests if not u.startswith(("file:", "data:", "blob:"))]
        res = await page.evaluate("""async () => { try { await fetch('https://example.com/'); return 'fetched'; } catch (e) { return 'blocked: ' + e.message; } }""")
        check("fetch is blocked by the policy", res.startswith("blocked"), res)
        xhr = await page.evaluate("""() => new Promise(r => { const x = new XMLHttpRequest(); x.onerror = () => r('blocked'); x.onload = () => r('loaded'); try { x.open('GET','https://example.com/'); x.send(); } catch(e) { r('blocked'); } })""")
        check("XHR is blocked by the policy", xhr == "blocked", xhr)
        check("the app itself attempted no external requests during the whole run", not ext_before_probe, str(ext_before_probe))
        errs = [c for c in console if c.startswith("pageerror")]
        check("no page errors during the run", not errs, str(errs))
        await b.close()
    failed = [r for r in results if not r[1]]
    print(f"\n{len(results)-len(failed)}/{len(results)} checks passed")
    sys.exit(1 if failed else 0)
asyncio.run(main())
