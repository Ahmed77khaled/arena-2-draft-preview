import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { PNG } from "pngjs";

const [url = "http://127.0.0.1:8819/", out = "evidence", baseline] = process.argv.slice(2);
const sourceSha = process.env.S18_SOURCE_SHA ?? null;
const profiles = [
  ["projector-normal", 1440, 810, "projector", "no-preference"],
  ["cinematic-normal", 1280, 720, "cinematic", "no-preference"],
  ["projector-reduced", 1440, 810, "projector", "reduce"],
  ["cinematic-reduced", 1280, 720, "cinematic", "reduce"],
].filter(([name]) => !process.env.S18_PROFILE || name === process.env.S18_PROFILE);
const pane = '.integration-canvas[data-active="true"]';
const order = ["training", "save", "package", "lid", "trainedModel", "inputRules", "classMapping", "load",
  "application", "newTraffic", "savedModel", "prediction", "takeaway"];

await mkdir(out, { recursive: true });
assert.ok(profiles.length);
const browser = await chromium.launch({ executablePath: process.env.S18_CHROMIUM || undefined });

function pixelMasks(buffer, boxes) {
  const image = PNG.sync.read(buffer);
  const masks = Object.entries(boxes).map(([name, box]) => {
    const points = [];
    for (let y = Math.max(0, Math.floor(box.top)); y < Math.min(image.height, Math.ceil(box.bottom)); y++) {
      for (let x = Math.max(0, Math.floor(box.left)); x < Math.min(image.width, Math.ceil(box.right)); x++) {
        const offset = (y * image.width + x) * 4;
        if (Math.min(...image.data.subarray(offset, offset + 3)) >= 112
          && image.data[offset + 1] >= 160) points.push(offset);
      }
    }
    assert.ok(points.length >= 24, "painted reference glyphs for " + name);
    return { name, points };
  });
  return { image, masks };
}

function compare(buffer, reference) {
  const image = PNG.sync.read(buffer);
  assert.deepEqual([image.width, image.height], [reference.image.width, reference.image.height]);
  return Object.fromEntries(reference.masks.map(({ name, points }) => {
    const matches = points.filter((offset) => [0, 1, 2].every(
      (channel) => Math.abs(image.data[offset + channel] - reference.image.data[offset + channel]) <= 34));
    return [name, matches.length / points.length];
  }));
}

function paintedLidFraction(buffer, tray) {
  const image = PNG.sync.read(buffer);
  let painted = 0;
  let samples = 0;
  for (let y = Math.ceil(tray.top + 3); y < tray.bottom - 3; y += 3) {
    for (let x = Math.ceil(tray.left + tray.width * .12); x < tray.right - tray.width * .12; x += 3) {
      const offset = (y * image.width + x) * 4;
      const rgb = image.data.subarray(offset, offset + 3);
      if ([[22, 64, 83], [20, 57, 76]].some((color) => color.every(
        (channel, i) => Math.abs(rgb[i] - channel) <= 1,
      ))) painted++;
      samples++;
    }
  }
  return painted / samples;
}

const nowPainted = async (page) => {
  await page.waitForFunction(() => {
    const current = document.querySelector('.integration-canvas[data-active="true"]');
    if (!current) return false;
    for (let node = current; node; node = node.parentElement) {
      const css = getComputedStyle(node);
      if (+css.opacity < .995 || css.visibility !== "visible" || css.display === "none") return false;
    }
    return [...current.querySelectorAll(".mi-stage,.mi-slide .reveal")].every((el) => +getComputedStyle(el).opacity >= .995);
  });
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
};

async function openThroughTeam(page, base, mode) {
  const address = new URL(base);
  address.searchParams.set("mode", mode);
  await page.goto(address.href);
  await page.locator('.frame[data-opening-state="waiting"]').waitFor();
  if(process.env.S18_REQUIRE_DRAFT==="1"){
    assert.equal(await page.locator('meta[name="x-ids-source-sha"]').getAttribute("content"),sourceSha);
    assert.match(await page.locator("#draft-review-notice").textContent(),/S01–S14 figures are historical/);
    assert.ok(await page.locator("#draft-review-notice").isVisible());
  }
  await page.keyboard.press("ArrowRight");
  await page.locator('.frame[data-opening-state="complete"]').waitFor({ timeout: 35000 });
  await page.keyboard.press("ArrowRight");
  await page.locator('.frame[data-slide="team"]').waitFor();
  await page.locator(".supervision-bridge").waitFor({ state: "detached", timeout: 25000 });
}

async function record(page) {
  await page.evaluate(() => {
    const target = document.querySelector(".integration-canvas");
    const selects = {
      training: ".mi-training", save: ".mi-link", package: ".mi-package",
      trainedModel: ".mi-part:nth-child(1)", inputRules: ".mi-part:nth-child(2)", classMapping: ".mi-part:nth-child(3)",
      load: ".mi-package + .mi-link", application: ".mi-runtime",
      newTraffic: ".mi-inference li:nth-child(1)", savedModel: ".mi-inference li:nth-child(2)",
      prediction: ".mi-inference li:nth-child(3)", takeaway: ".mi-take",
    };
    const time = () => performance.timeOrigin + performance.now();
    const op = (el) => Number(getComputedStyle(el).opacity);
    const lid = target.querySelector(".mi-lid");
    const tray = target.querySelector(".mi-tray");
    const lidRatio = () => lid.getBoundingClientRect().height / tray.getBoundingClientRect().height;
    const frames = [];
    let start, animationFrame, entry;
    const observer = new MutationObserver(() => {
      if (start === undefined && target.dataset.active === "true") {
        start = time();
        entry = { parent: op(target), title: op(target.querySelector(".deck-title")),
          stageMin: Math.min(...Object.values(selects).map((q) => op(target.querySelector(q)))),
          lidRatio: lidRatio() };
      }
    });
    observer.observe(target, { attributes: true, attributeFilter: ["data-active"] });
    const frame = () => {
      if (start !== undefined) {
        const hinge = lid.getAnimations().find((animation) => animation.animationName === "mi-open");
        frames.push({ time: time() - start, parent: op(target), lid: lidRatio(),
          hingeClock: hinge ? Number(hinge.currentTime) : null, hingeRate: hinge?.playbackRate ?? null,
          stages: Object.fromEntries(Object.entries(selects).map(([name, q]) => [name, op(target.querySelector(q))])) });
      }
      animationFrame = requestAnimationFrame(frame);
    };
    animationFrame = requestAnimationFrame(frame);
    window.s18Finish = () => {
      observer.disconnect();
      cancelAnimationFrame(animationFrame);
      delete window.s18Finish;
      return { start, entry, frames };
    };
  });
}

function sequence(trace) {
  return Object.fromEntries(order.map((name) => [name, trace.frames.find((f) =>
    name === "lid" ? f.lid < .75 : f.stages[name] >= .6)?.time ?? null]));
}

function verifyHingeTrace(trace) {
  const frames = trace.frames;
  const visible = frames.find((f) => f.parent >= .995 && f.stages.package >= .995 && f.lid > .98);
  const start = frames.find((f) => f.hingeClock !== null && f.hingeClock >= 3560);
  const end = frames.find((f) => f.hingeClock !== null && f.hingeClock >= 5810);
  const content = frames.find((f) => f.stages.trainedModel > .01);
  assert.ok(visible && start && end && content, "natural hinge milestones");
  const holdMs = start.time - visible.time;
  const travelMs = end.time - start.time;
  assert.ok(holdMs >= 800 && holdMs <= 1250, "real closed hold " + holdMs);
  assert.ok(travelMs >= 1300 && travelMs <= 1750, "real hinge travel " + travelMs);
  assert.equal(start.hingeRate, 1.5);
  assert.ok(end.lid < .10 && content.time > end.time, "fully open before first content");
  assert.ok(frames.filter((f) => f.time < end.time).every((f) =>
    f.stages.trainedModel < .01 && f.stages.inputRules < .01 && f.stages.classMapping < .01),
    "no contents before lid finished");
  assert.ok(frames.some((f) => f.time > start.time && f.time < end.time && f.lid > .3 && f.lid < .7),
    "native intermediate geometry");
  return { holdMs, travelMs, openEndMs:end.time, firstContentMs:content.time, rate:start.hingeRate };
}

async function details(page) {
  return page.locator(pane).evaluate((current) => {
    const box = (e) => {
      const { left, top, right, bottom, width, height } = e.getBoundingClientRect();
      return { left, top, right, bottom, width, height };
    };
    const get = (q) => current.querySelector(q);
    const columns = [".mi-training", ".mi-package", ".mi-runtime"].map((q) => box(get(q)));
    const body = box(get(".mi-body"));
    const main = box(get(".mi-main"));
    const footer = box(get(".deck-bar"));
    const rows = [...current.querySelectorAll(".mi-part")].map(box);
    const tray = box(get(".mi-tray"));
    const lid = box(get(".mi-lid"));
    const testRegions = {
      title: "#mi-heading", training: ".mi-training h3", package: ".mi-package-heading h3",
      model: ".mi-part:nth-child(1) strong", inputs: ".mi-part:nth-child(2) strong",
      labels: ".mi-part:nth-child(3) strong", prediction: ".mi-inference li:last-child", takeaway: ".mi-take strong",
    };
    const regions = Object.fromEntries(Object.entries(testRegions).map(([name, q]) => [name, box(get(q))]));
    const overflow = [...current.querySelectorAll(".mi-context,.mi-main,.mi-domain,.mi-package,.mi-part,.mi-inference li,.mi-take")]
      .filter((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
      .map((el) => el.className || el.textContent);
    return { body, main, footer, columns, rows, tray, lid, regions, overflow,
      clearance: footer.top - body.bottom, gaps: [columns[1].left - columns[0].right, columns[2].left - columns[1].right],
      status: get(".mi-status").textContent.trim(), counter: get("time").textContent.trim(),
      verified: get(".mi-slide").dataset.verified,
      documentOverflow: [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight] };
  });
}

function validate(layout) {
  assert.match(layout.counter, /18\s*\/\s*24/);
  assert.equal(layout.verified, "false");
  assert.equal(layout.status, "Implementation evidence pending");
  assert.ok(layout.clearance > 1);
  assert.ok(layout.gaps.every((gap) => gap > 1));
  assert.ok(layout.columns.every((box) => box.top >= layout.main.top - .5 && box.bottom <= layout.main.bottom + .5));
  assert.equal(layout.rows.length, 3);
  assert.ok(layout.rows.every((box, index) => box.top > layout.lid.bottom && box.bottom <= layout.tray.bottom
    && (!index || box.top > layout.rows[index - 1].bottom)));
  assert.deepEqual(layout.overflow, []);
  assert.ok(layout.documentOverflow.every((n) => n <= 1));
}

async function run([name, width, height, mode, reducedMotion]) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("requestfailed", (r) => errors.push(r.url() + " " + r.failure()?.errorText));
  page.on("response", (r) => { if (r.status() >= 400) errors.push(r.status() + " " + r.url()); });
  const screenshot = (label) => page.screenshot({ path: join(out, name + "-" + label + ".png") });
  const report = { name, width, height, mode, reducedMotion, errors };
  try {
    await openThroughTeam(page, url, mode);
    const mesh = await page.locator(".network-mesh").elementHandle();
    const client = await context.newCDPSession(page);
    const capture = async (label) => {
      const { data } = await client.send("Page.captureScreenshot", { format:"png", fromSurface:true });
      const bytes = Buffer.from(data, "base64");
      await writeFile(join(out, name + "-" + label + ".png"), bytes);
      return bytes;
    };
    const motion = reducedMotion === "no-preference";
    const paintedFrames = [];
    const onFrame = ({ data, metadata, sessionId }) => {
      void client.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
      if (metadata.timestamp) paintedFrames.push({ time: metadata.timestamp * 1000, bytes: Buffer.from(data, "base64") });
    };
    if (motion) {
      client.on("Page.screencastFrame", onFrame);
      await client.send("Page.startScreencast", { format:"png", everyNthFrame:1, maxWidth:width, maxHeight:height });
    }
    await record(page);
    await page.keyboard.press("End");
    await page.locator('.frame[data-slide="limitations"]').waitFor();
    await page.keyboard.press("ArrowLeft");
    await page.locator('.frame[data-slide="api"]').waitFor();
    await page.keyboard.press("ArrowLeft");
    await page.locator(pane).waitFor({ state:"attached" });
    let closed, firstPart, naturalOpening;
    if (motion) {
      await page.waitForFunction(() => {
        const p = document.querySelector(".integration-canvas[data-active=true] .mi-package");
        return p && +getComputedStyle(p).opacity >= .995;
      });
      closed = await capture("closed-package");
      await page.waitForFunction(() => {
        const current = document.querySelector(".integration-canvas[data-active=true]");
        const lid = current.querySelector(".mi-lid");
        const tray = current.querySelector(".mi-tray");
        const ratio = lid.getBoundingClientRect().height / tray.getBoundingClientRect().height;
        return ratio > .35 && ratio < .65;
      });
      naturalOpening = await capture("natural-mid-hinge");
      await page.waitForFunction(() => {
        const p = document.querySelector(".integration-canvas[data-active=true] .mi-part");
        return p && +getComputedStyle(p).opacity > .97;
      });
      firstPart = await capture("first-part");
      await client.send("Page.stopScreencast");
      client.off("Page.screencastFrame", onFrame);
    }
    await nowPainted(page);
    report.layout = await details(page);
    validate(report.layout);
    assert.ok(await page.locator(pane).getByRole("button", { name:"Next slide" }).isEnabled());
    const reference = pixelMasks(await capture("reference"), report.layout.regions);
    const verify = async (label, take = capture) => {
      await nowPainted(page);
      const comparison = compare(await take(label), reference);
      assert.ok(Object.values(comparison).every((value) => value > .9), label + " rendered pixels " + JSON.stringify(comparison));
      return comparison;
    };
    report.initialPixels = await verify("final");
    const finalTime = await page.evaluate(() => performance.timeOrigin + performance.now());
    report.initial = await page.evaluate(() => window.s18Finish());
    report.finalCaptureMs = finalTime - report.initial.start;
    report.stageOrderMs = sequence(report.initial);
    if (motion) {
      report.hinge = verifyHingeTrace(report.initial);
      assert.ok(order.every((stage, i) => report.stageOrderMs[stage] !== null
        && (!i || report.stageOrderMs[stage] > report.stageOrderMs[order[i - 1]])), JSON.stringify(report.stageOrderMs));
      const beforeOpening = paintedFrames.filter((frame) => {
        const t = frame.time - report.initial.start;
        return t >= report.stageOrderMs.package && t < report.stageOrderMs.lid;
      });
      const closedFrames = [closed, ...beforeOpening.map((frame) => frame.bytes)]
        .map((bytes) => ({ bytes, lid: paintedLidFraction(bytes, report.layout.tray) }))
        .sort((a,b) => b.lid - a.lid);
      const closedNative = closedFrames[0].lid > .7 ? closedFrames[0] : null;
      if (closedNative) await writeFile(join(out, name + "-closed-package.png"), closedNative.bytes);
      const openingFrames = paintedFrames.map((frame) => {
        const elapsed = frame.time - report.initial.start;
        return { ...frame, elapsed };
      }).filter((frame) => frame.elapsed >= report.stageOrderMs.lid - 120
        && frame.elapsed <= report.stageOrderMs.trainedModel);
      const opening = [...openingFrames, { bytes:naturalOpening, elapsed:undefined }].map((frame) => ({
        ...frame, lid: paintedLidFraction(frame.bytes, report.layout.tray),
      })).filter((frame) => frame.lid > .15 && frame.lid < .78)
        .sort((a,b) => Math.abs(a.lid - .5) - Math.abs(b.lid - .5))[0];
      if (opening) await writeFile(join(out, name + "-package-opening.png"), opening.bytes);
      report.openingFrame = { native: Boolean(opening), elapsedMs: opening?.elapsed,
        paintedLidFraction: opening?.lid, closedNative: Boolean(closedNative), closedLidFraction: closedNative?.lid };
      report.intermediatePixels = { firstPart: compare(firstPart, reference) };
      if (closedNative) report.intermediatePixels.closed = compare(closedNative.bytes, reference);
      assert.ok(report.intermediatePixels.firstPart.model > .8 && report.intermediatePixels.firstPart.labels < .2, JSON.stringify(report.intermediatePixels));
    } else {
      assert.ok(report.initial.entry.parent === 1 && report.initial.entry.title === 1
        && report.initial.entry.stageMin === 1 && report.initial.entry.lidRatio < .15, JSON.stringify(report.initial.entry));
    }
    await page.keyboard.press("ArrowLeft");
    await page.locator('.frame[data-slide="importance"]').waitFor();
    await page.waitForFunction(() => +getComputedStyle(document.querySelector(".integration-canvas")).opacity < .02);
    await record(page);
    await page.keyboard.press("ArrowRight");
    await page.locator(pane).waitFor({ state:"attached" });
    if (motion) await capture("replay-entry");
    report.replayPixels = await verify("replay");
    report.replay = await page.evaluate(() => window.s18Finish());
    if (motion) report.replayHinge = verifyHingeTrace(report.replay);
    assert.ok(motion ? report.replay.entry.stageMin < .1 : report.replay.entry.stageMin === 1);
    assert.ok(await page.evaluate((m) => m === document.querySelector(".network-mesh"), mesh));
    await page.keyboard.press("f");
    await page.waitForFunction(() => document.fullscreenElement?.classList.contains("screen"));
    await page.waitForFunction(([w,h]) => innerWidth === w && innerHeight === h, [width,height], { timeout:5000 });
    if(process.env.S18_REQUIRE_DRAFT==="1") await page.waitForFunction(()=>document.fullscreenElement?.contains(document.getElementById("draft-review-notice")));
    report.fullscreenViewport = await page.evaluate(() => [innerWidth, innerHeight]);
    assert.deepEqual(report.fullscreenViewport, [width, height]);
    validate(await details(page));
    report.fullscreenPixels = await verify("fullscreen", screenshot);
    await page.keyboard.press("f");
    await page.waitForFunction(() => !document.fullscreenElement);
    if (motion) {
      assert.ok(report.openingFrame.native && report.openingFrame.closedNative, "natural closed and mid-opening pixels required; paused stills not accepted");
      assert.ok(compare(naturalOpening, reference).model < .2, "no model text during native opening");
    }
    if (motion) assert.ok(report.intermediatePixels.closed.model < .2);
    await client.detach();
    if (baseline && !motion) {
      await openThroughTeam(page, baseline, mode);
      await page.keyboard.press("End");
      await nowPainted(page);
      await screenshot("previous-s18");
    }
    assert.deepEqual(errors, []);
    return { ...report, passed: true };
  } catch (error) {
    await screenshot("failure").catch(() => {});
    return { ...report, failure: String(error), passed: false };
  } finally {
    await context.close();
  }
}

try {
  const results = [];
  for (const profile of profiles) {
    const result = await run(profile);
    results.push(result);
    await writeFile(join(out, "summary.json"), JSON.stringify({ sourceSha, chromium:browser.version(), profiles:results }, null, 2) + "\n");
    console.log(JSON.stringify({name: result.name, passed: result.passed, failure: result.failure, errors: result.errors,
      footer: result.layout?.clearance, hinge: result.hinge, replayHinge: result.replayHinge, openingFrame: result.openingFrame, stageOrderMs: result.stageOrderMs }));
  }
  assert.ok(results.every((result) => result.passed));
} finally {
  await browser.close();
}
