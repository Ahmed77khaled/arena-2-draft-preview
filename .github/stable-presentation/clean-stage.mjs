import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const route = "final-shield-review/";
const htmlPath = route + "index.html";
const source = "f1990ae7d0e12f7fa405bc08b351804235122a6d";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const [command, manifestPath, live, stage, output] = process.argv.slice(2);
const prior = JSON.parse(await readFile(manifestPath, "utf8"));
assert.equal(prior.source, source);
assert.equal(prior.files.length, 117);
assert.equal(prior.replacement.length, 13);
const files = [...prior.files, ...prior.replacement];
assert.equal(new Set(files.map(f => f.path)).size, 130);
for (const f of files) {
  assert.match(f.sha256, /^[a-f0-9]{64}$/);
  assert.ok(f.path && !f.path.startsWith("/") && !f.path.split("/").includes("..") && !f.path.includes("\\") && !f.path.includes(":"));
}
async function readLive(file) {
  let last;
  for (let i=0; i<6; i++) {
    try {
      const url = new URL(file.path, live);
      url.searchParams.set("verify-clean-stage", process.env.GITHUB_RUN_ID + "-" + i);
      const res = await fetch(url, {signal:AbortSignal.timeout(30000),cache:"no-store"});
      const bytes = Buffer.from(await res.arrayBuffer());
      assert.equal(res.status, 200, file.path);
      assert.equal(hash(bytes), file.sha256, file.path);
      return bytes;
    } catch (e) { last=e; await new Promise(r=>setTimeout(r,1000*(i+1))); }
  }
  throw last;
}
if (command === "stage") {
  for (let i=0;i<files.length;i+=4) await Promise.all(files.slice(i,i+4).map(async f=>{
    const bytes=await readLive(f);
    const dest=join(stage,f.path);
    await mkdir(dirname(dest),{recursive:true});
    await writeFile(dest,bytes);
  }));
  const old = await readFile(join(stage,htmlPath),"utf8");
  assert.ok(old.includes(source));
  const notice = /<div id="draft-review-notice" role="note"><strong>FINAL SHIELD REVIEW<\/strong>\s*S01–S14 figures are historical\. Rebuilt results pending\.<\/div>/g;
  const css = /<link rel="stylesheet" href="\.\/draft-review\.css">/g;
  const js = /<script src="\.\/draft-review\.js" defer><\/script>/g;
  for(const re of [notice,css,js]) assert.equal([...old.matchAll(re)].length,1,"expected exact staging overlay markup");
  const next=old.replace(notice,"").replace(css,"").replace(js,"");
  assert.ok(!next.includes("draft-review-notice") && !next.includes("FINAL SHIELD REVIEW") && next.includes(source));
  await writeFile(join(stage,htmlPath),next);
  const marker=JSON.parse(await readFile(join(stage,route,"draft-source.json"),"utf8"));
  assert.equal(marker.sha,source);assert.deepEqual(marker.historicalSlides,[1,14]);assert.equal(marker.rebuiltResults,"pending");
  const staged=[];
  for (const f of files) {
    const digest=hash(await readFile(join(stage,f.path)));
    if(f.path!==htmlPath) assert.equal(digest,f.sha256,f.path);
    else assert.notEqual(digest,f.sha256);
    staged.push({...f,sha256:digest});
  }
  await mkdir(dirname(output),{recursive:true});
  await writeFile(output,JSON.stringify({...prior,files:staged.slice(0,117),replacement:staged.slice(117),presentationOverlay:"removed from stage; provenance marker retained",changedFiles:[htmlPath]},null,2)+"\n");
  console.log("130 files verified from previous deployment; exactly one HTML file changed, 129 preserved.");
} else if (command === "live") {
  for(let i=0;i<files.length;i+=4) await Promise.all(files.slice(i,i+4).map(readLive));
  console.log("All 130 live files match staged manifest, including 129 preserved files.");
} else throw Error("unknown command");
