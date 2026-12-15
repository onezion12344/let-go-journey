"""Opt-in local Chromium smoke. Uses temporary synthetic accounts and removes them."""
import os
from urllib.parse import urlparse
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

BASE = os.environ.get("LETGO_TEST_URL", "http://127.0.0.1:15099")
assert urlparse(BASE).hostname in ("localhost", "127.0.0.1"), "Test only a disposable local instance"
PW = "Synthetic browser QA passphrase"


def run(browser, width):
    ctx = browser.new_context(viewport=dict(width=width, height=870), locale="en-US",
                              reduced_motion="reduce")
    page = ctx.new_page()
    errors = []
    outside = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    ctx.on("request", lambda request: outside.append(request.url) if
           urlparse(request.url).hostname not in ("localhost", "127.0.0.1", None) else None)
    page.goto(BASE + "/widget")
    expect(page.locator("#status")).to_contain_text("Sign in")
    page.goto(BASE)
    page.locator("#show-register").click()
    page.locator("#reg-username").fill("qa." + uuid4().hex[:12])
    page.locator("#reg-password").fill(PW)
    page.locator("#reg-confirm").fill(PW)
    page.locator("#btn-register").click()
    expect(page.locator("#splash")).to_have_class("screen active")
    page.locator("#btn-start").click()
    expect(page.locator(".day-cell")).to_have_count(30)
    expect(page.locator(".day-cell").nth(1)).to_be_disabled()
    assert page.evaluate("document.documentElement.scrollWidth === window.innerWidth")
    page.locator(".day-cell").first.press("Enter")
    expect(page.locator("#reading-text")).not_to_be_empty()
    page.locator("#btn-reading-done").click()
    draft = "Synthetic only; does not describe a real person."
    page.locator("#journal-input").fill(draft)
    page.locator("#lang-btn-game").click()
    expect(page.locator("html")).to_have_attribute("lang", "zh-Hant")
    expect(page.locator("#journal-input")).to_have_value(draft)
    page.locator("#lang-btn-game").click()
    expect(page.locator("html")).to_have_attribute("lang", "en")
    page.locator('#step-question button[data-to="action"]').click()
    page.locator("#action-done").check()
    page.locator("#btn-to-mood").click()
    expect(page.locator("#save-mood")).not_to_be_checked()
    page.locator("#save-mood").check()
    page.route("**/api/progress/complete-day", lambda route: route.abort(), times=1)
    page.locator("#btn-complete-day").click()
    expect(page.locator("#app-status")).to_contain_text("Could not save")
    expect(page.locator("#step-complete")).to_be_hidden()
    expect(page.locator("#journal-input")).to_have_value(draft)
    page.locator("#btn-complete-day").click()
    expect(page.locator("#complete-message")).to_have_text("Your progress was saved.")
    page.locator("#btn-view-map").click()
    expect(page.locator("#progress-text")).to_have_text("1/30")
    expect(page.locator(".day-cell").nth(1)).to_be_enabled()
    page.locator(".day-cell").first.click()
    expect(page.locator("#review-note")).to_be_visible()
    expect(page.locator("#btn-reading-done")).to_be_hidden()
    page.locator("#btn-back").click()
    page.get_by_role("button", name="📊 Mood Chart").click()
    expect(page.locator(".mood-stat")).to_have_count(4)
    page.goto(BASE + "/widget")
    expect(page.locator("#progress")).to_have_text("1/30")
    page.goto(BASE + "/meditation/")
    page.locator("#audio-guide-check").uncheck()
    page.locator("#btn-begin").click()
    expect(page.locator("#meditation-screen")).to_have_class("screen active")
    page.goto(BASE)
    expect(page.locator("#btn-continue")).to_contain_text("Day 2")
    page.locator("#btn-delete").click()
    expect(page.locator("#delete-dialog")).to_be_visible()
    page.locator("#delete-password").fill(PW)
    page.locator("#confirm-delete").click()
    expect(page.locator("#app-status")).to_contain_text("Account and progress deleted.")
    response = ctx.request.get(BASE + "/api/progress")
    assert response.status == 401
    assert not errors and not outside, (errors, outside)
    ctx.close()
    print(f"Chromium {width}px: signup → keyboard → bilingual draft → failure/retry → map/chart → widget → quiet exercise → delete")


if __name__ == "__main__":
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM"), args=["--no-sandbox"])
        for width in (390, 1280):
            run(browser, width)
        browser.close()
