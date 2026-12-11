import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const [directory, source] = process.argv.slice(2);
assert.ok(directory && /^[a-f0-9]{40}$/.test(source ?? ""));
const index = join(directory, "index.html");
const markerPath = join(directory, "draft-source.json");
const html = await readFile(index, "utf8");
const marker = JSON.parse(await readFile(markerPath, "utf8"));
assert.equal(marker.sha, source);
assert.equal(marker.lastSlide, 24);
assert.equal(marker.closingCard, true);
assert.deepEqual(marker.historicalSlides, [1, 14]);
assert.equal(marker.rebuiltResults, "pending");

const notice = /<div id="draft-review-notice" role="note"><strong>FINAL SHIELD REVIEW<\/strong>\s*S01–S14 figures are historical\. Rebuilt results pending\.<\/div>\s*/g;
const css = /\s*<link rel="stylesheet" href="\.\/draft-review\.css">/g;
const js = /\s*<script src="\.\/draft-review\.js" defer><\/script>/g;
for (const pattern of [notice, css, js]) assert.equal([...html.matchAll(pattern)].length, 1);
const clean = html.replace(notice, "").replace(css, "").replace(js, "");
assert.ok(clean.includes('<meta name="x-ids-source-sha" content="' + source + '">'));
assert.ok(!clean.includes("draft-review-notice"));
assert.ok(!clean.includes("FINAL SHIELD REVIEW"));
assert.ok(!clean.includes("./draft-review.css"));
assert.ok(!clean.includes("./draft-review.js"));
await writeFile(index, clean);
console.log("Clean stable presentation staged: review overlay removed; source marker and pending-results provenance retained.");
