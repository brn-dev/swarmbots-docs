"use strict";

// Optional browser test. Serve the built site at the origin root and pass its URL.
const assert = require("node:assert/strict");
const {chromium} = require("playwright");
const base = new URL(process.argv[2] || "http://127.0.0.1:8000/");

async function check(browser, viewport) {
  const page = await browser.newPage({viewport});
  const mobile = viewport.width < 600;
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("response", response => {
    if (new URL(response.url()).origin === base.origin && response.status() >= 400)
      errors.push(response.status() + " " + response.url());
  });
  page.setDefaultTimeout(6000);
  // Capture the exact clipboard payload without overwriting the user's clipboard.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {async writeText(text) { window.copiedCode = text; }}
    });
  });

  async function checkLayout(path) {
    await page.waitForURL(url => url.origin === base.origin && url.pathname === path);
    await page.locator("#content h1").waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      path + " overflows at " + viewport.width + "px");
  }

  await page.goto(new URL("/", base).href);
  await checkLayout("/");
  for (const href of ["https://swarmbots.dev/", "https://results.swarmbots.dev/"])
    assert(await page.locator(`a[href="${href}"]`).count(), "Missing link to " + href);
  for (const path of ["/api/", "/examples/", "/installation/"]) {
    if (mobile) await page.locator("#menu").click();
    await page.locator(`#sidebar a[href="${path}"]`).first().click();
    await checkLayout(path);
    if (path === "/api/" && !mobile) {
      await page.locator('#toc a[href="#create-and-step-an-environment"]').click();
      await page.waitForURL(url => url.hash === "#create-and-step-an-environment");
    }
  }

  const sample = await page.locator("#content pre code").first().textContent();
  assert(sample.includes("uv sync --locked"));
  await page.locator("#content .copy").first().click();
  await page.waitForFunction(() => typeof window.copiedCode === "string");
  assert.equal((await page.evaluate(() => window.copiedCode)).trim(), sample.trim());

  await page.keyboard.press("/");
  const search = page.locator('dialog#search[open] input[type="search"]');
  await search.fill("make_env");
  const firstResult = page.locator("#matches a").first();
  await firstResult.waitFor();
  assert.equal(await firstResult.getAttribute("href"), "/api/#create-and-step-an-environment");
  assert(!(await firstResult.textContent()).includes("Pythonimport"));
  await firstResult.click();
  await checkLayout("/api/");
  assert.deepEqual(errors, []);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_BROWSER_CHANNEL});
  try {
    await check(browser, {width:1440, height:900});
    await check(browser, {width:375, height:812});
    console.log("Documentation navigation, layout, code copying and search passed.");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
