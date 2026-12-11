import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { createInterface } from "node:readline";

async function inspect(file: string) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function contains(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return (
    !relative ||
    (relative !== ".." &&
      !relative.startsWith(".." + path.sep) &&
      !path.isAbsolute(relative))
  );
}

async function realLocation(file: string): Promise<string> {
  if (await inspect(file)) return fs.realpath(file);
  const parent = path.dirname(file);
  if (parent === file)
    throw new Error("Deployment volume is unavailable: " + file);
  return path.join(await realLocation(parent), path.basename(file));
}

async function validateTarget(
  destination: string,
  source: string,
  project: string,
): Promise<boolean> {
  const target = await realLocation(destination);
  if (
    contains(source, target) ||
    contains(target, source) ||
    contains(target, project)
  ) {
    throw new Error(
      "Deployment overlaps the project or its built datapack: " + destination,
    );
  }
  const existing = await inspect(destination);
  if (!existing) return false;
  if (
    !existing.isDirectory() ||
    !(await inspect(path.join(destination, "pack.mcmeta")))?.isFile()
  ) {
    throw new Error(
      "Existing destination is not a datapack directory: " + destination,
    );
  }
  return true;
}

/** Stage the complete new pack before moving the old one. Other packs in the world are independent. */
export async function deployBuiltDatapack(
  root: string,
  builtPack: string,
  directory: string,
): Promise<string> {
  if (!directory.trim()) throw new Error("Select a deployment directory.");
  const project = await fs.realpath(root);
  const { parse } = await import("smol-toml");
  const manifest = parse(
    await fs.readFile(path.join(project, "mcfpp.toml"), "utf8"),
  );
  if (manifest.noDatapack === true)
    throw new Error("noDatapack is enabled in mcfpp.toml.");
  const name = manifest.name ?? path.basename(project);
  if (
    typeof name !== "string" ||
    !name ||
    /[/\\<>:"|?*\x00-\x1f]/.test(name) ||
    /[. ]$/.test(name)
  ) {
    throw new Error("Invalid datapack name in mcfpp.toml.");
  }
  const built = path.resolve(project, builtPack);
  const source = await fs.realpath(built);
  if (
    !contains(project, source) ||
    path.basename(built) !== name ||
    !(await fs.lstat(built)).isDirectory() ||
    !(await inspect(path.join(source, "pack.mcmeta")))?.isFile()
  ) {
    throw new Error("Cannot identify the built datapack in " + built);
  }
  const parent = await realLocation(path.resolve(project, directory));
  const destination = path.join(parent, name);
  await validateTarget(destination, source, project);
  await fs.mkdir(parent, { recursive: true });
  const staging = await fs.mkdtemp(path.join(parent, ".mcfpp-deploy-"));
  const next = path.join(staging, "new");
  const backup = path.join(staging, "previous");
  let retainBackup = false;
  try {
    await fs.cp(source, next, {
      recursive: true,
      filter: async (entry) => {
        const stat = await fs.lstat(entry);
        if (!stat.isDirectory() && !stat.isFile())
          throw new Error("Cannot deploy a linked or special file: " + entry);
        return true;
      },
    });
    const replacing = await validateTarget(destination, source, project);
    if (replacing) await fs.rename(destination, backup);
    try {
      await fs.rename(next, destination);
    } catch (error) {
      if (replacing) {
        try {
          await fs.rename(backup, destination);
        } catch {
          retainBackup = true;
          throw new Error(
            "Deployment interrupted. The previous datapack is at " + backup,
            { cause: error },
          );
        }
      }
      throw error;
    }
  } finally {
    if (!retainBackup) await fs.rm(staging, { recursive: true, force: true });
  }
  return destination;
}

async function buildAndDeploy(
  directory: string,
  compiler: string,
  args: string[],
): Promise<number> {
  if (!directory || !compiler)
    throw new Error(
      "Expected deployment directory and MCFPP compiler command.",
    );
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(compiler, args, {
    env,
    stdio: ["inherit", "pipe", "inherit"],
    windowsHide: true,
  });
  let built: string | undefined;
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  lines.on("line", (line) => {
    process.stdout.write(line + "\n");
    if (line.startsWith("Data pack: "))
      built = line.slice("Data pack: ".length);
  });
  const interrupt = () => child.kill("SIGINT");
  const terminate = () => child.kill("SIGTERM");
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", terminate);
  try {
    const code = await new Promise<number>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolve(code ?? 1));
    });
    if (code !== 0) return code;
    if (!built) throw new Error("MCFPP did not report the built datapack.");
    console.log(
      "MCFPP datapack deployed to: " +
        (await deployBuiltDatapack(process.cwd(), built, directory)),
    );
    return 0;
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
    lines.close();
  }
}

if (require.main === module) {
  const [directory, compiler, ...args] = process.argv.slice(2);
  buildAndDeploy(directory, compiler, args)
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error("MCFPP datapack deployment failed: " + error.message);
      process.exitCode = 1;
    });
}
