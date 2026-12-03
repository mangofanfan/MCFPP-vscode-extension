/** 默认 .vscode/settings.json 文件内容 */
export function vscodeSettingsJson(options: { compilerPath: string }) {
  return JSON.stringify(
    { "mcfpp.compiler.path": options.compilerPath },
    null,
    2,
  );
}

/** 默认 .vscode/extensions.json 文件内容 */
export function vscodeExtensionsJson() {
  return JSON.stringify(
    // 工作区建议的 VSCode 扩展。
    {
      recommendations: ["MangoFanFanw.mcfpp", "tamasfe.even-better-toml"],
    },
    null,
    2,
  );
}
