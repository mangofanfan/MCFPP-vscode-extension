# MCFPP Language Support for VS Code

**EN** | [CN](README_CN.md)

**[MCFPP](https://github.com/MinecraftFunctionPlusPlus/MCFPP)** is an object-oriented high-level programming language dedicated to simplifying Minecraft datapack development.

This project is a VS Code extension that adds language support for MCFPP to VS Code.

This extension is already available on the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=MangoFanFanw.mcfpp).

The extension documentation is available [here](https://mango.js.cn/docs/mcfpp-vscode-extension/start) (Chinese).

## Features

- ✅ Basic syntax highlighting based on TextMate
- ✅ Built-in language server
- ✅ Brief guides for MCFPP language keywords
- ✅ Project template based on command-line compilation
- ❕ More intelligent features

---

1. Basic syntax highlighting

![Basic syntax highlighting](/images/code-highlight.png)

2. Documentation rendering

![Documentation rendering](/images/hover-tip.png)

3. Language keyword guides

![Language keyword guides](/images/inner-keyword-tip.png)

## Notes

The extension bundles a set of MCFPP language toolchains at build time, including the compiler, the language server, and the datapack sandbox. Together, these three take up about 100 MiB of space, which is the main contributor to the distribution size of this extension.

If you need to build locally, you will need to specify or clone the two repositories MCFPP and mcfpp-language-support at the agreed paths, and build their corresponding artifacts. The corresponding build guide is in working as soon as possible.

Also, research is underway on using GitHub Actions to achieve a trustworthy and continuous release process for this extension.
