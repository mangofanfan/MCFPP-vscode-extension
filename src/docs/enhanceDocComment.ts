import { Hover, MarkdownString } from "vscode";
import { parseDocComment } from "./parseDocComment";

export function enhanceDocComment(hover: Hover): Hover {
  const mdString = hover.contents[0] as MarkdownString;
  const pdc = parseDocComment(mdString.value);
  const newMdString = new MarkdownString();
  // 方法签名
  newMdString.appendCodeblock(pdc.source);
  // 文档注释中的其他内容被统一作为 summary
  newMdString.appendMarkdown(`\n---\n${pdc.summary}\n\n---\n`);
  // 参数
  if (pdc.params.length > 0) {
    newMdString.appendMarkdown("### 参数\n\n");
    for (const param of pdc.params)
      newMdString.appendMarkdown(`* \`${param.name}\` : ${param.desc}\n`);
  }
  // 返回值
  if (pdc.returns) {
    newMdString.appendMarkdown("### 返回值\n\n");
    newMdString.appendMarkdown(`${pdc.returns}\n`);
  }
  // 抛出异常
  if (pdc.throws.length > 0) {
    newMdString.appendMarkdown("### 可能抛出\n\n");
    for (const err of pdc.throws) newMdString.appendMarkdown(`* ${err}\n`);
  }
  // 其他信息（see since deprecated version author base）
  if (
    pdc.see ||
    pdc.since ||
    pdc.deprecated ||
    pdc.version ||
    pdc.version ||
    pdc.author ||
    pdc.base
  ) {
    newMdString.appendMarkdown("### 其他信息\n\n");
    if (pdc.see) newMdString.appendMarkdown(`* 参见 ${pdc.see}\n`);
    if (pdc.since) newMdString.appendMarkdown(`* 添加自 **${pdc.since}**\n`);
    if (pdc.deprecated)
      newMdString.appendMarkdown(`* 弃用自 **${pdc.deprecated}**\n`);
    if (pdc.version) newMdString.appendMarkdown(`* 版本 **${pdc.version}**\n`);
    if (pdc.author) newMdString.appendMarkdown(`* 作者 ${pdc.author}\n`);
    if (pdc.base) newMdString.appendMarkdown(`* 继承自 ${pdc.base}\n`);
  }
  hover.contents[0] = newMdString;
  return hover;
}
