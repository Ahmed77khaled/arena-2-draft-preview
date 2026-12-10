import assert from "node:assert/strict";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { PNG } from "pngjs";

const [url, output, sourceSha] = process.argv.slice(2);
assert.ok(url && output && /^[a-f0-9]{40}$/.test(sourceSha ?? ""));
await mkdir(output, { recursive: true });

const beats = ["shield", "boundary", "networks", "rare", "input", "takeaway"];
const profiles = [
  ["projector-normal", 1440, 810, "projector", "no-preference"],
  ["cinematic-normal", 1280, 720, "cinematic", "no-preference"],
  ["projector-reduced", 1440, 810, "projector", "reduce"],
  ["cinematic-reduced", 1280, 720, "cinematic", "reduce"],
];
const expectedText = {
  "#lim-title": "Limitations",
  ".lim-title .eyebrow": "MODEL EVALUATION / CONCEPTUAL ILLUSTRATION",
  ".lim-figure": "FIG. 22",
  ".lim-pending": "Illustrative limitations · Rebuilt evidence pending",
  ".lim-shield-wordmark span": "X-IDS",
  ".lim-boundary span": "Evidence boundary",
  ".lim-networks h3": "Unseen Networks",
  ".lim-networks p": "Performance may vary.",
  ".lim-rare h3": "Rare Attacks",
  ".lim-rare p": "Limited examples can reduce reliability.",
  ".lim-feature-rows > div:first-child span": "Complete",
  ".lim-feature-rows > div:last-child span": "Incomplete",
  ".lim-input h3": "Input Quality",
  ".lim-input p": "Valid features are required.",
  ".lim-takeaway p": "A prediction is not a guarantee.",
  ".s22-review-header > span:first-child": "Standalone draft review",
  ".s22-counter": "22 / 24",
};
const paint = {
  shield: [".lim-shield > svg", ".lim-shield-wordmark span"],
  boundary: [".lim-boundary svg", ".lim-boundary span"],
  networks: [".lim-networks svg", ".lim-networks h3", ".lim-networks p"],
  rare: [".lim-rare svg", ".lim-rare h3", ".lim-rare p"],
  input: [".lim-complete", ".lim-incomplete", ".lim-feature-rows > div:first-child span",
    ".lim-feature-rows > div:last-child span", ".lim-input h3", ".lim-input p"],
  takeaway: [".lim-takeaway p"],
  persistent: ["#lim-title", ".lim-title .eyebrow", ".lim-pending", ".lim-figure", ".s22-counter"],
};
const selectors = [...new Set([...Object.keys(expectedText), ...Object.values(paint).flat()])];
const shell = ".s22-review .frame";
const browser = await chromium.launch();
const results = [];

async function installObserver(page) {
  await page.addInitScript(names => {
    const runs = [];
    let current;
    let trace;
    const record = () => {
      const slide = document.querySelector(".lim-slide");
      if (slide && slide !== current) {
        current = slide;
        trace = { origin: performance.now(), frames: [] };
        runs.push(trace);
      }
      if (current && trace.frames.length < 800) {
        const nodes = names.map(name => current.querySelector(`[data-beat="${name}"]`));
        trace.frames.push({
          ms: performance.now() - trace.origin,
          opacity: nodes.map(node => Number(getComputedStyle(node).opacity)),
          rates: nodes.map(node => node.getAnimations()[0]?.playbackRate ?? null),
        });
      }
      requestAnimationFrame(record);
    };
    requestAnimationFrame(record);
    window.s22Trace = runs;
  }, beats);
}

async function ready(page, index) {
  await page.waitForFunction(({ names, index }) => {
    const section = document.querySelector(".lim-slide");
    if (!section) return false;
    for (let element = section; element; element = element.parentElement) {
      const style = getComputedStyle(element);
      if (Number(style.opacity) < .995 || style.visibility !== "visible" || style.display === "none") return false;
    }
    const opacity = names.map(name => Number(getComputedStyle(section.querySelector(`[data-beat="${name}"]`)).opacity));
    return opacity.slice(0, index + 1).every(value => value >= .975);
  }, { names: beats, index });
}

function verifyTimeline(trace, reduced) {
  assert.ok(trace?.frames?.length > 0);
  const threshold = beats.map((_, index) => trace.frames.find(frame => frame.opacity[index] >= .9)?.ms);
  assert.ok(threshold.every(Number.isFinite));
  if (reduced) {
    assert.ok(trace.frames[0].opacity.every(value => value === 1), "all stages visible on the first sampled frame");
    assert.ok(trace.frames.every(frame => frame.rates.every(rate => rate === null)), "no stage animations in reduced motion");
  } else {
    assert.ok(trace.frames[0].opacity.slice(1).every(value => value === 0), "later beats start hidden");
    threshold.forEach((time, index) => {
      assert.ok(time - index * 1000 > 270 && time - index * 1000 < 820,
        `${beats[index]} observed at ${time} ms`);
      if (index > 0) assert.ok(time - threshold[index - 1] > 750, "distinct roles in chronological order");
    });
    assert.ok(trace.frames.some(frame => frame.rates.every(rate => rate === 1.5)), "shared logical clock observed");
    for (const [index, time] of threshold.entries()) {
      assert.ok(trace.frames.filter(frame => frame.ms >= time).every(frame => frame.opacity[index] >= .9),
        `${beats[index]} holds while subsequent beats play`);
    }
  }
  return Object.fromEntries(beats.map((name, i) => [name, threshold[i]]));
}

async function layout(page) {
  const measured = await page.evaluate(({ selectors, textSelectors }) => {
    const frame = document.querySelector(".s22-review .frame");
    const box = element => element.getBoundingClientRect().toJSON();
    const boxes = Object.fromEntries(selectors.map(selector => [selector, box(document.querySelector(selector))]));
    const text = Object.fromEntries(textSelectors.map(selector => {
      const element = document.querySelector(selector);
      const range = document.createRange();
      range.selectNodeContents(element);
      const computed = getComputedStyle(element);
      const clipping = [];
      for (let parent = element; parent !== frame; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        if (style.overflowX !== "visible" || style.overflowY !== "visible") clipping.push(box(parent));
      }
      return [selector, { box: range.getBoundingClientRect().toJSON(), clipping, fontSize: parseFloat(computed.fontSize), color: computed.color }];
    }));
    const footer = box(document.querySelector(".s22-review-bar"));
    const scene = Object.fromEntries([".lim-title", ".lim-meta", ".lim-boundary", ".lim-shield",
      ".lim-networks", ".lim-rare", ".lim-input", ".lim-takeaway"].map(selector => [selector, box(document.querySelector(selector))]));
    const overflow = [frame, ...frame.querySelectorAll(".lim-vignette, .lim-vignette-copy, .lim-title, .lim-meta, .lim-takeaway, .s22-review-header, .s22-review-bar, .s22-review-bar button")].filter(
      element => element.scrollWidth - element.clientWidth > 1 || element.scrollHeight - element.clientHeight > 1,
    ).map(element => element.className);
    return {
      viewport: { width: innerWidth, height: innerHeight },
      frame: box(frame), footer, scene, boxes, text, overflow,
      documentOverflow: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight],
      clearance: footer.top - scene[".lim-takeaway"].bottom,
    };
  }, { selectors, textSelectors: Object.keys(expectedText) });

  const inside = (inner, outer) => inner.left >= outer.left - .125 && inner.right <= outer.right + .125
    && inner.top >= outer.top - .125 && inner.bottom <= outer.bottom + .125;
  for (const [name, bounds] of Object.entries(measured.boxes)) {
    assert.ok(bounds.width > 0 && bounds.height > 0 && inside(bounds, measured.frame), `${name} fits within frame`);
    if (name !== ".s22-counter") assert.ok(bounds.bottom < measured.footer.top, `${name} clears footer`);
  }
  for (const [name, entry] of Object.entries(measured.text)) {
    const element = measured.boxes[name];
    // A font's line box can extend beyond a tight line-height. Check the actual
    // clipping ancestors and horizontal fit, then verify the painted pixels.
    assert.ok(inside(entry.box, measured.frame) && entry.clipping.every(clip => inside(entry.box, clip)), `${name} text is inside its clipping bounds`);
    assert.ok(entry.box.left >= element.left - .125 && entry.box.right <= element.right + .125, `${name} has no horizontal text overflow`);
    if (/\.lim-(?:networks|rare|input) p/.test(name)) assert.ok(entry.fontSize >= 17.5, `${name} caption size`);
    if (/\.lim-pending|\.lim-boundary span|\.lim-feature-rows/.test(name)) assert.ok(entry.fontSize >= 14, `${name} detail size`);
  }
  const s = measured.scene;
  assert.ok(s[".lim-title"].right < s[".lim-meta"].left, "title and pending note separated");
  assert.ok(s[".lim-title"].bottom < s[".lim-boundary"].top);
  assert.ok(inside(s[".lim-shield"], s[".lim-boundary"]));
  const center = box => box.left + box.width / 2;
  assert.ok(Math.abs(center(s[".lim-shield"]) - center(measured.frame)) < 1);
  const vignettes = {
    left: s[".lim-boundary"].left - s[".lim-networks"].right,
    right: s[".lim-rare"].left - s[".lim-boundary"].right,
    lower: s[".lim-input"].top - s[".lim-boundary"].bottom,
    takeaway: s[".lim-takeaway"].top - s[".lim-input"].bottom,
  };
  assert.ok(Object.values(vignettes).every(gap => gap > 12), JSON.stringify(vignettes));
  assert.ok(measured.clearance > 20, "positive footer clearance");
  assert.deepEqual(measured.overflow, []);
  assert.ok(measured.documentOverflow.every(delta => delta <= 0));
  return { ...measured, vignettes };
}

function ink(bytes, regions) {
  const png = PNG.sync.read(bytes);
  const count = (rect, limitBottom) => {
    let pixels = 0;
    for (let y = Math.max(0, Math.ceil(rect.top)); y < Math.min(png.height, Math.floor(limitBottom)); y++) {
      for (let x = Math.max(0, Math.ceil(rect.left)); x < Math.min(png.width, Math.floor(rect.right)); x++) {
        const i = (y * png.width + x) * 4;
        if (png.data[i] >= 85 && png.data[i + 1] >= 140 && (png.data[i + 2] >= 118 || png.data[i] >= 185)) pixels++;
      }
    }
    return pixels;
  };
  return Object.fromEntries(Object.entries(paint).map(([stage, references]) => [stage,
    Object.fromEntries(references.map(selector => {
      const rect = regions[selector];
      // Sample the dash only across the top strip. The shield occupies the center below it.
      const lower = selector === ".lim-boundary svg" ? rect.top + rect.height * .14 : rect.bottom;
      return [selector, count(rect, lower)];
    })),
  ]));
}

function verifyPaint(current, final, through) {
  for (const [name, parts] of Object.entries(current)) {
    const visible = name === "persistent" || beats.indexOf(name) <= through;
    for (const [selector, count] of Object.entries(parts)) {
      const reference = final[name][selector];
      assert.ok(reference >= 30, `${selector} painted reference: ${reference}`);
      if (visible) assert.ok(count >= reference * .78, `${name} / ${selector} visible: ${count}/${reference}`);
      else assert.ok(count <= Math.max(6, reference * .035), `${name} / ${selector} appears early: ${count}/${reference}`);
    }
  }
}

async function check([name, width, height, mode, reducedMotion]) {
  const reduced = reducedMotion === "reduce";
  const out = join(output, name);
  await mkdir(out, { recursive: true });
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: 1, reducedMotion,
    ...(!reduced && { recordVideo: { dir: out, size: { width, height } } }),
  });
  const page = await context.newPage();
  const errors = [];
  const shots = [];
  const report = { name, width, height, mode, reducedMotion, errors };
  const capture = async (label, index) => {
    const buffer = await page.screenshot({ path: join(out, label + ".png") });
    shots.push({ label, index, buffer });
    return buffer;
  };
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  page.on("requestfailed", request => errors.push(request.url() + " " + request.failure()?.errorText));
  page.on("response", response => { if (response.status() >= 400) errors.push(response.status() + " " + response.url()); });

  try {
    await installObserver(page);
    const address = new URL(url);
    address.searchParams.set("mode", mode);
    await page.goto(address.href);
    assert.equal(await page.locator(shell).getAttribute("data-display-mode"), mode);
    assert.equal(await page.locator('meta[name="x-ids-source-sha"]').getAttribute("content"), sourceSha);
    if (reduced) {
      await ready(page, beats.length - 1);
      await capture("first-rendered", beats.length - 1);
      assert.equal(await page.locator(".world").evaluate(element => element.animationsPaused()), true);
    } else {
      for (const [index, beat] of beats.entries()) {
        await ready(page, index);
        await capture("entry-" + beat, index);
      }
    }

    const final = await capture("final", beats.length - 1);
    report.layout = await layout(page);
    report.ink = ink(final, report.layout.boxes);
    report.stagePaint = Object.fromEntries(shots.map(shot =>
      [shot.label, ink(shot.buffer, report.layout.boxes)]));
    for (const shot of shots) verifyPaint(report.stagePaint[shot.label], report.ink, shot.index);
    for (const [selector, value] of Object.entries(expectedText)) {
      assert.equal((await page.locator(selector).innerText()).trim(), value, selector);
    }
    assert.equal(await page.locator(".deck-progress li").count(), 24);
    assert.equal(await page.locator('.deck-progress li[data-state="current"]').count(), 1);
    assert.equal(await page.locator(".deck-progress li").nth(21).getAttribute("data-state"), "current");
    assert.equal(await page.getByRole("button", { name: /Previous slide|Next slide/ }).count(), 0);

    const entrySlide = await page.locator(".lim-slide").elementHandle();
    const persistentWorld = await page.locator(".world").elementHandle();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("End");
    await page.waitForTimeout(650);
    assert.ok(await entrySlide.evaluate(element => element.isConnected), "stable hold and no deck navigation");
    verifyPaint(ink(await page.screenshot({ path: join(out, "held.png") }), report.layout.boxes), report.ink, beats.length - 1);
    await page.keyboard.press("r");
    await page.waitForFunction(() => window.s22Trace.length >= 2);
    assert.equal(await entrySlide.evaluate(element => element.isConnected), false);
    assert.ok(await persistentWorld.evaluate(element => element.isConnected), "same shared background across replay");
    await ready(page, reduced ? beats.length - 1 : 0);
    const early = await page.screenshot({ path: join(out, "replay-start.png") });
    verifyPaint(ink(early, report.layout.boxes), report.ink, reduced ? beats.length - 1 : 0);
    const otherMode = mode === "projector" ? "cinematic" : "projector";
    await page.keyboard.press("p");
    assert.equal(await page.locator(shell).getAttribute("data-display-mode"), otherMode);
    await page.keyboard.press("p");
    assert.equal(await page.locator(shell).getAttribute("data-display-mode"), mode);
    await ready(page, beats.length - 1);
    verifyPaint(ink(await page.screenshot({ path: join(out, "replay-final.png") }), report.layout.boxes), report.ink, beats.length - 1);

    await page.keyboard.press("f");
    await page.waitForFunction(() => document.fullscreenElement?.classList.contains("s22-review"));
    report.fullscreen = await layout(page);
    verifyPaint(ink(await page.screenshot({ path: join(out, "fullscreen.png") }), report.fullscreen.boxes), report.ink, beats.length - 1);
    await page.keyboard.press("f");
    await page.waitForFunction(() => document.fullscreenElement === null);
    const traces = await page.evaluate(() => window.s22Trace);
    assert.equal(traces.length, 2, "P and F preserve the animation timeline");
    report.entryMs = verifyTimeline(traces[0], reduced);
    report.replayMs = verifyTimeline(traces[1], reduced);
    await writeFile(join(out, "timeline.json"), JSON.stringify(traces, null, 2));
    assert.deepEqual(errors, []);
    report.passed = true;
  } catch (error) {
    report.failure = String(error.stack ?? error);
    report.passed = false;
    await page.screenshot({ path: join(out, "failure.png") }).catch(() => {});
  } finally {
    const video = page.video();
    await context.close();
    if (video) await rename(await video.path(), join(out, "motion.webm"));
  }
  return report;
}

try {
  for (const profile of profiles) {
    const report = await check(profile);
    results.push(report);
    await writeFile(join(resolve(output), "summary.json"), JSON.stringify({
      sourceSha, chromium: browser.version(), profiles: results,
    }, null, 2) + "\n");
    const { name, passed, failure, errors, entryMs, replayMs } = report;
    console.log(JSON.stringify({ name, passed, failure, errors, entryMs, replayMs, clearance: report.layout?.clearance }));
  }
  assert.ok(results.every(report => report.passed), "all four standalone Chromium profiles pass");
} finally {
  await browser.close();
}
