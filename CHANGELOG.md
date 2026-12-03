# Change Log

All notable changes to the "mcfpp" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [0.5.0]

- Early support for MCFPP version 0.1.0
  - Rewrite the download function of MCFPP executable. Now will download it into the global cache of extension, instead of the `.mcfpp` in workspace
  - Update mcfpp language server version to 0.6.3

---

- 对 MCFPP 0.1.0 版本的早期支持
  - 重新实现了 MCFPP 可执行文件的下载功能，现在将 MCFPP 下载至扩展的全局缓存，而非工作区 `.mcfpp` 目录中
  - 更新 MCFPP 语言服务器版本至 0.6.3

## [0.4.0]

- Support creating a simple MCFPP datapack project template
  - The template includes basic files and directories such as README.md, .gitignore, and .vscode
  - Support automatically downloading the MCFPP compiler from GitHub Releases
    - Warning: Currently, the compiler downloaded from GitHub Releases may be incompatible with the latest language specification. So although the extension has implemented this feature, you still need to build the compiler yourself and use it.
    - Please see [this documentation page for more information](https://mango.js.cn/mcfpp/issues#github-releases-中的最新-mcfpp-编译器版本过低) (Chinese).

---

- 支持创建简单 MCFPP 数据包项目模板
  - 模板包含 README.md .gitignore .vscode 等基础文件、目录
  - 支持从 GitHub Releases 自动下载 MCFPP 编译器
    - 警告：当前，从 GitHub Releases 下载的编译器可能与最新的语言规范存在不兼容，因此虽然扩展已经实现此功能，你仍需要自行构建编译器并使用。
    - 请参见 [此页文档了解更多信息](https://mango.js.cn/mcfpp/issues#github-releases-中的最新-mcfpp-编译器版本过低)（中文）。

## [0.3.0]

- Add basic friendly MCFPP guidance on the extension side, integrated with the language server's hover tips
- Support rendering of function documentation

---

- 在扩展侧添加 MCFPP 的基础友好引导，与语言服务器的悬浮框提示融合
- 支持函数文档的渲染

## [0.2.0]

- Add MCFPP language server support (https://github.com/Alumopper/mcfpp-language-support/)
  - The language server requires Java 21 or above to launch
  - Without the language server enabled, the extension itself only provides basic syntax highlighting
- Technical improvements to this extension

---

- 添加 MCFPP 语言服务器支持（https://github.com/Alumopper/mcfpp-language-support/）
  - 语言服务器需要使用 Java 21 及以上版本启动
  - 如果不启用语言服务器，扩展本身只能提供基础高亮
- 在技术层面优化了此扩展

## [0.1.1]

- Complete README.md and README_CN.md

---

- 完善两份 README 文件（我是笨蛋）

## [0.1.0]

- Initial release

---

- 初始版本
