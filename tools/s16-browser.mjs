import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";

const [url = "http://127.0.0.1:8800/", output = "evidence"] = process.argv.slice(2);
const sourceSha = process.env.S16_SOURCE_SHA ?? null;
const requireDraft = process.env.S16_REQUIRE_DRAFT === "1";
const profileName = (profile) => profile.join("-");
const allProfiles = [
  [1440, 810, "projector", "no-preference"],
  [1280, 720, "cinematic", "no-preference"],
  [1440, 810, "projector", "reduce"],
  [1280, 720, "cinematic", "reduce"],
];
const profiles = process.env.S16_PROFILE
  ? allProfiles.filter((profile) => profileName(profile) === process.env.S16_PROFILE)
  : allProfiles;
assert.ok(profiles.length, "selected Chromium profile exists");
const active = '.slide[data-active="true"]';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.S16_CHROMIUM || undefined });

async function check([width, height, mode, reducedMotion]) {
  const name = profileName([width, height, mode, reducedMotion]);
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion });
  const page = await context.newPage();
  const errors = [];
  const failures = [];
  const report = { name, width, height, mode, reducedMotion, errors, failures };
  const frame = page.locator(".frame");
  const checkStage = (fn) => {
    try { fn(); } catch (error) { failures.push(error.message); }
  };
  const shot = (phase) => page.screenshot({ path: join(output, name + "-" + phase + ".png") });
  const waitSlide = (slide) => page.locator('.frame[data-slide="' + slide + '"]').waitFor();
  const settle = (selector) => page.waitForFunction((stage) => {
    const current = document.querySelector('.slide[data-active="true"]');
    const items = [...(current?.querySelectorAll(stage) ?? [])];
    return items.length && items.every((item) => +getComputedStyle(item).opacity >= .99)
      && document.querySelector(".frame").dataset.motion !== "transition";
  }, selector, { timeout: 15000 });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  page.on("response", (response) => { if (response.status() >= 400) errors.push(response.status() + " " + response.url()); });
  page.on("requestfailed", (request) => errors.push(request.url() + " " + request.failure()?.errorText));

  try {
    const address = new URL(url);
    address.searchParams.set("mode", mode);
    await page.goto(address.toString());
    await page.locator('.frame[data-opening-state="waiting"]').waitFor();
    if (requireDraft) {
      const notice = page.locator("#draft-review-notice");
      assert.ok(await notice.isVisible());
      assert.match(await notice.textContent(), /S01–S14 figures are historical\./);
      assert.equal(await page.locator('meta[name="x-ids-source-sha"]').getAttribute("content"), sourceSha);
      report.draftNotice = (await notice.textContent()).replace(/\s+/g, " ").trim();
      await shot("draft-opening");
    }
    const mesh = await page.locator(".network-mesh").elementHandle();
    await page.keyboard.press("ArrowRight");
    await page.locator('.frame[data-opening-state="complete"]').waitFor({ timeout: 35000 });
    await page.keyboard.press("ArrowRight");
    await waitSlide("team");
    await page.locator(".supervision-bridge").waitFor({ state: "detached", timeout: 25000 });
    await page.keyboard.press("End");
    await waitSlide("confusion");
    if (reducedMotion === "no-preference") {
      await page.waitForFunction(() => {
        const card = document.querySelector('.slide[data-active="true"] .cm-card');
        const takeaway = document.querySelector('.slide[data-active="true"] .cm-take');
        return card && takeaway && +getComputedStyle(card).opacity > .6 && +getComputedStyle(takeaway).opacity < .1;
      });
      await shot("reveal");
    }
    await settle(".cm-stage");
    const data = await page.evaluate(() => {
      const slide = document.querySelector('.slide[data-active="true"]');
      const find = (selector) => slide.querySelector(selector);
      const box = (element) => {
        const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
        return { left, right, top, bottom, width, height };
      };
      const analysis = find(".cm-analysis");
      const cards = [...slide.querySelectorAll(".cm-card,.cm-take")].map(box);
      const matrix = box(find(".cm-matrix"));
      const analysisBox = box(analysis);
      const footer = box(find(".deck-bar"));
      const content = box(find(".cm-body"));
      const legend = box(find(".cm-legend"));
      return {
        status: find(".cm-badge").textContent,
        pending: find(".cm-empty strong").textContent,
        grid: slide.querySelectorAll(".cm-grid rect").length,
        pendingCards: [...slide.querySelectorAll(".cm-pending")].map((el) => el.textContent.trim()),
        correctAxisLabels: /PREDICTED CLASS/.test(find(".cm-axis-x").textContent) && /ACTUAL CLASS/.test(find(".cm-axis-y").textContent),
        number: find("time").textContent.trim(),
        layout: {
          analysisTag: analysis.tagName, analysisPosition: getComputedStyle(analysis).position,
          analysisOffset: getComputedStyle(analysis).left, gridColumns: getComputedStyle(find(".cm-body")).gridTemplateColumns,
        },
        matrix, analysis: analysisBox, cards, legend, content, footer, frame: box(document.querySelector(".frame")),
        plot: box(find(".cm-empty")),
        footerClearance: footer.top - content.bottom,
        legendClearance: footer.top - legend.bottom,
        cardClearance: footer.top - Math.max(...cards.map((card) => card.bottom)),
        columnGap: analysisBox.left - matrix.right,
        overflow: [...slide.querySelectorAll(".cm-top,.cm-card,.cm-legend,.cm-empty,.cm-take")]
          .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1).map((el) => el.textContent),
        scroll: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight],
      };
    });
    report.s16 = data;
    await shot("final");

    checkStage(() => {
      assert.equal(data.pending, "Matrix pending");
      assert.equal(data.grid, 0);
      assert.equal(data.pendingCards.length, 2);
      assert.ok(data.pendingCards.every((value) => value.startsWith("Pending")));
      assert.match(data.status, /DRAFT.*DATA PENDING/);
      assert.equal(data.correctAxisLabels, true);
      assert.match(data.number, /16\s*\/\s*24/);
    });
    checkStage(() => assert.deepEqual(data.overflow, [], "S16 text and cards fit"));
    checkStage(() => assert.ok(data.scroll.every((offset) => offset <= 1), "no document overflow"));
    checkStage(() => assert.ok(data.footerClearance > 0, "content/footer collision"));
    checkStage(() => assert.ok(data.legendClearance > 1 && data.cardClearance > 1, "legend/cards have positive footer clearance"));
    checkStage(() => assert.ok(data.content.left >= data.frame.left && data.content.right <= data.frame.right, "content stays in frame"));
    checkStage(() => assert.ok(data.columnGap > 1, "analysis cards stay in a separate right column"));
    checkStage(() => assert.equal(data.cards.length, 4));
    checkStage(() => assert.ok(data.cards.every((c, i, items) => c.left >= data.analysis.left - 1
      && c.right <= data.analysis.right + 1 && c.top >= data.content.top - 1 && c.bottom <= data.content.bottom + 1
      && (!i || c.top > items[i - 1].bottom)), "right cards contained and separated"));
    checkStage(() => assert.ok(data.plot.left >= data.matrix.left && data.plot.right <= data.matrix.right
      && Math.abs(data.plot.width - data.plot.height) < 1, "matrix placeholder stays square within its column"));
    assert.ok(await page.locator(active).getByRole("button", { name: "Next slide" }).isDisabled());

    await page.keyboard.press("ArrowLeft");
    await waitSlide("comparison");
    await settle(".mc-stage");
    const s15 = await page.locator(active).evaluate((slide) => {
      const table = slide.querySelector(".mc-table");
      const box = (el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return [x, y, width, height];
      };
      return {
        cells: [...table.querySelectorAll("td")].map((cell) => cell.textContent.trim()),
        leaders: table.querySelectorAll('[data-best="true"]').length,
        status: slide.querySelector(".mc-status").textContent,
        number: slide.querySelector("time").textContent.trim(),
        table: box(table),
        content: box(slide.querySelector(".mc-content")),
        footer: box(slide.querySelector(".deck-bar")),
      };
    });
    report.s15 = s15;
    assert.equal(s15.cells.length, 12);
    assert.ok(s15.cells.every((cell) => cell === "Pending"));
    assert.equal(s15.leaders, 0);
    assert.match(s15.number, /15\s*\/\s*24/);
    await shot("s15-regression");
    await page.keyboard.press("ArrowRight");
    await waitSlide("confusion");
    report.replayOpacity = await page.locator(active + " .cm-take").evaluate((el) => +getComputedStyle(el).opacity);
    assert.ok(reducedMotion === "reduce" ? report.replayOpacity > .95 : report.replayOpacity < .2, "replay or reduced final state");
    await settle(".cm-stage");
    await shot("replay");
    assert.ok(await page.evaluate((el) => el === document.querySelector(".network-mesh"), mesh));
    await page.keyboard.press("p");
    const otherMode = mode === "projector" ? "cinematic" : "projector";
    await page.locator('.frame[data-display-mode="' + otherMode + '"]').waitFor();
    await page.keyboard.press("p");
    await page.locator('.frame[data-display-mode="' + mode + '"]').waitFor();
    report.modeSwitch = [mode, otherMode, mode];
    await page.keyboard.press("f");
    await page.waitForFunction(() => document.fullscreenElement?.classList.contains("screen"));
    report.fullscreenViewport = await page.evaluate(() => [innerWidth, innerHeight]);
    assert.deepEqual(report.fullscreenViewport, [width, height]);
    if (requireDraft) {
      await page.waitForFunction(() => document.fullscreenElement?.contains(document.getElementById("draft-review-notice")));
      report.draftNoticeInFullscreen = true;
    }
    await page.keyboard.press("f");
    await page.waitForFunction(() => !document.fullscreenElement);
    assert.equal(await frame.getAttribute("data-slide"), "confusion");
    assert.deepEqual(errors, []);
  } catch (error) {
    failures.push(error.message);
    await shot("failure").catch(() => {});
  } finally {
    await context.close();
  }
  return { ...report, passed: failures.length === 0 };
}

try {
  const results = [];
  for (const profile of profiles) results.push(await check(profile));
  const report = { sourceSha, chromium: browser.version(), profiles: results };
  await writeFile(join(output, "s16-results.json"), JSON.stringify(report, null, 2) + "\n");
  for (const result of results) console.log(JSON.stringify({
    name: result.name, passed: result.passed, clearance: result.s16?.footerClearance,
    gap: result.s16?.columnGap, errors: result.errors, failures: result.failures,
  }));
  assert.ok(results.every((result) => result.passed), "all selected browser profiles pass");
} finally {
  await browser.close();
}
