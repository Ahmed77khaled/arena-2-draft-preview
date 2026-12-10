import assert from "node:assert/strict";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const [directory, sourceSha] = process.argv.slice(2);
assert.ok(directory && /^[a-f0-9]{40}$/.test(sourceSha ?? ""));
const htmlPath = join(directory, "index.html");
const html = await readFile(htmlPath, "utf8");
assert.ok(html.includes("</head>") && html.includes("</body>"));
assert.ok(!html.includes("draft-review-notice"));
const head = `<meta name="robots" content="noindex,nofollow">
    <meta name="x-ids-source-sha" content="${sourceSha}">
    <link rel="stylesheet" href="./draft-review.css">`;
const label = `<div id="draft-review-notice" role="note"><strong>DRAFT REVIEW</strong>
    S01–S14 figures are historical. Rebuilt results pending.</div>
    <script src="./draft-review.js" defer></script>`;
await writeFile(htmlPath, html.replace("</head>", head + "\n  </head>").replace("</body>", label + "\n  </body>"));
await copyFile(new URL("./draft-review.css", import.meta.url), join(directory, "draft-review.css"));
await copyFile(new URL("./draft-review.js", import.meta.url), join(directory, "draft-review.js"));
await writeFile(join(directory, "draft-source.json"), JSON.stringify({
  source: "Ahmed77khaled/arena-2",
  sha: sourceSha,
  kind: "draft-review",
  historicalSlides: [1, 14],
  rebuiltResults: "pending",
  lastSlide: 22,
  builtSlides: [...Array.from({length: 19}, (_, i) => i + 1), 22],
}, null, 2) + "\n");
