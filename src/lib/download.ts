/**
 * 实现下载文件，主要用途为从 GitHub 下载 MCFPP 编译器。
 */

import * as vscode from "vscode";
import * as fs from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";
import * as path from "node:path";

/**
 * 下载文件的方法。
 *
 * @param url 待下载文件的 URL
 * @param fileName 保存名
 * @param savedDir 保存目录
 * @returns 下载完成的文件路径
 */
export async function downloadFile(
  url: string,
  fileName: string,
  savedDir: string,
): Promise<string> {
  if (!(await fs.stat(savedDir)).isDirectory()) {
    throw new Error(`下载失败：目录 ${savedDir} 未创建。`);
  }
  const dest = path.join(savedDir, fileName);
  const tmp = dest + ".download";

  return vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `下载 ${fileName}`,
      cancellable: true,
    },
    async (progress, token) => {
      const ctrl = new AbortController();
      token.onCancellationRequested(() => ctrl.abort());

      const res = await fetch(url, { signal: ctrl.signal }); // 重定向自动跟随
      if (!res.ok || !res.body) throw new Error(`下载失败: HTTP ${res.status}`);

      const total = Number(res.headers.get("content-length") ?? 0);
      let downloaded = 0,
        lastPct = -1;

      const counter = new Transform({
        transform(chunk: Buffer, _, cb) {
          downloaded += chunk.length;
          if (total > 0) {
            const pct = Math.floor((downloaded / total) * 100);
            if (pct > lastPct) {
              lastPct = pct;
              progress.report({
                increment:
                  pct - (lastPct < 0 ? 0 : lastPct) - (pct - lastPct) || 1,
                message: `${pct}%（${(downloaded / 1048576).toFixed(1)}/${(total / 1048576).toFixed(1)} MB）`,
              });
            }
          } else {
            progress.report({
              message: `${(downloaded / 1048576).toFixed(1)} MB`,
            });
          }
          cb(null, chunk);
        },
      });

      try {
        await pipeline(
          Readable.fromWeb(res.body as any),
          counter,
          createWriteStream(tmp),
        );
        await fs.rename(tmp, dest); // 原子落盘
        return dest;
      } catch (e) {
        await fs.rm(tmp, { force: true }); // 失败清理半成品
        throw e;
      }
    },
  );
}
