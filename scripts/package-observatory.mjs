import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = "network-observatory";
const runner = join(root, "runner");
const release = JSON.parse(await readFile(join(root, "plugin/src/runner-release.json"), "utf8"));
const theme = JSON.parse(await readFile("theme.json", "utf8"));
assert.equal(release.releaseTag, "v" + theme.version);
assert.equal(release.archive, "BlackWhite-Network-Observatory-v" + theme.version + ".zip");
assert.match(await readFile(join(runner, "agent.py"), "utf8"), new RegExp('^RUNNER_VERSION = "' + release.version.replaceAll(".", "\\.") + '"$', "m"));
const output = resolve("release");
const install = "BlackWhite-Network-Observatory-install.sh";
const current = "BlackWhite-Network-Observatory-latest.zip";
const server = "BlackWhite-Network-Observatory-server.tar.gz";
const staging = await mkdtemp(join(tmpdir(), "blackwhite-observatory-"));

async function checksum(name) {
  const archive = await readFile(join(output, name));
  const digest = createHash("sha256").update(archive).digest("hex");
  await writeFile(join(output, name + ".sha256"), digest + "  " + name + "\n");
}
try {
  await mkdir(output, { recursive: true });
  const worker = join(staging, "worker");
  const installable = join(staging, "service");
  await mkdir(join(worker, "runner"), { recursive: true });
  await mkdir(join(installable, "plugin"), { recursive: true });
  const workerFiles = (await readdir(runner)).filter((name) =>
    /\.(py|service|timer|openrc)$/.test(name) || name === "install.sh").sort();
  await Promise.all(workerFiles.map((name) => copyFile(join(runner, name), join(worker, "runner", name))));
  await writeFile(join(worker, "runner/release.json"), JSON.stringify(release, null, 2) + "\n");
  await writeFile(join(worker, "runner-manifest.json"), JSON.stringify({ short: "blackwhite-network-observatory", version: theme.version }, null, 2) + "\n");
  await rm(join(output, release.archive), { force: true });
  execFileSync("zip", ["-q", join(output, release.archive), "runner-manifest.json", ...workerFiles.map((name) => "runner/" + name), "runner/release.json"], { cwd: worker });
  await copyFile(join(output, release.archive), join(output, current));
  await copyFile(join(runner, "quick-install.sh"), join(output, install));

  const serviceFiles = ["server.mjs", "monitor-hub.mjs", "shared-identity.mjs", "README.md"];
  await Promise.all(serviceFiles.map((name) => copyFile(join(root, name), join(installable, name))));
  await copyFile(join(root, "plugin/package.json"), join(installable, "plugin/package.json"));
  await cp(join(root, "plugin/src"), join(installable, "plugin/src"), { recursive: true });
  execFileSync("tar", ["--format", "ustar", "-czf", join(output, server), "-C", installable, ...serviceFiles, "plugin"], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  });
  execFileSync("gzip", ["-t", join(output, server)]);
  execFileSync("unzip", ["-tq", join(output, release.archive)]);
  await Promise.all([server, install, current, release.archive].map(checksum));
  console.log("Packaged BlackWhite observatory service and workers");
} finally {
  await rm(staging, { recursive: true, force: true });
}
