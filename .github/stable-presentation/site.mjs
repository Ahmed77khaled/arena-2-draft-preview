import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const newPath = "final-shield-review/";
const source = process.env.SOURCE_SHA;
const previousSource = "f1990ae7d0e12f7fa405bc08b351804235122a6d";
assert.match(source ?? "", /^[a-f0-9]{40}$/);
assert.notEqual(source, previousSource);
const prior = [
  ["", "f3c4cd29aa755d87df867d26ea0a3a8eab17db95", 22],
  ["s23-review/", "8081998c4c0cbde6e3d7a9e6f4795f358d253f50", 23],
  ["s24-review/", "550192e1b713cebda745670793c7e71f9ceaed42", 24],
  ["s24b-review/", "744b87bd9dd1dfec1be290b3db5fd02b58c69688", 24],
  ["s24c-review/", "2a9178e105d1b6b78c2423f0658933f772543e3f", 24],
  ["s24d-review/", "9b0a4064d23abffe99d3c18e3b20aea3f6552b90", 24],
  ["last-signal-review/", "f3dd9d78e5294d456d8e76fb0f13819ee1ca3d94", 24],
  ["full-circle-review/", "8da7684eec96d821be4b29be6087ca67b237ff4a", 24],
  ["original-shield-review/", "3c9987a4e3a5c38a30dd9dfcee67e84f47ed21af", 24],
];
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const readJson = async path => JSON.parse(await readFile(path, "utf8"));

async function request(site, path) {
  const url = new URL(path, site);
  url.searchParams.set("review-verify", (process.env.GITHUB_RUN_ID ?? "local") + "-" + Date.now());
  const response = await fetch(url, { signal: AbortSignal.timeout(20000), cache: "no-store" });
  return { status: response.status, bytes: Buffer.from(await response.arrayBuffer()) };
}

async function verify(site, paths) {
  const compare = async file => {
    let last;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const result = await request(site, file.path);
        const liveSha256 = hash(result.bytes);
        if (result.status === 200 && liveSha256 === file.sha256) return null;
        last = { path: file.path, status: result.status, liveSha256, expected: file.sha256 };
      } catch (error) {
        last = { path: file.path, error: String(error) };
      }
      if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 700));
    }
    return last;
  };
  const mismatches = [];
  for (let i = 0; i < paths.length; i += 4) {
    const batch = await Promise.all(paths.slice(i, i + 4).map(compare));
    mismatches.push(...batch.filter(Boolean));
  }
  assert.deepEqual(mismatches, []);
}

function checkMarker(bytes, sha, lastSlide, needsClosing) {
  const marker = JSON.parse(bytes);
  assert.equal(marker.sha, sha);
  assert.equal(marker.lastSlide, lastSlide);
  if (needsClosing) assert.equal(marker.closingCard, true);
}

async function listFiles(stage, route, sha, lastSlide, needsClosing) {
  const html = await readFile(join(stage, route, "index.html"));
  const marker = await readFile(join(stage, route, "draft-source.json"));
  checkMarker(marker, sha, lastSlide, needsClosing);
  assert.ok(html.includes(Buffer.from("x-ids-source-sha")) && html.includes(Buffer.from(sha)));
  const scripts = Array.from(html.toString().matchAll(/(?:src|href)="[^"]*\/assets\/([^"]+\.(?:js|css))"/g), match => match[1]);
  assert.ok(scripts.some(name => name.endsWith(".js")) && scripts.some(name => name.endsWith(".css")));
  const assets = await Promise.all(scripts.map(async asset =>
    ({ path: route + "assets/" + asset, sha256: hash(await readFile(join(stage, route, "assets", asset))) })));
  return [{ path: route + "index.html", sha256: hash(html) },
    { path: route + "draft-source.json", sha256: hash(marker) }, ...assets];
}

async function inventory(directory, prefix = "") {
  const result = [];
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const absolute = join(directory, entry.name);
    const path = prefix + entry.name;
    if (entry.isDirectory()) result.push(...await inventory(absolute, path + "/"));
    else if (entry.isFile()) result.push({ path, sha256: hash(await readFile(absolute)) });
    else throw new Error("Unexpected site entry: " + path);
  }
  return result;
}

const [command, first, second, third] = process.argv.slice(2);
switch (command) {
  case "label": {
    const index = join(first, "index.html");
    const markerFile = join(first, "draft-source.json");
    const html = await readFile(index, "utf8");
    const marker = await readJson(markerFile);
    assert.equal(marker.sha, source);
    assert.ok(html.includes("<strong>DRAFT REVIEW</strong>"));
    await writeFile(index, html.replace("<strong>DRAFT REVIEW</strong>", "<strong>FINAL SHIELD REVIEW</strong>"));
    await writeFile(markerFile, JSON.stringify({
      ...marker,
      kind: "final-shield-visual-review",
      closingCard: true,
      lastSlide: 24,
      builtSlides: [...marker.builtSlides, 23, 24],
    }, null, 2) + "\n");
    break;
  }
  case "baseline": {
    const [stage, site, output] = [first, second, third];
    await Promise.all(prior.map(([route, sha, number], i) =>
      listFiles(stage, route, sha, number, i >= 6)));
    await listFiles(stage, newPath, previousSource, 24, true);
    const baseline = await inventory(stage);
    const files = baseline.filter(file => !file.path.startsWith(newPath));
    const previousStable = baseline.filter(file => file.path.startsWith(newPath));
    assert.equal(files.length, 117);
    assert.equal(previousStable.length, 13);
    await verify(site, baseline);
    await writeFile(output, JSON.stringify({ routes: prior, previousSource, files, previousStable }, null, 2) + "\n");
    console.log(`Verified ${baseline.length} prior live files, including ${previousStable.length} files in the previous stable route`);
    break;
  }
  case "manifest": {
    const baseline = await readJson(second);
    await listFiles(first, newPath, source, 24, true);
    assert.equal(baseline.previousSource, previousSource);
    assert.equal(baseline.files.length, 117);
    const staged = await inventory(first);
    const preserved = staged.filter(file => !file.path.startsWith(newPath));
    const replacement = staged.filter(file => file.path.startsWith(newPath));
    assert.deepEqual(preserved, baseline.files);
    assert.equal(replacement.length, baseline.previousStable.length);
    await writeFile(third, JSON.stringify({ ...baseline, source, replacement }, null, 2) + "\n");
    break;
  }
  case "live": {
    const [site, input, output] = [first, second, third];
    const manifest = await readJson(input);
    assert.equal(manifest.source, source);
    assert.equal(manifest.previousSource, previousSource);
    assert.equal(manifest.files.length, 117);
    assert.equal(manifest.replacement.length, 13);
    const files = [...manifest.files, ...manifest.replacement];
    for (let attempt = 1; ; attempt++) {
      try {
        await verify(site, files);
        break;
      } catch (error) {
        if (attempt === 8) throw error;
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
    }
    const landing = await request(site, newPath);
    assert.equal(landing.status, 200);
    assert.ok(!landing.bytes.toString().includes("FINAL SHIELD REVIEW"));
    assert.ok(landing.bytes.toString().includes(source));
    assert.equal(hash(landing.bytes), manifest.replacement.find(file => file.path === newPath + "index.html").sha256);
    await writeFile(output, JSON.stringify({ source, priorRoutes: prior.length,
      priorFiles: manifest.files.length, replacementFiles: manifest.replacement.length, totalFiles: files.length, exactHashes: true }, null, 2) + "\n");
    console.log(`Verified live combined route and ${prior.length} unchanged prior previews`);
    break;
  }
  default:
    throw new Error("Expected label, baseline, manifest or live");
}
