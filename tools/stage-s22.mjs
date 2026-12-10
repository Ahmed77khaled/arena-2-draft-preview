import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const [directory, sha] = process.argv.slice(2);
assert.match(sha ?? "", /^[a-f0-9]{40}$/);
const file = join(directory, "s22-review.html");
const html = await readFile(file, "utf8");
assert.match(html, /noindex,nofollow/);
assert.ok(html.includes("</head>") && !html.includes("x-ids-source-sha"));
await writeFile(file, html.replace("</head>", `  <meta name="x-ids-source-sha" content="${sha}" />\n  </head>`));
