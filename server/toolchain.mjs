// Run from any directory using Node and JDK 25 (JAVA_HOME or PATH).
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
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

console.log("Running server/toolchain ...");

const directory = dirname(fileURLToPath(import.meta.url));
const bundledServer = join(directory, "mcfpp-language-server.jar");
const bundledCompiler = join(directory, "mcfpp-cli.jar");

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

async function verify(server, compiler) {
  const scratch = await mkdtemp(join(tmpdir(), "mcfpp-toolchain-"));
  try {
    jar(scratch, ["--extract", "--file", server, "META-INF/MANIFEST.MF"]);
    const manifest = (
      await readFile(join(scratch, "META-INF", "MANIFEST.MF"), "utf8")
    ).replace(/\r?\n /g, "");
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
    const digest = createHash("sha256");
    for await (const chunk of createReadStream(compiler)) digest.update(chunk);
    if (digest.digest("hex") !== expected)
      throw new Error(
        "The language server and compiler come from different builds.",
      );
    return expected;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function sync(server, compiler) {
  const staging = await mkdtemp(join(directory, ".sync-"));
  try {
    const stagedServer = join(staging, "server.jar");
    const stagedCompiler = join(staging, "compiler.jar");
    await copyFile(server, stagedServer);
    await copyFile(compiler, stagedCompiler);
    const digest = await verify(stagedServer, stagedCompiler);
    await rename(stagedServer, bundledServer);
    await rename(stagedCompiler, bundledCompiler);
    return digest;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

try {
  const [mode, ...paths] = process.argv.slice(2);
  let digest;
  if (mode === "--verify" && paths.length === 0) {
    const sandbox = await stat(
      join(directory, "datapack-sandbox-cli.jar"),
    ).catch(() => undefined);
    if (!sandbox?.isFile() || !sandbox.size) {
      throw new Error(
        "Missing server/datapack-sandbox-cli.jar. Run npm run sync-tools before packaging.",
      );
    }
    digest = await verify(bundledServer, bundledCompiler);
  } else if (mode === "--sync" && (paths.length === 0 || paths.length === 2)) {
    const [server, compiler] = paths.length
      ? paths.map((p) => resolve(p))
      : [
          resolve(
            directory,
            "../../mcfpp-language-support/language-server/build/libs/mcfpp-language-server.jar",
          ),
          resolve(directory, "../../MCFPP/build/libs/MCFPP-0.1.0.jar"),
        ];
    digest = await sync(server, compiler);
  } else {
    throw new Error(
      "Usage: node server/toolchain.mjs --sync [language-server.jar compiler.jar] | --verify",
    );
  }
  console.log(
    `Verified MCFPP language server and CLI (compiler SHA-256 ${digest}).`,
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
