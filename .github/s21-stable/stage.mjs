import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile, unlink, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";

const route = "final-shield-review/";
const base = "/arena-2-draft-preview/" + route;
const previousSource = "ad18475e39652b1522a4b213866789cd1887f200";
const source = process.env.SOURCE_SHA;
const hash = data => createHash("sha256").update(data).digest("hex");
const readJson = async path => JSON.parse(await readFile(path, "utf8"));
const overlay = /draft-review-notice|FINAL SHIELD REVIEW|draft-review\.(?:css|js)/;
const evidencePath = "evidence/s21-recorded-demo.webm";
const evidenceHash = "6f3023cf1a578197f2e73108e105f86b2f70ed194304b88a8987300ed5ea8d75";
const bundlePath = /^final-shield-review\/assets\/index-[\w-]+\.js$/;

assert.match(source ?? "", /^[a-f0-9]{40}$/);
assert.notEqual(source, previousSource);

function filesOf(manifest) {
  assert.equal(manifest.routes.length, 9);
  assert.equal(manifest.files.length, 117);
  const expectedStable = manifest.source === source ? 15 : 14;
  assert.equal(manifest.replacement.length, expectedStable);
  assert.ok(manifest.files.every(file => !file.path.startsWith(route)));
  assert.ok(manifest.replacement.every(file => file.path.startsWith(route)));
  const files = [...manifest.files, ...manifest.replacement];
  assert.equal(new Set(files.map(file => file.path)).size, 117 + expectedStable);
  for (const { path, sha256 } of files) {
    assert.match(sha256, /^[a-f0-9]{64}$/);
    assert.ok(path.split("/").every(part => part && part !== ".." && part !== "."));
    assert.doesNotMatch(path, /[\\:]/);
  }
  return files;
}

async function list(directory, prefix = "") {
  const entries = await readdir(directory, { withFileTypes: true });
  const paths = [];
  for (const entry of entries) {
    const path = prefix + entry.name;
    if (entry.isDirectory()) paths.push(...await list(join(directory, entry.name), path + "/"));
    else {
      assert.ok(entry.isFile(), path);
      paths.push(path);
    }
  }
  return paths.sort();
}

async function readHashes(directory) {
  const paths = await list(directory);
  return Promise.all(paths.map(async path => ({ path, sha256: hash(await readFile(join(directory, path))) })));
}

async function comparePublic(url, files) {
  for (let i = 0; i < files.length; i += 5) {
    await Promise.all(files.slice(i, i + 5).map(async file => {
      const path = new URL(file.path, url);
      let last;
      for (let retry = 0; retry < 5; retry++) {
        try {
          path.searchParams.set("s21-digest-check", (process.env.GITHUB_RUN_ID ?? "local") + "-" + Date.now());
          const response = await fetch(path, { cache: "no-store", signal: AbortSignal.timeout(16000) });
          assert.equal(response.status, 200, file.path);
          const body = Buffer.from(await response.arrayBuffer());
          assert.equal(hash(body), file.sha256, file.path);
          return;
        } catch (error) {
          last = error;
          if (retry < 4) await new Promise(resolve => setTimeout(resolve, 850 * (retry + 1)));
        }
      }
      throw last;
    }));
  }
}

const [command, input, second, third, fourth] = process.argv.slice(2);
const manifest = await readJson(input);
const files = filesOf(manifest);
if (command === "baseline") {
  assert.equal(manifest.source, previousSource);
  await comparePublic(second, files);
  console.log("All 131 clean-stage baseline file hashes match public HTTP.");
} else if (command === "live") {
  assert.equal(manifest.source, source);
  await comparePublic(second, files);
  const landing = await fetch(new URL(route + "?s21-landing=" + Date.now(), second), { cache: "no-store" });
  assert.equal(landing.status, 200);
  const html = await landing.text();
  assert.equal(hash(html), manifest.replacement.find(file => file.path === route + "index.html").sha256);
  assert.doesNotMatch(html, overlay);
  await writeFile(third, JSON.stringify({ source, totalFiles: 132, archivedRoutes: 9, archivedFiles: 117,
    exactHashes: true, overlay: false }, null, 2) + "\n");
  console.log("All 132 live file hashes match, including all 117 files of the nine archived previews.");
} else if (command === "stage") {
  const [directory, built, output] = [second, third, fourth];
  assert.equal(manifest.source, previousSource);
  const current = await readHashes(directory);
  const sort = entries => [...entries].sort((a, b) => a.path.localeCompare(b.path));
  assert.deepEqual(sort(current), sort(files));
  const index = route + "index.html";
  const marker = route + "draft-source.json";
  const oldHtml = await readFile(join(directory, index), "utf8");
  assert.match(oldHtml, new RegExp(previousSource));
  assert.doesNotMatch(oldHtml, overlay);
  const oldMarker = await readJson(join(directory, marker));
  assert.equal(oldMarker.sha, previousSource);
  assert.equal(oldMarker.lastSlide, 24);
  assert.equal(oldMarker.closingCard, true);
  assert.equal(oldMarker.rebuiltResults, "pending");
  const bundlePatterns = [/^final-shield-review\/assets\/index-[\w-]+\.js$/, /^final-shield-review\/assets\/index-[\w-]+\.css$/];
  const builtPaths = await list(built);
  const replacements = bundlePatterns.map(pattern => {
    const before=files.filter(file=>pattern.test(file.path));
    const after=builtPaths.map(path=>route+path).filter(path=>pattern.test(path));
    assert.equal(before.length,1);assert.equal(after.length,1);
    assert.notEqual(before[0].path,after[0]);
    return {old:before[0].path,next:after[0]};
  });
  const oldBundle=replacements[0].old,newBundle=replacements[0].next;
  const oldPaths=replacements.map(x=>x.old),newPaths=replacements.map(x=>x.next);
  assert.deepEqual(builtPaths.filter(path=>path!=="index.html"&&path!==evidencePath).sort(),
    files.filter(file=>file.path.startsWith(route+"assets/")||file.path===route+"evidence/s20-projector.png")
      .map(file=>(replacements.find(x=>x.old===file.path)?.next??file.path).slice(route.length)).sort());
  for(const path of builtPaths.filter(path=>path!=="index.html"&&path!==evidencePath&&!newPaths.includes(route+path))) {
    assert.equal(hash(await readFile(join(built,path))),files.find(file=>file.path===route+path).sha256,path);
  }
  const evidence = await readFile(join(built,evidencePath));
  assert.equal(hash(evidence),evidenceHash);
  assert.equal(evidence.length,2239553);
  assert.ok(!files.some(file=>file.path===route+evidencePath));
  const html = await readFile(join(built, "index.html"), "utf8");
  assert.doesNotMatch(html, overlay);
  assert.ok(html.includes("</head>") && newPaths.every(path=>html.includes(base + path.slice(route.length))));
  const metadata = '    <meta name="robots" content="noindex,nofollow">\n' +
    '    <meta name="x-ids-source-sha" content="' + source + '">\n';
  await writeFile(join(directory, index), html.replace("</head>", metadata + "  </head>"));
  await writeFile(join(directory, marker), JSON.stringify({ ...oldMarker, sha: source }, null, 2) + "\n");
  for(const pair of replacements){await writeFile(join(directory,pair.next),await readFile(join(built,pair.next.slice(route.length))));await unlink(join(directory,pair.old));}
  await mkdir(join(directory,route,"evidence"),{recursive:true});
  await writeFile(join(directory,route,evidencePath),evidence);
  const updated = await readHashes(directory);
  const replacement = updated.filter(file => file.path.startsWith(route));
  const archived = updated.filter(file => !file.path.startsWith(route));
  assert.deepEqual(sort(archived), sort(manifest.files));
  assert.deepEqual(sort(replacement.filter(file => ![index, marker, ...newPaths, route+evidencePath].includes(file.path))),
    sort(manifest.replacement.filter(file => ![index, marker, ...oldPaths].includes(file.path))));
  assert.equal(updated.length, 132);
  assert.equal(replacement.length, 15);
  await writeFile(output, JSON.stringify({ ...manifest, source, previousSource,
    files: manifest.files, previousStable: manifest.replacement, replacement,
    presentationOverlay: "absent; provenance marker retained",
    changedFiles: [index, marker, ...oldPaths, ...newPaths, route+evidencePath] }, null, 2) + "\n");
  console.log("Staged 132 files. Only stable HTML, marker, hashed JS/CSS and the verified original WebM changed.");
} else {
  throw new Error("Expected baseline, stage or live");
}
