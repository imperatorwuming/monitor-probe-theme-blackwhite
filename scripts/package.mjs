import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

const manifest = JSON.parse(await readFile("theme.json", "utf8"));
const npm = JSON.parse(await readFile("package.json", "utf8"));
assert.equal(manifest.version, npm.version);
assert.match(manifest.short, /^[a-zA-Z0-9_-]+$/);
for (const key of ["name", "short", "description", "version", "author", "url"]) {
  assert.equal(typeof manifest[key], "string", key);
}
await stat("dist/index.html");
const temporary = await mkdtemp(join(tmpdir(), "monitor-theme-"));
const theme = temporary;
const out = resolve("release/theme.tar.gz");
const MiB = 1024 * 1024;
async function inspect(directory) {
  let files = 1;
  let size = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      const child = await inspect(path);
      files += child.files;
      size += child.size;
    } else {
      assert(entry.isFile(), `Unsupported archive entry: ${path}`);
      const file = await stat(path);
      assert(file.size <= 8 * MiB, `${path} exceeds 8 MiB`);
      size += file.size;
      files++;
    }
  }
  return { files, size };
}
function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit", env: { ...process.env, COPYFILE_DISABLE: "1" } });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, command);
}
try {
  await mkdir("release", { recursive: true });
  await cp("theme.json", join(theme, "theme.json"));
  await cp("dist", join(theme, "dist"), { recursive: true });
  try {
    await cp("preview.png", join(theme, "preview.png"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const { files, size } = await inspect(theme);
  assert(files <= 2000 && size <= 64 * MiB, "Archive exceeds hub limits");
  const entries = (await readdir(theme)).sort();
  run("tar", ["--format", "ustar", "-czf", out, "-C", theme, ...entries]);
  run("gzip", ["-t", out]);
  const archive = await readFile(out);
  assert(archive.length <= 32 * MiB, "Compressed archive exceeds hub limit");
  const sha = createHash("sha256").update(archive).digest("hex");
  await writeFile(out + ".sha256", `${sha}  theme.tar.gz\n`);
  console.log(`Packaged ${manifest.short} v${manifest.version} · ${files} entries · ${archive.length} bytes`);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
