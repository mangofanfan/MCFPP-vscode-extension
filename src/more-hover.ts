import { MarkdownString } from "vscode";

interface KeywordHelp {
  description: string;
  example?: string;
}

const keywordHelp = new Map<string, KeywordHelp>([
  [
    "var",
    {
      description: "声明变量。初始化时可以推断类型，也可以用冒号显式标注类型。",
      example: "var count: int = 6\nvar next = count + 1",
    },
  ],
  [
    "func",
    {
      description:
        "声明函数。参数名后用冒号标注类型，参数列表后可标注返回类型。",
      example: "func add(a: int, b: int): int {\n    return a + b\n}",
    },
  ],
  [
    "as",
    {
      description: "用于类型转换，也可以在 import 声明中为导入的名称指定别名。",
      example: "import math:add as sum",
    },
  ],
  [
    "namespace",
    {
      description: "在文件开头声明当前文件的命名空间。",
      example: "namespace demo",
    },
  ],
  ["int", { description: "整数类型。" }],
  ["float", { description: "浮点数类型。" }],
  ["bool", { description: "布尔类型，取值为 `true` 或 `false`。" }],
  ["nbt", { description: "表示 Minecraft NBT 数据。" }],
  ["list", { description: "按顺序存储元素的列表，例如 `list<int>`。" }],
  ["dict", { description: "以字符串为键的字典，例如 `dict<int>`。" }],
  ["map", { description: "按键存储和查找值的映射类型。" }],
  [
    "string",
    { description: "字符串类型。双引号字符串支持 `${表达式}` 插值。" },
  ],
  ["text", { description: "Minecraft 文本组件，可以包含颜色和格式。" }],
  [
    "entity",
    { description: "声明实体模板，也可出现在实体类型和实体成员声明中。" },
  ],
  ["selector", { description: "表示 Minecraft 的目标选择器，例如 `@a`。" }],
  [
    "inline",
    {
      description: "声明在调用处展开的内联函数。",
      example: "inline func twice(n: int): int {\n    return n + n\n}",
    },
  ],
  ["override", { description: "在派生类型中重写继承的方法。" }],
]);

export function getMoreHoverMarkdownText(
  word: string,
): MarkdownString | undefined {
  const help = keywordHelp.get(word);
  if (!help) return;
  const markdown = new MarkdownString();
  markdown.appendMarkdown(`**${word}**　${help.description}\n\n`);
  if (help.example) markdown.appendCodeblock(help.example, "mcfpp");
  return markdown.appendMarkdown("\n\n[MCFPP 文档](https://www.mcfpp.top/)");
}
