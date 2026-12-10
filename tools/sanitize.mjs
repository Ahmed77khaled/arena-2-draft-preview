import { readdir, readFile, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";

const root = process.argv[2];
if (!root) throw new Error("An evidence directory is required.");
const sensitivePrefixes = [
  process.env.GITHUB_WORKSPACE,
  process.env.RUNNER_TEMP,
  resolve(root),
  homedir(),
  tmpdir(),
].filter(Boolean).sort((left, right) => right.length - left.length);

async function sanitize(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      await sanitize(path);
      continue;
    }
    if (!entry.isFile() || ![".json", ".log", ".md", ".txt"].includes(extname(path))) continue;
    const original = await readFile(path, "utf8");
    let result = original;
    for (const prefix of sensitivePrefixes) {
      const slash = prefix.replaceAll("\\", "/");
      const escaped = prefix.replaceAll("\\", "\\\\");
      for (const form of new Set([prefix, slash, escaped])) {
        if (form.length > 1) result = result.replaceAll(form, "[local-path]");
      }
    }
    if (/(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/.test(result)) {
      throw new Error("Evidence contains a credential-shaped value.");
    }
    if (result !== original) await writeFile(path, result);
  }
}

await sanitize(resolve(root));
