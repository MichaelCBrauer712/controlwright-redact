"""Browser test of a license enforcing build. Builds it with a throwaway key pair, then restores the normal build."""
import asyncio, os, shutil, subprocess, sys
from playwright.async_api import async_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TMP = os.path.join(ROOT, "bench", "out", "e2e-license")
CHROME = os.environ.get("CHROME_PATH", "/usr/bin/google-chrome")
os.makedirs(TMP, exist_ok=True)

def run(cmd, env=None, cwd=ROOT):
    r = subprocess.run(cmd, cwd=cwd, env={**os.environ, **(env or {})}, capture_output=True, text=True)
    if r.returncode: sys.exit(f"command failed: {' '.join(cmd)}\n{r.stdout}\n{r.stderr}")
    return r.stdout.strip()

priv = os.path.join(TMP, "priv.key")
if os.path.exists(priv): os.remove(priv)
out = run(["npx", "tsx", "scripts/license-tool.ts", "keygen", "--out", priv])
pub = out.splitlines()[-1].strip()
solo = run(["npx", "tsx", "scripts/license-tool.ts", "issue", "--private", priv, "--plan", "solo", "--holder", "E2E Advisors", "--days", "30"])
other = os.path.join(TMP, "other.key")
if os.path.exists(other): os.remove(other)
run(["npx", "tsx", "scripts/license-tool.ts", "keygen", "--out", other])
forged = run(["npx", "tsx", "scripts/license-tool.ts", "issue", "--private", other, "--plan", "container", "--holder", "Forger", "--days", "30"])

run(["npx", "tsx", "scripts/build.ts"], env={"CW_LICENSE_PUBKEY": pub, "CW_ENFORCE_LICENSE": "1"})
enforced = os.path.join(TMP, "enforced.html")
shutil.copy(os.path.join(ROOT, "dist", "controlwright-redact.html"), enforced)
run(["npx", "tsx", "scripts/build.ts"])  # put the normal build back

results = []
def check(name, cond, extra=""):
    results.append((name, bool(cond)))
    print(("PASS " if cond else "FAIL ") + name + (f"  [{extra}]" if extra and not cond else ""))

async def wait_text(page, sel, needle, tries=200):
    for _ in range(tries):
        t = await page.inner_text(sel)
        if (needle in t) if needle else t.strip():
            return t
        await page.wait_for_timeout(100)
    raise AssertionError(f"{sel} never showed {needle!r}; has {t!r}")

LONG = "Call Marcus Delgado at 239-555-0148 about the rollover. " * 120  # over 4000 characters

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=["--no-sandbox"])
        ctx = await b.new_context()
        page = await ctx.new_page()
        errors, requests = [], []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("request", lambda r: requests.append(r.url))
        await page.goto("file://" + enforced)
        await page.wait_for_selector("#scrubBtn")
        await page.click("#tab-settings")
        check("license box is shown in an enforcing build", await page.is_visible("#licenseBox"))
        await wait_text(page, "#licenseInfo", "No license")
        await page.click("#tab-scrub")

        await page.fill("#input", "SSN 412-67-9034 for Ann Lee.")
        await page.click("#scrubBtn")
        await page.wait_for_selector("#textResult:not(.hidden)")
        check("demo scrubs short text", "412-67-9034" not in await page.input_value("#output"))

        await page.fill("#input", LONG)
        await page.click("#scrubBtn")
        await wait_text(page, "#status", "license")
        check("demo refuses long text with a clear message", "4,000 characters" in await page.inner_text("#status"), await page.inner_text("#status"))

        # Word files and long PDFs need a license
        import os, tempfile
        d = tempfile.mkdtemp()
        import docx as _d
        doc = _d.Document(); doc.add_paragraph("SSN 412-67-9034"); doc.save(d + "/a.docx")
        from reportlab.pdfgen import canvas as _c
        cv = _c.Canvas(d + "/long.pdf")
        for n in range(5):
            cv.drawString(72, 700, f"Page {n + 1} text"); cv.showPage()
        cv.save()
        await page.set_input_files("#fileInput", d + "/a.docx")
        await wait_text(page, "#status", "license")
        check("demo refuses a Word file with a clear message", "Word files need a license" in await page.inner_text("#status"), await page.inner_text("#status"))
        await page.set_input_files("#fileInput", d + "/long.pdf")
        await wait_text(page, "#status", "pages")
        check("demo refuses a PDF over three pages", "3 pages" in await page.inner_text("#status"), await page.inner_text("#status"))

        await page.click("#tab-settings")
        await page.fill("#licenseKey", forged)
        await page.click("#licenseApply")
        await wait_text(page, "#licenseStatus", "")
        check("a key signed by someone else is refused", "not valid" in await page.inner_text("#licenseStatus"), await page.inner_text("#licenseStatus"))

        await page.fill("#licenseKey", solo)
        await page.click("#licenseApply")
        await wait_text(page, "#licenseStatus", "Applied.")
        check("a good key is accepted and named", "E2E Advisors" in await page.inner_text("#licenseInfo"))

        await page.click("#tab-scrub")
        await page.fill("#input", LONG)
        await page.click("#scrubBtn")
        await page.wait_for_selector("#textResult:not(.hidden)", timeout=120000)
        check("licensed plan scrubs long text", "239-555-0148" not in await page.input_value("#output"))
        await page.set_input_files("#fileInput", d + "/a.docx")
        await page.wait_for_selector("#tableResult:not(.hidden) #tableOut", state="attached")
        await page.click("#scrubBtn")
        await page.wait_for_selector("#tableOut .btn.primary", timeout=120000)
        check("a licensed plan masks a Word file", "[SSN_" in await page.inner_text("#tableOut .docpreview"))

        await page.reload()
        await page.wait_for_selector("#scrubBtn")
        await page.click("#tab-settings")
        await wait_text(page, "#licenseInfo", "E2E Advisors")
        check("the key is remembered after a reload", True)

        check("no external requests", not [u for u in requests if not u.startswith(("file:", "data:", "blob:"))], str(requests))
        check("no page errors", not errors, str(errors))
        await b.close()

asyncio.run(main())
bad = [r for r in results if not r[1]]
print(f"\n{len(results) - len(bad)}/{len(results)} checks passed")
sys.exit(1 if bad else 0)
