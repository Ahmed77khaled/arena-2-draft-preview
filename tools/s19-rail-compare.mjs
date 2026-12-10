import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PNG } from "pngjs";

const [before, after, output] = process.argv.slice(2);
const load = async (dir, name) => JSON.parse(await readFile(join(dir, name + ".json"), "utf8"));
const base = await load(before, "summary");
const candidate = await load(after, "summary");
const profiles = [];
const bottom = box => box.y + box.height;
const round = value => Math.round(value * 1000) / 1000;

for (const { name } of base.results) {
  const original = await load(before, name);
  const repaired = await load(after, name);
  const rails = original.final.map((rail, i) => {
    const fixed = repaired.final[i];
    assert.equal(rail.label, fixed.label);
    // The layout box grows, while the painted label, line and arrow stay in place.
    const displacement = Math.max(...["labelBox", "line", "arrowBox"].flatMap(key =>
      Object.keys(rail[key]).map(dimension => Math.abs(rail[key][dimension] - fixed[key][dimension]))));
    const arrowClearance = bottom(fixed.rail) - bottom(fixed.arrowBox);
    const pulseClearance = Math.min(...repaired.frames.map(frame => bottom(frame.rails[i].rail) - bottom(frame.rails[i].pulse)));
    assert.ok(displacement <= .0625, `${name} ${rail.label}: displacement ${displacement}`);
    assert.ok(arrowClearance > 0 && pulseClearance > 0, `${name} ${rail.label}: vertical containment`);
    return {
      label: rail.label,
      before: [rail.clientWidth, rail.clientHeight, rail.scrollWidth, rail.scrollHeight],
      after: [fixed.clientWidth, fixed.clientHeight, fixed.scrollWidth, fixed.scrollHeight],
      arrowOverhangBefore: round(bottom(rail.arrowBox) - bottom(rail.rail)),
      pulseOverhangBefore: round(bottom(rail.pulse) - bottom(rail.rail)),
      arrowClearanceAfter: round(arrowClearance),
      minPulseClearanceAfter: round(pulseClearance),
      maxPaintedBoxDisplacement: round(displacement),
    };
  });

  const images = await Promise.all([before, after].map(async dir => PNG.sync.read(await readFile(join(dir, name + "-final.png")))));
  const [originalImage, repairedImage] = images;
  assert.equal(originalImage.width, repairedImage.width);
  assert.equal(originalImage.height, repairedImage.height);
  let agreed = 0, total = 0;
  // Count bright, cyan-toned pixels in the unchanged label/line/arrow regions.
  // The animated background is intentionally excluded from the comparison.
  for (const rail of original.final) {
    const x0 = Math.floor(rail.rail.x), x1 = Math.ceil(rail.rail.x + rail.rail.width);
    const y0 = Math.floor(rail.labelBox.y), y1 = Math.ceil(bottom(rail.arrowBox)) + 1;
    const cyan = (png, i) => png.data[i] >= 70 && png.data[i + 1] >= 155 && png.data[i + 2] >= 140;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * originalImage.width + x) * 4;
        const originalPixel = cyan(originalImage, i);
        const repairedPixel = cyan(repairedImage, i);
        if (originalPixel || repairedPixel) total++;
        if (originalPixel && repairedPixel) agreed++;
      }
    }
  }
  assert.ok(total > 100 && agreed / total >= .97, `${name}: painted cyan overlap ${agreed}/${total}`);
  profiles.push({ name, rails, brightRailPixels: { matching: agreed, union: total, overlap: round(agreed / total) } });
}
assert.equal(profiles.length, 4);
const report = { baseline: base.sourceSha, candidate: candidate.sourceSha, profiles };
await writeFile(output, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(profiles.map(({ name, rails, brightRailPixels }) => ({ name, sample: rails[0], brightRailPixels }))));
