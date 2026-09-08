/** 默认 datapack.json 文件内容 */
export function datapackJson(targetPath: string) {
  const datapack: DatapackJson = {
    version: "1.21.4",
    sourcePath: "src",
    description: "Description. U can use JSON text here.",
    namespace: "mcfpp",
    jar: [],
    targetPath,
    noDatapack: false,
    compileArgs: [],
  };
  return JSON.stringify(datapack, null, 2);
}

/** 默认 .vscode/settings.json 文件内容 */
export function vscodeSettingsJson() {
  return JSON.stringify(
    { "mcfpp.compiler.path": ".mcfpp\\mcfpp.jar" },
    null,
    2,
  );
}

/** 默认 .vscode/extensions.json 文件内容 */
export function vscodeExtensionsJson() {
  return JSON.stringify(
    // 关于是否需要添加其他数据包开发扩展，由于目前数据包扩展数量不少，所以暂时不在这里写了
    {
      recommendations: ["MangoFanFanw.mcfpp"],
    },
    null,
    2,
  );
}

/** 默认 src/example.mcfpp 文件内容 */
export function srcExampleMcfpp() {
  return 'func hello() {\n    print("Hello world from MCFPP & VS Code ! ~");\n}';
}
