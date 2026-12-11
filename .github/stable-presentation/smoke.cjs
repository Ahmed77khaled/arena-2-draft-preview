const assert = require("node:assert/strict");
const { mkdir, writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const { chromium } = require("playwright");

const [address, out] = process.argv.slice(2);
const expectedSha = process.env.SOURCE_SHA;
assert.match(expectedSha ?? "", /^[a-f0-9]{40}$/);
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

  async function reviewCopy() {
    const ready = async (id, number, selector) => {
      await slide(id);
      await page.waitForFunction(selector => {
        const selected = [...document.querySelectorAll(selector)];
        return selected.length > 0 && selected.every(element => {
          for (let parent = element; parent; parent = parent.parentElement) {
            const style = getComputedStyle(parent);
            if (Number(style.opacity) < .98 || style.visibility === "hidden") return false;
          }
          return element.getBoundingClientRect().width > 0;
        });
      }, selector);
      assert.equal(await page.locator(".slide[data-active=true] .deck-bar time strong").innerText(), number);
      const clearance = await page.evaluate(selector => {
        const footer = document.querySelector(".slide[data-active=true] .deck-bar").getBoundingClientRect();
        return Math.min(...Array.from(document.querySelectorAll(selector), item =>
          footer.top - item.getBoundingClientRect().bottom));
      }, selector);
      assert.ok(clearance > 0);
      return clearance;
    };
    await page.keyboard.press("ArrowRight");
    const problem = await ready("problem", "04", ".problem-slide .traffic-panel,.problem-slide .challenge");
    await page.waitForFunction(() => document.querySelector(".benign .stat-value span")?.textContent === "75.4");
    assert.equal(await page.locator(".hostile .stat-value span").textContent(), "26");
    assert.equal(await page.locator(".hostile .stat-label").textContent(), "attack-related labels");
    const problemCopy = await page.locator(".problem-slide").innerText();
    for (const phrase of ["75.4% of test traffic.", "Minimize false alarms.", "Predict the traffic class.",
      "Identify attack-related traffic while minimizing false alarms."]) assert.ok(problemCopy.includes(phrase), phrase);
    await shot("04-problem");
    await page.keyboard.press("ArrowRight");
    const objectives = await ready("objectives", "05", ".obj-stage,.obj-takeaway");
    const objectivesCopy = await page.locator(".obj-slide").innerText();
    assert.ok(objectivesCopy.includes("Study labeled CIC-IDS2017 network-flow records."));
    assert.ok(objectivesCopy.includes("Prepare 84 numeric inputs for XGBoost V4."));
    await shot("05-objectives");
    await page.keyboard.press("ArrowRight");
    await slide("architecture");
    assert.equal(await page.locator(".frame").getAttribute("data-architecture-morph"), "true");
    const architecture = await ready("architecture", "06", ".arch-flow-card,.arch-flow-lane");
    const labels = await page.locator(".arch-flow-copy strong").allTextContents();
    assert.equal(labels.length, 9);
    assert.equal(labels[0], "CIC-IDS2017 Flow Dataset");
    assert.equal(labels[5], "Saved Inference Artifacts");
    assert.ok((await page.locator(".arch-flow-lane").allTextContents()).includes("03 · APPLICATION / INFERENCE"));
    assert.match(await page.locator(".arch-slide .slide-figure").textContent(), /SYSTEM LIFECYCLE/);
    await shot("06-architecture");
    await page.keyboard.press("ArrowLeft");
    await slide("objectives");
    await ready("objectives", "05", ".obj-stage,.obj-takeaway");
    return { problem, objectives, architecture, architectureMorph: true, reverseNavigation: true };
  }


  async function reviewS15() {
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press("ArrowRight");
      await page.waitForTimeout(35);
    }
    await slide("comparison");
    await page.waitForFunction(() => {
      const stages = [...document.querySelectorAll(".mc-stage")];
      return stages.length === 22 && stages.every(el => Number(getComputedStyle(el).opacity) > .98);
    });
    const data = await page.evaluate(() => {
      const rect = el => {
        const r = el.getBoundingClientRect();
        return { left:r.left, top:r.top, right:r.right, bottom:r.bottom };
      };
      const frame = document.querySelector(".frame");
      const slide = document.querySelector(".mc-slide");
      const table = document.querySelector(".mc-table");
      const insight = document.querySelector(".mc-insight");
      const footer = document.querySelector(".comparison-canvas .deck-bar");
      const cells = [...table.querySelectorAll("tbody td")];
      return {
        number: document.querySelector(".comparison-canvas .deck-bar time strong")?.textContent?.trim(),
        denominator: document.querySelector(".comparison-canvas .deck-bar time span")?.textContent?.trim(),
        status: document.querySelector(".mc-status")?.textContent?.trim(),
        verified: slide.dataset.verified,
        integrationVerified: slide.dataset.integrationVerified,
        models: [...table.querySelectorAll("tbody th")].map(el => el.textContent.trim()),
        headers: [...table.querySelectorAll("thead th")].map(el => el.textContent.trim()),
        pendingCount: cells.filter(el => el.dataset.pending === "true" && el.textContent.trim() === "Pending").length,
        bestCount: table.querySelectorAll(".mc-best").length,
        integratedCount: table.querySelectorAll(".mc-integrated").length,
        f1Focus: table.querySelector('th[data-metric="f1Macro"]')?.classList.contains("mc-f1-col"),
        frame: rect(frame), table: rect(table), insight: rect(insight), footer: rect(footer),
        documentOverflow: [document.documentElement.scrollWidth-innerWidth, document.documentElement.scrollHeight-innerHeight],
      };
    });
    assert.equal(data.number, "15");
    assert.equal(data.denominator, "/ 24");
    assert.equal(data.status, "DRAFT · RESULTS PENDING");
    assert.equal(data.verified, "false");
    assert.equal(data.integrationVerified, "false");
    assert.deepEqual(data.models, ["Decision Tree", "Random Forest", "XGBoost"]);
    assert.deepEqual(data.headers, ["Model", "Accuracy", "Macro Precision", "Macro Recall", "Macro F1"]);
    assert.equal(data.pendingCount, 12);
    assert.equal(data.bestCount, 0);
    assert.equal(data.integratedCount, 0);
    assert.equal(data.f1Focus, true);
    assert.ok(data.table.left >= data.frame.left && data.table.right <= data.frame.right);
    assert.ok(data.table.top >= data.frame.top && data.table.bottom < data.insight.top);
    assert.ok(data.insight.bottom < data.footer.top);
    assert.ok(data.footer.top-data.insight.bottom >= 20);
    assert.deepEqual(data.documentOverflow, [0,0]);
    await shot("15-model-comparison");
    return { status:data.status, pending:data.pendingCount, footerClearance:Math.round((data.footer.top-data.insight.bottom)*100)/100, f1Focus:data.f1Focus };
  }

  try {
    const url = new URL(address);
    url.searchParams.set("mode", "projector");
    const response = await page.goto(url.href, { waitUntil: "networkidle" });
    assert.equal(response.status(), 200);
    const sourceMarker = await page.request.get(new URL("draft-source.json", url).href);
    assert.equal(sourceMarker.status(), 200);
    const marker = await sourceMarker.json();
    assert.equal(marker.sha, expectedSha);
    assert.equal(marker.lastSlide, 24);
    assert.equal(marker.closingCard, true);
    assert.equal(await page.locator('meta[name="x-ids-source-sha"]').getAttribute("content"), expectedSha);
    if (process.env.PRESENTATION_CLEAN_STAGE === "1") {
      assert.equal(await page.locator("#draft-review-notice").count(), 0);
      assert.equal(await page.locator('script[src="./draft-review.js"]').count(), 0);
      assert.equal(await page.locator('link[href="./draft-review.css"]').count(), 0);
      assert.equal(marker.rebuiltResults, "pending");
      assert.deepEqual(marker.historicalSlides, [1, 14]);
    } else {
      await page.locator("#draft-review-notice").getByText("FINAL SHIELD REVIEW", { exact: true }).waitFor();
    }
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
    const copy = await reviewCopy();
    const s15 = await reviewS15();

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
    if (process.env.PRESENTATION_CLEAN_STAGE === "1") {
      assert.equal(await page.locator("#draft-review-notice").count(), 0);
    } else {
      await page.waitForFunction(() => document.fullscreenElement?.contains(document.getElementById("draft-review-notice")));
    }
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
      intro: expectedCopy, copy, s15, s22, s23, conclusion: geometry, closing, returned, errors, failures };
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
