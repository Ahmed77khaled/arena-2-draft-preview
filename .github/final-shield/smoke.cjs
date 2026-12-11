const assert = require("node:assert/strict");
const { mkdir, writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const { chromium } = require("playwright");

const [address, out] = process.argv.slice(2);
const expectedSha = "d0afa2810445f45cc42fe69fa5fb633cdfe89e33";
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
  const conclusionReady = async () => {
    await slide("conclusion");
    await page.waitForFunction(() => {
      const select = selector => document.querySelector(selector);
      const visible = selector => Number(getComputedStyle(select(selector)).opacity) > .98;
      return visible(".cv-close") && visible(".cv-academic") && visible(".shield-wrap") &&
        Math.abs(parseFloat(getComputedStyle(select(".cv-boundary")).strokeDashoffset)) < .01 &&
        select(".shield-wrap").getAnimations().every(animation => animation.playState === "finished") &&
        [...document.querySelectorAll(".cv-segment")].every(el => Number(getComputedStyle(el).opacity) > .98);
    });
  };
  async function chapter(id, boundary, label, takeaway, flat) {
    await slide(id);
    await page.waitForFunction(takeaway => {
      const shield = document.querySelector(".shield-wrap");
      return Number(getComputedStyle(shield).opacity) > .98 &&
        shield.getAnimations().every(animation => animation.playState === "finished") &&
        Number(getComputedStyle(document.querySelector(takeaway)).opacity) > .98;
    }, takeaway);
    const geometry = await page.evaluate(({ boundary, label, flat }) => {
      const query = selector => document.querySelector(selector);
      const rim = query(".shield-layer > g:last-child > path");
      const a = rim.getBoundingClientRect();
      const b = query(boundary).getBoundingClientRect();
      return {
        original: rim === window.openingShield,
        sameNetwork: query(".network-mesh") === window.openingNetwork,
        rimClearance: Math.min(a.left - b.left, b.right - a.right, a.top - b.top, b.bottom - a.bottom),
        wordmarkClearance: query(label).getBoundingClientRect().top - a.bottom,
        hiddenPedestal: getComputedStyle(query(".shield-layer > g:first-child")).visibility === "hidden",
        flatHidden: getComputedStyle(query(flat)).display === "none" || getComputedStyle(query(flat)).visibility === "hidden",
      };
    }, { boundary, label, flat });
    assert.ok(geometry.original && geometry.sameNetwork && geometry.hiddenPedestal && geometry.flatHidden);
    assert.ok(geometry.rimClearance > 0 && geometry.wordmarkClearance > 0, JSON.stringify(geometry));
    return geometry;
  }
  try {
    const url = new URL(address);
    url.searchParams.set("mode", "projector");
    const response = await page.goto(url.href, { waitUntil: "networkidle" });
    assert.equal(response.status(), 200);
    assert.equal(await page.locator('meta[name="x-ids-source-sha"]').getAttribute("content"), expectedSha);
    await page.locator("#draft-review-notice").getByText("FINAL SHIELD REVIEW", { exact: true }).waitFor();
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
    await conclusionReady();
    await page.keyboard.press("ArrowLeft");
    const s23 = await chapter("future-work", ".fw-boundary ellipse", ".fw-origin-content", ".fw-takeaway", ".fw-origin-shield");
    await shot("04-future-work");
    await page.keyboard.press("ArrowLeft");
    const s22 = await chapter("limitations", ".lim-boundary rect", ".lim-shield-wordmark", ".lim-takeaway", ".lim-shield > svg");
    await shot("05-limitations");
    await page.keyboard.press("ArrowRight");
    await chapter("future-work", ".fw-boundary ellipse", ".fw-origin-content", ".fw-takeaway", ".fw-origin-shield");
    await page.keyboard.press("ArrowRight");
    await conclusionReady();
    assert.equal(await page.locator(".conclusion-canvas time strong").innerText(), "24");
    assert.equal(await page.locator("[data-class-segment]").count(), 27);
    const geometry = await page.evaluate(() => ({
      sameShield: window.openingShield === document.querySelector(".shield-layer > g:last-child > path"),
      sameNetwork: window.openingNetwork === document.querySelector(".network-mesh"),
      pedestal: getComputedStyle(document.querySelector(".shield-layer > g:first-child")).visibility,
      ringWidth: document.querySelector(".cv-class-ring").getBoundingClientRect().width,
      segmentLengthSpread: (() => {
        const lengths = Array.from(document.querySelectorAll(".cv-segment"), path => path.getTotalLength());
        return Math.max(...lengths) - Math.min(...lengths);
      })(),
      footerClearance: document.querySelector(".conclusion-canvas .deck-bar").getBoundingClientRect().top -
        document.querySelector(".cv-close").getBoundingClientRect().bottom,
    }));
    assert.ok(geometry.sameShield && geometry.sameNetwork && geometry.footerClearance >= 24);
    assert.equal(geometry.pedestal, "hidden");
    assert.ok(geometry.ringWidth > 270 && geometry.segmentLengthSpread < .1, JSON.stringify(geometry));
    await page.keyboard.press("f");
    await page.waitForFunction(() => document.fullscreenElement?.classList.contains("screen"));
    await page.waitForFunction(() => document.fullscreenElement?.contains(document.getElementById("draft-review-notice")));
    await shot("06-conclusion-fullscreen");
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
    await shot("07-closing");
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.locator(".frame").getAttribute("data-slide"), "closing");
    await page.keyboard.press("ArrowLeft");
    await conclusionReady();
    const returned = await page.evaluate(() =>
      window.openingShield === document.querySelector(".shield-layer > g:last-child > path") &&
      window.openingNetwork === document.querySelector(".network-mesh") &&
      getComputedStyle(document.querySelector(".shield-layer > g:first-child")).visibility === "hidden");
    assert.ok(returned);
    await shot("08-conclusion-return");
    assert.deepEqual(errors, []);
    assert.deepEqual(failures, []);
    const result = { source: expectedSha, chromium: browser.version(), url: url.href, supervisor: expectedName,
      intro: expectedCopy, s22, s23, conclusion: geometry, closing, returned, errors, failures };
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
