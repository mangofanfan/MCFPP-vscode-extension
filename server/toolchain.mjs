// Sync and verify the MCFPP toolchain bundled with the VS Code extension.
// Run from any directory using Node and JDK 25 (JAVA_HOME or PATH).
//
// Usage:
//   node server/toolchain.mjs --sync <mcfpp-version>
//     Locates ../mcfpp-language-support/language-server/build/libs/mcfpp-language-server.jar,
//     ../MCFPP/build/libs/MCFPP-<mcfpp-version>.jar and
//     ../mcfpp-language-support/intellij-plugin/src/main/resources/dps/datapack-sandbox-cli.jar
//     (or the same paths under MCFPP_LANGUAGE_SUPPORT_HOME / MCFPP_COMPILER_HOME),
//     verifies the language server and compiler JARs come from the same build, then
//     copies them into server/ as mcfpp-language-server.jar, mcfpp-cli.jar and
//     datapack-sandbox-cli.jar. Afterwards it writes server/bundled-versions.json
//     mapping each bundled JAR to its version and SHA-256:
//       - mcfpp-cli.jar: the passed MCFPP version
//       - mcfpp-language-server.jar: Implementation-Version from its manifest (or null)
//       - datapack-sandbox-cli.jar: Implementation-Version from its manifest (or null;
//         the current Datapack Sandbox JAR does not declare one)
//     SHA-256 digests are always computed from the staged files being copied.
//   node server/toolchain.mjs --verify
//     Verifies the already-bundled JARs and datapack-sandbox-cli.jar (used by
//     vscode:prepublish).
//
// Callers (scripts/sync-tools.mjs) resolve the MCFPP version from their optional
// CLI argument or scripts/.mcfpp-version and pass it to --sync; do not hard-code
// version numbers here or in the callers.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createReadStream } from "node:fs";
import {
  copyFile,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

console.log("Running server/toolchain ...");

const directory = dirname(fileURLToPath(import.meta.url));
const bundledServer = join(directory, "mcfpp-language-server.jar");
const bundledCompiler = join(directory, "mcfpp-cli.jar");
const bundledSandbox = join(directory, "datapack-sandbox-cli.jar");
const bundledVersions = join(directory, "bundled-versions.json");

function versionedPaths(version) {
  const root = dirname(directory);
  const support = resolve(
    process.env.MCFPP_LANGUAGE_SUPPORT_HOME ||
      resolve(root, "../mcfpp-language-support"),
  );
  const compiler = resolve(
    process.env.MCFPP_COMPILER_HOME || resolve(root, "../MCFPP"),
  );
  return {
    server: resolve(
      support,
      "language-server/build/libs/mcfpp-language-server.jar",
    ),
    compiler: resolve(compiler, `build/libs/MCFPP-${version}.jar`),
    sandbox: resolve(
      support,
      "intellij-plugin/src/main/resources/dps/datapack-sandbox-cli.jar",
    ),
  };
}

function checkVersion(version) {
  if (!/^[0-9A-Za-z][0-9A-Za-z._+-]*$/.test(version))
    throw new Error(
      `Invalid MCFPP version "${version}". Expected a version such as 0.2.0.`,
    );
  return version;
}

function jar(cwd, args) {
  const executable = process.platform === "win32" ? "jar.exe" : "jar";
  const command = process.env.JAVA_HOME
    ? join(process.env.JAVA_HOME, "bin", executable)
    : executable;
  const result = spawnSync(command, args, {
    cwd,
    windowsHide: true,
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(result.stderr || "Could not inspect JAR");
  return result.stdout.trim();
}

async function readManifest(file) {
  const scratch = await mkdtemp(join(tmpdir(), "mcfpp-manifest-"));
  try {
    jar(scratch, ["--extract", "--file", file, "META-INF/MANIFEST.MF"]);
    return (
      await readFile(join(scratch, "META-INF", "MANIFEST.MF"), "utf8")
    ).replace(/\r?\n /g, "");
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

function manifestVersion(manifest) {
  return /^Implementation-Version: (.+?)\r?$/m.exec(manifest)?.[1]?.trim() || null;
}

async function sha256(file) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function verify(server, compiler) {
  const scratch = await mkdtemp(join(tmpdir(), "mcfpp-toolchain-"));
  try {
    const manifest = await readManifest(server);
    const expected = /^Mcfpp-Compiler-Sha256: ([0-9a-f]{64})\r?$/m.exec(
      manifest,
    )?.[1];
    if (
      !expected ||
      !/^Main-Class: top\.mcfpp\.lsp\.MainKt\r?$/m.test(manifest)
    ) {
      throw new Error(
        "Expected the MCFPP language server with a compiler digest in its manifest.",
      );
    }
    if (
      jar(scratch, ["--list", "--file", server, "datapack/bin.mclib"]) !==
      "datapack/bin.mclib"
    ) {
      throw new Error(
        "Use the full language server JAR, including the standard library index.",
      );
    }
    if ((await sha256(compiler)) !== expected)
      throw new Error(
        "The language server and compiler come from different builds.",
      );
    return { digest: expected, serverVersion: manifestVersion(manifest) };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function sync(server, compiler, sandbox, version) {
  const staging = await mkdtemp(join(directory, ".sync-"));
  try {
    const stagedServer = join(staging, "server.jar");
    const stagedCompiler = join(staging, "compiler.jar");
    const stagedSandbox = join(staging, "sandbox.jar");
    await copyFile(server, stagedServer);
    await copyFile(compiler, stagedCompiler);
    await copyFile(sandbox, stagedSandbox);
    const { digest, serverVersion } = await verify(
      stagedServer,
      stagedCompiler,
    );
    const sandboxVersion = manifestVersion(await readManifest(stagedSandbox));
    const metadata = {
      "mcfpp-cli.jar": { version, sha256: await sha256(stagedCompiler) },
      "mcfpp-language-server.jar": {
        version: serverVersion,
        sha256: await sha256(stagedServer),
      },
      "datapack-sandbox-cli.jar": {
        version: sandboxVersion,
        sha256: await sha256(stagedSandbox),
      },
    };
    const stagedMetadata = join(staging, "bundled-versions.json");
    await writeFile(stagedMetadata, JSON.stringify(metadata, null, 2) + "\n");
    await rename(stagedServer, bundledServer);
    await rename(stagedCompiler, bundledCompiler);
    await rename(stagedSandbox, bundledSandbox);
    await rename(stagedMetadata, bundledVersions);
    return digest;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

try {
  const [mode, ...args] = process.argv.slice(2);
  let digest;
  if (mode === "--verify" && args.length === 0) {
    const sandbox = await stat(
      join(directory, "datapack-sandbox-cli.jar"),
    ).catch(() => undefined);
    if (!sandbox?.isFile() || !sandbox.size) {
      throw new Error(
        "Missing server/datapack-sandbox-cli.jar. Run npm run sync-tools before packaging.",
      );
    }
    digest = (await verify(bundledServer, bundledCompiler)).digest;
  } else if (mode === "--sync" && args.length === 1) {
    const version = checkVersion(args[0]);
    const { server, compiler, sandbox } = versionedPaths(version);
    digest = await sync(server, compiler, sandbox, version);
  } else {
    throw new Error(
      "Usage: node server/toolchain.mjs --sync <mcfpp-version> | --verify",
    );
  }
  console.log(
    `Verified MCFPP language server and CLI (compiler SHA-256 ${digest}).`,
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
