/** 默认 .vscode/settings.json 文件内容 */
export function vscodeSettingsJson() {
  return JSON.stringify(
    { "mcfpp.compiler.path": ".mcfpp-cli\\mcfpp.jar" },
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
