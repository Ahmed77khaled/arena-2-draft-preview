const assert = require("node:assert/strict");
const { mkdir, writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const { chromium } = require("playwright");

const [address, out] = process.argv.slice(2);
const expectedSha = "3c9987a4e3a5c38a30dd9dfcee67e84f47ed21af";
const expectedName = "Dr. Lamiaa Elmenshawy";
const expectedCopy = "Network flows summarize traffic patterns such as duration, rate and packet size.";

async function main() {
  await mkdir(out, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 810 } });
  const errors = [];
  const failures = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  page.on("requestfailed", request => failures.push(request.url() + " " + request.failure()?.errorText));
  page.on("response", response => { if (response.status() >= 400) failures.push(response.status() + " " + response.url()); });
  const shot = name => page.screenshot({ path: join(out, name + ".png") });
  const slide = id => page.waitForFunction(id => document.querySelector(".frame")?.dataset.slide === id, id);
  try {
    const url = new URL(address);
    url.searchParams.set("mode", "projector");
    const response = await page.goto(url.href, { waitUntil: "networkidle" });
    assert.equal(response.status(), 200);
    assert.equal(await page.locator('meta[name="x-ids-source-sha"]').getAttribute("content"), expectedSha);
    await page.locator("#draft-review-notice").getByText("ORIGINAL SHIELD REVIEW", { exact: true }).waitFor();
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(() => document.querySelector(".frame")?.dataset.openingState === "complete");
    assert.equal(await page.locator(".opening-supervisor-name").textContent(), expectedName);
    await page.evaluate(() => {
      window.openingShield = document.querySelector(".shield-layer > g:last-child > path");
      window.openingNetwork = document.querySelector(".network-mesh");
      window.openingBounds = window.openingShield.getBoundingClientRect().toJSON();
    });
    await shot("01-opening");
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(name => {
      const el = document.querySelector(".supervision-bridge h3");
      return el?.textContent === name && Number(getComputedStyle(el).opacity) > .98;
    }, expectedName);
    await shot("02-supervisor");
    await slide("team");
    await page.waitForFunction(() => document.querySelector(".frame")?.dataset.supervision === "idle");
    await page.keyboard.press("ArrowRight");
    await slide("intro");
    await page.waitForFunction(() => Number(getComputedStyle(document.querySelector(".intro-points li")).opacity) > .98);
    assert.equal(await page.locator(".intro-points li:first-child p").textContent(), expectedCopy);
    await shot("03-intro");

    await page.keyboard.press("End");
    await slide("conclusion");
    await page.waitForFunction(() => {
      const visible = selector => Number(getComputedStyle(document.querySelector(selector)).opacity) > .98;
      return visible(".cv-close") && visible(".cv-academic") && visible(".shield-wrap") &&
        [...document.querySelectorAll(".cv-segment")].every(el => Number(getComputedStyle(el).opacity) > .98);
    });
    assert.equal(await page.locator(".conclusion-canvas time strong").innerText(), "24");
    assert.equal(await page.locator("[data-class-segment]").count(), 27);
    const geometry = await page.evaluate(() => ({
      sameShield: window.openingShield === document.querySelector(".shield-layer > g:last-child > path"),
      sameNetwork: window.openingNetwork === document.querySelector(".network-mesh"),
      pedestal: getComputedStyle(document.querySelector(".shield-layer > g:first-child")).visibility,
      footerClearance: document.querySelector(".conclusion-canvas .deck-bar").getBoundingClientRect().top -
        document.querySelector(".cv-close").getBoundingClientRect().bottom,
    }));
    assert.ok(geometry.sameShield && geometry.sameNetwork && geometry.footerClearance >= 24);
    assert.equal(geometry.pedestal, "hidden");
    await page.keyboard.press("f");
    await page.waitForFunction(() => document.fullscreenElement?.classList.contains("screen"));
    await page.waitForFunction(() => document.fullscreenElement?.contains(document.getElementById("draft-review-notice")));
    await shot("04-conclusion-fullscreen");
    await page.keyboard.press("f");
    await page.waitForFunction(() => !document.fullscreenElement);
    await page.keyboard.press("ArrowRight");
    await slide("closing");
    await page.waitForFunction(() => {
      const query = s => document.querySelector(s);
      return Number(getComputedStyle(query(".cv-ending")).opacity) > .99 &&
        Number(getComputedStyle(query(".network-mesh")).opacity) === 1 &&
        Number(getComputedStyle(query(".shield-wrap")).opacity) === 1 &&
        query(".shield-wrap").getAnimations().every(a => a.playState === "finished") &&
        query(".cv-core").getAnimations().every(a => a.playState === "finished");
    });
    const closing = await page.evaluate(() => {
      const shield = document.querySelector(".shield-layer > g:last-child > path");
      const bounds = shield.getBoundingClientRect();
      const pedestal = getComputedStyle(document.querySelector(".shield-layer > g:first-child"));
      return {
        sameShield: shield === window.openingShield,
        sameNetwork: document.querySelector(".network-mesh") === window.openingNetwork,
        maxShieldDisplacement: Math.max(...["x", "y", "width", "height"].map(key => Math.abs(bounds[key] - window.openingBounds[key]))),
        pedestalVisibility: pedestal.visibility, pedestalOpacity: Number(pedestal.opacity),
      };
    });
    assert.ok(closing.sameShield && closing.sameNetwork && closing.maxShieldDisplacement < 1);
    assert.equal(closing.pedestalVisibility, "visible");
    assert.ok(closing.pedestalOpacity > .98);
    await shot("05-closing");
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.locator(".frame").getAttribute("data-slide"), "closing");
    assert.deepEqual(errors, []);
    assert.deepEqual(failures, []);
    const result = { source: expectedSha, chromium: browser.version(), url: url.href, supervisor: expectedName,
      intro: expectedCopy, conclusion: geometry, closing, errors, failures };
    await writeFile(join(out, "summary.json"), JSON.stringify(result, null, 2) + "\n");
    console.log(JSON.stringify(result));
  } catch (error) {
    await shot("failure").catch(() => {});
    throw error;
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
