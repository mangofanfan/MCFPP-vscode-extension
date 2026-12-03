import * as path from "node:path";
import { readFile, stat } from "node:fs/promises";

export interface VanillaPackDependency {
  id: string;
  kind: "datapack" | "resourcepack";
  path: string;
  bundle: boolean;
}

export interface ProjectModel {
  schema: number;
  root: string;
  name: string;
  namespace: string;
  sourcePath: string;
  targetPath: string;
  dataPath: string;
  assetsPath: string;
  entrypoints: Record<string, string>;
  packs?: VanillaPackDependency[];
  datapackPath: string;
  resourcepackPath: string;
}

export async function loadModel(
  root: string,
  checkManifest: boolean,
): Promise<ProjectModel | undefined> {
  const file = path.join(root, ".mcfpp", "ide-model.json");
  try {
    if (checkManifest) {
      const [cached, manifest, packages] = await Promise.all([
        stat(file),
        stat(path.join(root, "mcfpp.toml")),
        stat(path.join(root, "mcfpp-packages.json")).catch(() => undefined),
      ]);
      if (cached.mtimeMs < Math.max(manifest.mtimeMs, packages?.mtimeMs ?? 0))
        return undefined;
    }
    const model = JSON.parse(await readFile(file, "utf8"));
    const directories = [
      "sourcePath",
      "targetPath",
      "dataPath",
      "assetsPath",
      "datapackPath",
      "resourcepackPath",
    ];
    if (
      model.schema === 1 &&
      path.relative(model.root, root) === "" &&
      typeof model.name === "string" &&
      typeof model.namespace === "string" &&
      model.entrypoints &&
      typeof model.entrypoints === "object" &&
      directories.every(
        (key) => typeof model[key] === "string" && path.isAbsolute(model[key]),
      )
    )
      return model;
  } catch {
    /* A new or relocated project needs synchronization. */
  }
  return undefined;
}
