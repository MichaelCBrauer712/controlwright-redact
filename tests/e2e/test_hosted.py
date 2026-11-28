"""Smoke test of the hosted site build with dummy public settings. Nothing here contacts Supabase or Stripe."""
import asyncio, os, re, subprocess, sys
from playwright.async_api import async_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
HOSTED = os.path.join(ROOT, "hosted")
CHROME = os.environ.get("CHROME_PATH", "/usr/bin/google-chrome")
env = {**os.environ, "SUPABASE_URL": "https://example-project.supabase.co", "SUPABASE_ANON_KEY": "anon-test", "SITE_URL": "https://redact.example.test"}
r = subprocess.run(["npx", "tsx", "build.ts"], cwd=HOSTED, env=env, capture_output=True, text=True)
if r.returncode: sys.exit(r.stdout + r.stderr)

results = []
def check(name, cond, extra=""):
    results.append(bool(cond))
    print(("PASS " if cond else "FAIL ") + name + (f"  [{extra}]" if extra and not cond else ""))

def csp_of(path):
    html = open(os.path.join(HOSTED, "public", path), encoding="utf-8").read()
    return re.search(r'Content-Security-Policy" content="([^"]*)"', html).group(1)

check("the app page still blocks every network connection", "connect-src 'none'" in csp_of("app.html"), csp_of("app.html"))
acct = csp_of("account.html")
check("the account page allows only itself and the account database", "connect-src 'self' https://example-project.supabase.co;" in acct, acct)
check("the account page has no unsafe-inline or unsafe-eval", "unsafe" not in acct, acct)

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=CHROME, args=["--no-sandbox"])
        page = await (await b.new_context()).new_page()
        console, requests = [], []
        page.on("console", lambda m: console.append(f"{m.type}: {m.text}"))
        page.on("pageerror", lambda e: console.append(f"pageerror: {e}"))
        page.on("request", lambda r: requests.append(r.url))
        await page.goto("file://" + os.path.join(HOSTED, "public", "account.html"))
        await page.wait_for_selector("#signedOut:not(.hidden)", timeout=15000)
        check("signed out visitors see the sign in form", await page.is_visible("#sendLink"))
        check("the sign in form is hidden from signed in content", not await page.is_visible("#signedIn"))
        await page.fill("#email", "not-an-email")
        await page.click("#sendLink")
        check("a bad email is refused before anything is sent", "valid email" in await page.inner_text("#signInStatus"))
        check("no CSP violations or page errors", not [c for c in console if "Content Security Policy" in c or c.startswith("pageerror")], str(console))
        check("only the page itself was requested before sign in", not [u for u in requests if not u.startswith(("file:", "data:"))], str(requests))
        await b.close()

asyncio.run(main())
print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)
