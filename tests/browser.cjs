"use strict";

// Optional browser test. Serve the built site at the origin root and pass its URL.
const assert = require("node:assert/strict");
const {chromium} = require("playwright");
const base = new URL(process.argv[2] || "http://127.0.0.1:8000/");

async function check(browser, viewport) {
  const mobile = viewport.width < 600;
  const page = await browser.newPage({viewport, hasTouch:mobile});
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
  const methods = page.locator("#content").getByRole("link", {name:"Methods and model diagrams"});
  assert(await methods.isVisible());
  if (mobile) await methods.tap();
  else await methods.press("Enter");
  await checkLayout("/methods/");
  await page.locator("#architecture-graph svg").waitFor();
  assert.equal(await page.locator("#model").inputValue(), "mat_qcx");
  await page.goBack();
  await checkLayout("/");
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

  await page.keyboard.press("/");
  await search.fill("tmasac__slstm");
  await page.locator('#matches a[href="/methods/?variant=tmasac__slstm"]').click();
  await checkLayout("/methods/");
  await page.locator("#actor svg").waitFor();
  assert.equal(await page.locator("#model").inputValue(), "tmasac__slstm");
  assert.equal(await page.locator("#toc a[aria-current]").count(), 0);
  assert.match(await page.locator("#memory").innerText(), /detached actor state/);
  const diagram = page.locator("#architecture-graph svg");
  assert.match(await diagram.textContent(), /Steps 2 and 3/);
  assert.match(await diagram.textContent(), /Project detached/);
  assert.equal(await page.locator('#toc a[href="#architecture"]').count(), 1);
  await page.locator("#expand").click();
  const viewer = page.locator("#architecture-view[open]");
  assert.equal(await viewer.locator("svg title").textContent(), await diagram.locator("title").textContent());
  await page.keyboard.press("/");
  assert.equal(await page.locator("#search[open]").count(), 0);
  const download = page.waitForEvent("download");
  await viewer.locator(".save-diagram").click();
  const file = await download;
  assert.equal(file.suggestedFilename(), "tmasac__slstm-architecture.svg");
  assert.equal(await file.failure(), null);
  await page.keyboard.press("Escape");
  await viewer.waitFor({state:"hidden"});
  await page.locator("#family").selectOption("MAT");
  assert.equal(await page.locator("#model").inputValue(), "mat_ind");
  assert.match(await page.locator("#desc").innerText(), /in parallel/);
  assert.match(await diagram.textContent(), /Three steps/);
  assert.match(await page.locator("#architecture-caption").innerText(), /critic features/);
  await page.locator("#model").selectOption("mat_qcx__shared");
  assert.match(await diagram.textContent(), /Shared encoder/);
  assert.match(await diagram.textContent(), /QCX decoder/);
  assert.match(await page.locator("#architecture-caption").innerText(), /public encoder/);
  await page.locator("#model").selectOption("mat_qcx__no_nop");
  assert.doesNotMatch(await diagram.textContent(), /Transition model|Prediction heads/);
  await page.locator("#expand").click();
  assert.doesNotMatch(await viewer.locator("svg").textContent(), /Transition model|Prediction heads/);
  await page.locator("#close-architecture").click();
  await page.locator("#model").selectOption("mat_qcx");
  await page.reload();
  await page.locator("#actor svg").waitFor();
  assert.equal(await page.locator("#model").inputValue(), "mat_qcx");
  await page.locator(".pick button").first().click();
  assert.match(await page.locator("#desc").innerText(), /no earlier action/);
  await page.locator(".pick button").nth(2).click();
  assert.match(await page.locator("#desc").innerText(), /a₁ and a₂/);
  await page.locator("#size").selectOption("2.5M NOP0.75M");
  assert.equal(await page.locator("#full").getAttribute("href"),
    "https://swarmbots.dev/policy-diagrams/#2.5M%20NOP0.75M/mat_qcx");
  await page.locator(".related").first().click();
  assert.equal(await page.locator("#model").inputValue(), "mat_dec");
  assert.match(await page.locator("#desc").innerText(), /other robots’ local observations are excluded/);
  assert.deepEqual(errors, []);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_BROWSER_CHANNEL});
  try {
    await check(browser, {width:1440, height:900});
    await check(browser, {width:375, height:812});
    console.log("Navigation, layout, code copying, search and architecture diagrams passed.");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
