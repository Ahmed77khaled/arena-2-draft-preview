import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";

const [base, out, sourceSha, expectation] = process.argv.slice(2);
assert.match(sourceSha ?? "", /^[a-f0-9]{40}$/);
assert.ok(["overflow", "contained"].includes(expectation));
await mkdir(out, { recursive: true });

const profiles = [
  ["projector-normal", 1440, 810, "projector", "no-preference"],
  ["cinematic-normal", 1280, 720, "cinematic", "no-preference"],
  ["projector-reduced", 1440, 810, "projector", "reduce"],
  ["cinematic-reduced", 1280, 720, "cinematic", "reduce"],
];
const browser = await chromium.launch();
const results = [];

try {
  for (const [name, width, height, mode, reducedMotion] of profiles) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion, deviceScaleFactor: 1 });
    try {
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      page.on("requestfailed", request => errors.push(request.failure()?.errorText));
      page.on("response", response => { if (response.status() >= 400) errors.push(String(response.status())); });
      const url = new URL(base);
      url.searchParams.set("mode", mode);
      await page.goto(url.href);
      assert.equal(await page.locator('meta[name="x-ids-source-sha"]').getAttribute("content"), sourceSha);
      await page.locator('.frame[data-opening-state="waiting"]').waitFor();
      await page.keyboard.press("ArrowRight");
      await page.locator('.frame[data-opening-state="complete"]').waitFor({ timeout: 35000 });
      await page.keyboard.press("ArrowRight");
      await page.locator('.frame[data-slide="team"]').waitFor();
      await page.locator(".supervision-bridge").waitFor({ state: "detached", timeout: 25000 });

      await page.evaluate(() => {
        const slide = document.querySelector(".api-canvas");
        const rails = Array.from(slide.querySelectorAll(".api-rail"));
        const frames = [];
        const box = rect => ({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
        const bounds = element => box(element.getBoundingClientRect());
        const styles = (style, properties) => Object.fromEntries(properties.map(key => [key, style[key]]));
        const sides = ["top", "right", "bottom", "left", "width", "height", "boxSizing", "transform", "transformOrigin"];
        const measure = () => rails.map(rail => {
          const label = rail.querySelector(".api-rail-label");
          const line = rail.querySelector(".api-line");
          const pulse = rail.querySelector(".api-pulse");
          const ps = getComputedStyle(line, "::after");
          const state = pulse.getAnimations()[0]?.effect.getComputedTiming();
          return {
            label: label.textContent,
            rail: bounds(rail),
            clientWidth: rail.clientWidth, clientHeight: rail.clientHeight,
            scrollWidth: rail.scrollWidth, scrollHeight: rail.scrollHeight,
            railStyle: styles(getComputedStyle(rail), ["opacity", "overflowX", "overflowY", "paddingTop", "paddingBottom", "gridTemplateRows", "rowGap"]),
            labelBox: bounds(label),
            line: bounds(line),
            lineStyle: styles(getComputedStyle(line), ["display", "position", "overflowX", "overflowY", "width", "height"]),
            arrowStyle: styles(ps, [...sides, "content", "borderTopWidth", "borderRightWidth"]),
            pulse: bounds(pulse),
            pulseStyle: styles(getComputedStyle(pulse), [...sides, "opacity", "animationName"]),
            pulseProgress: state?.progress ?? null,
            pulseLocalTime: state?.localTime ?? null,
          };
        });
        let start, raf;
        const observer = new MutationObserver(() => {
          if (start === undefined && slide.dataset.active === "true") start = performance.now();
        });
        observer.observe(slide, { attributes: true, attributeFilter: ["data-active"] });
        const tick = () => {
          if (start !== undefined) frames.push({ ms: performance.now() - start, rails: measure() });
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        window.railDiagnostic = {
          frame: () => frames.at(-1),
          stop: () => { observer.disconnect(); cancelAnimationFrame(raf); return frames; },
          measure,
        };
      });

      await page.keyboard.press("End");
      await page.locator('.frame[data-slide="limitations"]').waitFor();
      await page.keyboard.press("ArrowLeft");
      await page.locator('.api-canvas[data-active="true"]').waitFor({ state: "attached" });
      if (reducedMotion === "no-preference") {
        for (const index of [0, 2, 3, 1]) {
          await page.waitForFunction(i => {
            const rail = window.railDiagnostic.frame()?.rails[i];
            return rail?.pulseProgress > .25 && Number(rail.pulseStyle.opacity) > .8;
          }, index);
          await page.screenshot({ path: join(out, `${name}-pulse-${index + 1}.png`) });
        }
      }
      await page.waitForFunction(() => {
        const active = document.querySelector('.api-canvas[data-active="true"]');
        if (!active) return false;
        for (let element = active; element; element = element.parentElement) {
          const style = getComputedStyle(element);
          if (+style.opacity < .995 || style.visibility !== "visible") return false;
        }
        return Array.from(active.querySelectorAll(".api-stage,.reveal")).every(element => +getComputedStyle(element).opacity >= .995);
      });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.screenshot({ path: join(out, `${name}-final.png`) });
      const frames = await page.evaluate(() => window.railDiagnostic.stop());
      const final = await page.evaluate(() => window.railDiagnostic.measure());

      // Chromium's layout engine reports border quads for the real generated arrowheads.
      const cdp = await context.newCDPSession(page);
      const { root } = await cdp.send("DOM.getDocument");
      const { nodeIds } = await cdp.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector: ".api-line" });
      assert.equal(nodeIds.length, 4);
      for (let index = 0; index < nodeIds.length; index++) {
        const { node } = await cdp.send("DOM.describeNode", { nodeId: nodeIds[index], depth: 1 });
        const arrow = node.pseudoElements.find(element => element.pseudoType === "after");
        const { model } = await cdp.send("DOM.getBoxModel", { backendNodeId: arrow.backendNodeId });
        const x = model.border.filter((_, i) => i % 2 === 0);
        const y = model.border.filter((_, i) => i % 2 === 1);
        final[index].arrowBox = { x: Math.min(...x), y: Math.min(...y), width: Math.max(...x) - Math.min(...x), height: Math.max(...y) - Math.min(...y) };
        final[index].arrowBorderQuad = model.border;
      }
      await cdp.detach();

      const ablations = {};
      if (expectation === "overflow") {
        const arrow = ".api-line::after { content:none !important; }";
        const pulse = ".api-pulse { display:none !important; }";
        for (const [label, css] of [["withoutArrow", arrow], ["withoutPulse", pulse], ["withoutBoth", arrow + pulse]]) {
          const override = await page.addStyleTag({ content: css });
          ablations[label] = await page.evaluate(() => window.railDiagnostic.measure());
          await override.evaluate(element => element.remove());
        }
      }
      const overflow = rail => ({
        x: rail.scrollWidth - rail.clientWidth,
        y: rail.scrollHeight - rail.clientHeight,
      });
      const maximum = final.map((rail, i) => ({
        label: rail.label,
        x: Math.max(overflow(rail).x, ...frames.map(frame => overflow(frame.rails[i]).x)),
        y: Math.max(overflow(rail).y, ...frames.map(frame => overflow(frame.rails[i]).y)),
      }));
      assert.ok(frames.length);
      const summary = {
        name, width, height, reducedMotion, frames: frames.length,
        final: final.map(rail => ({ label: rail.label, ...overflow(rail) })),
        maximum,
        ablations: Object.fromEntries(Object.entries(ablations).map(([label, rails]) => [label, rails.map(overflow)])),
        errors,
      };
      await writeFile(join(out, `${name}.json`), JSON.stringify({ sourceSha, summary, final, ablations, frames }));
      console.log(JSON.stringify(summary));
      results.push(summary);
      assert.deepEqual(errors, []);
      if (expectation === "overflow") {
        assert.ok(final.every(rail => overflow(rail).x > 1 || overflow(rail).y > 1));
        assert.ok(ablations.withoutBoth.every(rail => overflow(rail).x === 0 && overflow(rail).y === 0));
      } else {
        assert.ok(maximum.every(rail => rail.x === 0 && rail.y === 0));
      }
    } finally {
      await context.close();
    }
  }
  await writeFile(join(out, "summary.json"), JSON.stringify({ sourceSha, browser: browser.version(), results }, null, 2));
} finally {
  await browser.close();
}
