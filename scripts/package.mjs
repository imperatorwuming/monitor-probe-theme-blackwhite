import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const manifest = JSON.parse(await readFile("theme.json", "utf8"));
const pkg = JSON.parse(await readFile("package.json", "utf8"));
assert.equal(manifest.version, pkg.version);
assert.match(manifest.short, /^[a-zA-Z0-9_-]+$/);
for (const key of ["name", "short", "description", "version", "author", "url"]) assert.equal(typeof manifest[key], "string");

const staging = await mkdtemp(join(tmpdir(), "blackwhite-"));
const archive = resolve("release/theme.tar.gz");
try {
  await stat("dist/index.html");
  await mkdir("release", { recursive: true });
  await cp("dist", join(staging, "dist"), { recursive: true });
  await cp("theme.json", join(staging, "theme.json"));
  const entries = ["theme.json", "dist"];
  try {
    await cp("preview.png", join(staging, "preview.png"));
    entries.push("preview.png");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  execFileSync("tar", ["--format", "ustar", "-czf", archive, "-C", staging, ...entries], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  });
  execFileSync("gzip", ["-t", archive]);
  const compressed = await readFile(archive);
  assert(compressed.length <= 32 * 1024 * 1024, "Theme archive exceeds hub size limit");
  const digest = createHash("sha256").update(compressed).digest("hex");
  await writeFile(archive + ".sha256", digest + "  theme.tar.gz\n");
  console.log(`Packaged BlackWhite ${manifest.version} (${compressed.length} bytes)`);
} finally {
  await rm(staging, { recursive: true, force: true });
}
