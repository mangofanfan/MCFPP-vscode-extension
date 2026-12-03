# MCFPP Language Support for VS Code

**EN** | [CN](README_CN.md)

**[MCFPP](https://github.com/MinecraftFunctionPlusPlus/MCFPP)** is an object-oriented high-level programming language dedicated to simplifying Minecraft datapack development.

This project is a VS Code extension that adds language support for MCFPP to VS Code.

MCFPP 0.1.0 is AVAILABLE now! This extension is now in working to support the latest version of MCFPP.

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

The extension ships an 30 MB MCFPP language server, which results in a large package size. There is currently no workaround for this — sorry for the inconvenience.

After cloning this project, install the dependencies and press F5 to launch the VS Code debug host.

### Basic Highlighting

This project uses `mcfpp.tmLanguage.yaml` as the source file for writing TextMate rules, which is then compiled into `mcfpp.tmLanguage.json` via `js-yaml` for VS Code to read.

After modifying the source file, use the following command to update the output.

```bash
npm run syntaxes
```

### Language Server

The language server is located **[here](https://github.com/Alumopper/mcfpp-language-support/)**. This extension ships an `mcfpp-language-server.jar` built from it.

A Java 25 or newer runtime is required to run the language server.

The extension provides the `mcfpp.java.executablePath` configuration key to specify the Java runtime, and it will also try to locate the Java path from environment variables.

## AI?

We have found a few traces of AI thinking in this project, along with plenty of human cursing.
