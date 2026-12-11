# MCFPP Language Support for VS Code

**EN** | [CN](README_CN.md)

**[MCFPP](https://github.com/MinecraftFunctionPlusPlus/MCFPP)** is an object-oriented high-level programming language dedicated to simplifying Minecraft datapack development.

This project is a VS Code extension that adds language support for MCFPP to VS Code.

Like MCFPP itself, this extension is also in an early stage of development. We aim to make this extension usable by the end of September 2026.

This extension is already available on the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=MangoFanFanw.mcfpp).

The extension documentation is available [here](https://mango.js.cn/mcfpp/vscode-extension/start) (Chinese).

## Features

* MCFPP completion, signature help, documentation, navigation, rename and semantic diagnostics from the shared language server.
* Formatting on save, unused import and declaration diagnostics, and Quick Fixes to remove imports or create missing declarations.
* CLI and Kotlin MNI project templates, dependency synchronization, Build, Dump IR, Test Explorer and source debugging.
* Minecraft command completion, data pack and resource pack navigation, JSON schemas, shader editing, and Datapack Sandbox previews.

---
1. Basic syntax highlighting

![Basic syntax highlighting](/images/code-highlight.png)

2. Documentation rendering

![Documentation rendering](/images/hover-tip.png)

3. Language keyword guides

![Language keyword guides](/images/inner-keyword-tip.png)

## Notes

The extension requires Java 25 or newer. Set `mcfpp.java.executablePath` to choose a Java runtime. Use `editor.formatOnSave` for formatting on save, `mcfpp.format.safeFixes` for Linter fixes before formatting, and `mcfpp.lint.enabled` for live Linter diagnostics.

### Language Server

The language server is located **[here](https://github.com/Alumopper/mcfpp-language-support/)**. This extension ships an `mcfpp-language-server.jar` built from it.

To run from source, build `shadowJar` in the companion language server checkout. In this extension run `npm ci`, `npm run sync-tools`, and `npm run compile`, then press F5.

### Resource pack shaders

Open a pack containing `pack.mcmeta` or the assets directory of an MCFPP project. Vertex, fragment and include files provide GLSL highlighting, diagnostics, completion and Khronos reference documentation. Post effect JSON supports field and resource completion. Minecraft versions 1.21.8, 26.1, 26.2 and 26.3 have offline lookup for vanilla shader resources. To open original sources from a custom game installation, set `mcfpp.shader.minecraftClient` to the matching Minecraft client JAR or game directory.

## AI?

We have found a few traces of AI thinking in this project, along with plenty of human cursing.
