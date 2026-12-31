"use strict";

// Optional browser test. Serve the built site at the origin root and pass its URL.
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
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
  const papers = page.locator("#papers");
  const notes = papers.locator(".method-notes:visible");
  assert(await papers.getByRole("link", {name:"Wen et al. (2022)"}).isVisible());
  assert.equal(await notes.getAttribute("href"), "/references/#mat");
  await page.locator("#family").selectOption("MAPPO");
  const mappoPaper = papers.getByRole("link", {name:"Yu et al. (2022)"});
  const paperUrl = await mappoPaper.getAttribute("href");
  assert.match(paperUrl, /^https:\/\/proceedings.neurips.cc\//);
  assert.equal(await papers.getByRole("link", {name:"Wen et al. (2022)"}).count(), 0);
  await notes.click();
  await checkLayout("/references/");
  assert.equal(new URL(page.url()).hash, "#mappo");
  assert.equal(await page.locator("#mappo + p a").getAttribute("href"), paperUrl);
  await page.goBack();
  await checkLayout("/methods/");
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
  async function checkMemory(cell, recurrentCritic) {
    const detail = "+ per-agent " + cell;
    for (const [svg, expected] of [
      [diagram, recurrentCritic ? [detail, detail] : [detail]],
      [page.locator("#actor svg"), [detail]],
      [page.locator("#value svg"), recurrentCritic ? [detail] : []],
    ]) {
      const labels = await svg.locator("text").allTextContents();
      assert.deepEqual(labels.filter(t => t.includes("LSTM")), expected);
    }
    if (!recurrentCritic) {
      assert.match(await diagram.textContent(), /Actor state\s*projection/);
      assert.match(await page.locator("#value svg").textContent(), /projected actor state/);
    }
  }
  assert.match(await diagram.textContent(), /Steps 2 and 3/);
  await checkMemory("sLSTM", false);
  assert(await papers.getByRole("link", {name:"Beck et al. (2024)"}).isVisible());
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
  assert.ok(readFileSync(await file.path(), "utf8").includes("+ per-agent sLSTM"));
  await page.keyboard.press("Escape");
  await viewer.waitFor({state:"hidden"});
  await page.locator("#model").selectOption("tmasac__lstm");
  await checkMemory("LSTM", false);
  assert(await papers.getByRole("link", {name:/Hochreiter/}).isVisible());
  assert.equal(await papers.getByRole("link", {name:"Beck et al. (2024)"}).count(), 0);
  await page.locator("#model").selectOption("tmasac__shared");
  assert.equal(await papers.getByRole("link", {name:/Hochreiter/}).count(), 0);
  assert.match(await diagram.textContent(), /Shared encoder/);
  assert.match(await diagram.textContent(), /Two Q heads/);
  assert.match(await diagram.textContent(), /Actor update only/);
  assert.match(await diagram.textContent(), /t, t \+ 1, t \+ 2/);
  assert.doesNotMatch(await diagram.textContent(), /Step 1|Steps 2 and 3/);
  assert.match(await page.locator("#nop").innerText(), /one recorded joint action per step/);
  await page.locator("#family").selectOption("MAT");
  assert.equal(await page.locator("#model").inputValue(), "mat_ind");
  assert.match(await page.locator("#desc").innerText(), /in parallel/);
  assert.match(await diagram.textContent(), /Three steps/);
  assert.match(await page.locator("#architecture-caption").innerText(), /critic features/);
  for (const key of ["mat_ind__lstm", "mat_qcx__lstm"]) {
    await page.locator("#model").selectOption(key);
    await checkMemory("LSTM", true);
  }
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
  const example = page.locator("#robot-policy math:visible");
  await page.locator(".pick button").first().click();
  assert.match(await page.locator("#desc").innerText(), /no earlier action/);
  assert.match(await example.textContent(), /a1.*∣𝐨\)$/);
  await page.locator(".pick button").nth(2).click();
  assert.match(await page.locator("#desc").innerText(), /a₁ and a₂/);
  assert.match(await example.textContent(), /a3.*∣𝐨,a1,a2\)$/);
  if (await page.locator("#size").isVisible()) {
    const count = await page.locator("#architecture-count").innerText();
    await page.locator("#size").selectOption("2.5M");
    assert.notEqual(await page.locator("#architecture-count").innerText(), count);
    await page.locator("#layers").click();
    await checkLayout("/methods/");
    assert.equal(await notes.getAttribute("href"), "/references/#mat");
    const layers = page.locator("#layer-image");
    await layers.waitFor();
    await layers.evaluate(img => img.decode());
    assert.equal(await layers.getAttribute("src"), new URL("/policy-diagrams/2.5M/mat_qcx.svg", base).href);
    assert(await diagram.isHidden());
    assert.match(await page.locator("#total").innerText(), /parameters on WallEasy/);
    await page.locator("#model").selectOption("mat_qcx__shared");
    assert.notEqual(await page.locator("#breakdown .shared_encoder strong").innerText(), "0");
    await page.locator("#size").selectOption("10M-4L");
    await page.reload();
    await layers.waitFor();
    assert.equal(await page.locator("#model").inputValue(), "mat_qcx__shared");
    assert.equal(await page.locator("#size").inputValue(), "10M-4L");
    await page.locator("#expand-layers").click();
    await page.locator("#layer-large").evaluate(img => img.decode());
    await page.locator("#zoom-fit").click();
    const panel = page.locator("#layer-scroll");
    assert(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await page.locator("#zoom-in").click();
    assert(await panel.evaluate(el => el.scrollWidth > el.clientWidth));
    await page.keyboard.press("Escape");
    await page.locator("#layer-dialog").waitFor({state:"hidden"});
    for (const [id, ext] of [["svg","svg"], ["mermaid","mmd"], ["dot","dot"]]) {
      const link = page.locator("#layer-" + id);
      assert.equal(await link.getAttribute("href"), "/policy-diagrams/10M-4L/mat_qcx__shared." + ext);
      const [exported] = await Promise.all([page.waitForEvent("download"), link.click()]);
      assert.equal(await exported.failure(), null);
      assert.equal(exported.suggestedFilename(), "mat_qcx__shared." + ext);
    }
    await page.locator("#architecture").click();
    await diagram.waitFor();
    assert.equal(await page.locator("#model").inputValue(), "mat_qcx__shared");
    assert.equal(await page.locator("#size").inputValue(), "10M-4L");
    await page.goBack();
    await layers.waitFor();
    await page.goto(new URL("/policy-diagrams/#5M-3L%20NOP1M/mat_qcx__no_nop", base).href);
    await layers.waitFor();
    assert.equal(await page.locator("#breakdown .next_obs_prediction strong").innerText(), "0");
    assert.equal(await page.locator("#size").inputValue(), "5M-3L");
    assert.equal(await page.locator("#model").inputValue(), "mat_qcx__no_nop");
    assert.equal(new URL(page.url()).hash, "#layers");
    await page.locator("#architecture").click();
    await page.locator("#model").selectOption("mat_qcx");
  }
  await page.locator(".related").first().click();
  assert.equal(await page.locator("#model").inputValue(), "mat_dec");
  assert.match(await page.locator("#desc").innerText(), /other robots’ local observations are excluded/);
  await page.keyboard.press("/");
  await search.fill("MAT QCX policy factorization");
  await page.locator('#matches a[href="/methods/?variant=mat_qcx#factorization"]').click();
  await page.waitForURL(url => url.hash === "#factorization");
  assert.equal(await page.locator("#model").inputValue(), "mat_qcx");
  await page.locator("#model").selectOption("mat_ind");
  assert.equal(new URL(page.url()).hash, "#factorization");
  assert.match(await example.textContent(), /a3.*∣𝐨\)$/);
  await page.keyboard.press("/");
  await search.fill("TMASAC training losses");
  await page.locator('#matches a[href="/methods/?variant=tmasac#losses"]').click();
  await page.waitForURL(url => url.hash === "#losses");
  assert.equal(await page.locator("#model").inputValue(), "tmasac");
  const losses = page.locator(".loss-guide");
  assert(await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].some(face => face.family.includes("Latin Modern Math") && face.status === "loaded");
  }), "The self-hosted math font failed to load");
  await losses.getByText("Prediction errors by target group").click();
  assert(await losses.locator("math mtable").isVisible());
  await page.locator("#family").selectOption("PPO");
  await losses.getByText("Advantage estimates and early stopping").click();
  const models = JSON.parse(await page.locator("#model-data").textContent());
  for (const model of models) {
    if (await page.locator("#family").inputValue() !== model.family)
      await page.locator("#family").selectOption(model.family);
    if (await page.locator("#model").inputValue() !== model.key)
      await page.locator("#model").selectOption(model.key);
    assert.equal(new URL(page.url()).hash, "#losses");
    const policy = page.locator(".policy-guide .equations math:visible");
    const joint = await policy.textContent();
    const method = model.key.split("__")[0];
    const local = ["mappo", "mat_dec", "maddpg", "matd3", "masac", "tmatd3_dec", "tmasac_dec"].includes(method);
    const causal = ["mat_orig", "mat_qcx"].includes(method);
    const deterministic = ["maddpg", "matd3", "tmatd3", "tmatd3_dec"].includes(method);
    assert.equal(joint.includes("oi,g"), local, model.key);
    assert.equal(joint.includes("𝐨"), !deterministic || !local, model.key);
    assert.ok(joint.includes("𝐚"), model.key);
    assert.equal(joint.includes("𝐚<i"), causal, model.key);
    assert.equal(joint.includes("∏"), !deterministic, model.key);
    assert.equal(joint.includes("μ"), deterministic, model.key);
    assert.equal(await page.locator("#policy-memory").isVisible(), Boolean(model.memory), model.key);
    const robot = await example.textContent();
    assert.equal(robot.includes("𝐨"), !local, model.key);
    assert.equal(robot.includes("o3,g"), local, model.key);
    assert.equal(robot.includes("a1,a2"), causal, model.key);
    assert.equal(robot.includes("μ"), deterministic, model.key);
    assert.equal(await page.innerText("#loss-preset"), model.family + " · " + model.label);
    const equations = (await losses.locator(".equations math:visible").allTextContents()).join(" ");
    assert(!equations.includes("′"), model.key);
    if (model.objective === "ppo") {
      assert(equations.includes(model.family === "PPO" ? "St(ρJ,t)" : "St(ρi,t)"), model.key);
      assert(equations.includes("Vt+1old"), model.key);
      assert(equations.includes("ctGt+1"), model.key);
    } else {
      assert(equations.includes("yt=rt+γbtzt+1"), model.key);
      assert(equations.includes("Qj(𝐱t,𝐚t)−yt"), model.key);
      if (model.objective === "sac") {
        assert(equations.includes(local ? "a~i,t∣oi,t,gt" : "a~i,t∣𝐨t"), model.key);
        assert(equations.includes("𝐱t+1,𝐚~t+1"), model.key);
        assert(equations.includes("α⟨logπ⟩t+1"), model.key);
        assert(equations.includes("Qj(𝐱t,𝐚~t)"), model.key);
      } else {
        assert(equations.includes("𝐱t+1,𝐚t+1targ"), model.key);
        assert(equations.includes("Q1(𝐱t,μ(𝐨t))"), model.key);
      }
    }
    assert.equal(await page.locator("#nop").isVisible(), !model.noNop, model.key);
    if (!model.noNop) {
      const prediction = await page.locator("#nop math:visible").allTextContents();
      assert(prediction.includes("t+3"), model.key);
      assert.equal(prediction.includes("𝐚t+2"), model.objective !== "ppo" && !model.shared, model.key);
    }
    assert(equations.includes("Lπ"), model.key);
    assert.equal(equations.includes("LNOP"), !model.noNop, model.key);
    assert.equal(equations.includes("Lα"), model.objective === "sac", model.key);
    assert.equal(equations.includes("LV"), model.objective === "ppo", model.key);
    assert.equal(equations.includes("LQ"), model.objective !== "ppo", model.key);
    const fits = await page.locator(".equations:visible, #robot-policy").evaluateAll(
      blocks => blocks.every(el => el.scrollWidth <= el.clientWidth + 1)
    );
    assert(fits, model.key + " equation overflow at " + viewport.width);
  }
  assert.deepEqual(errors, []);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_BROWSER_CHANNEL});
  try {
    await check(browser, {width:1440, height:900});
    await check(browser, {width:375, height:812});
    console.log("Navigation, layout, code copying, search, architecture diagrams, policy factorizations and training losses passed.");
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
