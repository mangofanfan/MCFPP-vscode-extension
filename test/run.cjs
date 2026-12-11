// Usage after compiling: node test/run.cjs /path/to/Code[.exe] [--project-workflow|--shaders]
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");

async function main() {
  const executable = process.argv[2] || process.env.VSCODE_EXECUTABLE_PATH;
  if (!executable)
    throw new Error(
      "Supply the installed VS Code executable as the first argument.",
    );
  const extension = path.resolve(__dirname, "..");
  const projectWorkflow = process.argv.includes("--project-workflow");
  const shaders = process.argv.includes("--shaders");
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "mcfpp-vscode-"));
  const project = path.join(scratch, "demo");
  const profile = path.join(scratch, "profile");
  const report = path.join(scratch, "result.json");
  console.log("MCFPP extension host workspace:", scratch);
  if (projectWorkflow || shaders) {
    // Start in an empty folder so the test can exercise the New Project entry point.
    await fs.mkdir(project);
  } else {
    const java = process.env.JAVA_HOME
      ? path.join(process.env.JAVA_HOME, "bin", "java")
      : "java";
    execFileSync(
      java,
      ["-jar", path.join(extension, "server", "mcfpp-cli.jar"), "init", "demo"],
      { cwd: scratch, stdio: "inherit" },
    );
    await fs.mkdir(path.join(project, "src/test/mcfpp"), { recursive: true });
    await fs.writeFile(
      path.join(project, "src/main/mcfpp/main.mcfpp"),
      [
        "namespace demo",
        "",
        "/// Double the input value.",
        "func doubleValue(value: int): int {",
        "    return value + value",
        "}",
        "",
        "func main() {",
        "    print(doubleValue(3))",
        "}",
        "",
      ].join("\n"),
    );
    await fs.writeFile(
      path.join(project, "src/test/mcfpp/math.mcfpp"),
      [
        "namespace demo",
        "",
        "import mcfpp.test:*",
        "",
        'const world: TestWorld = { players: [{ name: "MCFPPTest", position: [2, 64, 3] }] }',
        "data TestPlayer { var name: string; var position: list<int> }",
        "data TestWorld { var players: list<TestPlayer> }",
        "@Test(world)",
        "func doublesInput() {",
        "    assertEquals(6, doubleValue(3))",
        "}",
        "",
        '@Disabled("example")',
        "@Test",
        "func skippedExample() {}",
        "",
      ].join("\n"),
    );
  }
  await fs.mkdir(path.join(profile, "User"), { recursive: true });
  await fs.writeFile(
    path.join(profile, "User/settings.json"),
    JSON.stringify({
      "workbench.startupEditor": "none",
      "security.workspace.trust.enabled": false,
      "workbench.quickOpen.closeOnFocusLost": false,
      "window.title": "MCFPP extension host tests " + path.basename(scratch),
      "workbench.tips.enabled": false,
      "update.mode": "none",
      "telemetry.telemetryLevel": "off",
    }),
  );
  const args = [
    "--user-data-dir",
    profile,
    "--extensions-dir",
    path.join(scratch, "extensions"),
    "--disable-updates",
    "--disable-workspace-trust",
    "--skip-welcome",
    "--skip-release-notes",
    "--extensionDevelopmentPath=" + extension,
    "--extensionTestsPath=" +
      path.join(
        __dirname,
        shaders
          ? "shaders.cjs"
          : projectWorkflow
            ? "project-workflow.cjs"
            : "suite.cjs",
      ),
    ...process.argv
      .slice(3)
      .filter((arg) => arg !== "--project-workflow" && arg !== "--shaders"),
    project,
  ];
  const child = spawn(executable, args, {
    stdio: "inherit",
    env: { ...process.env, MCFPP_HOST_RESULT: report },
  });
  let launchError;
  child.once("error", (error) => {
    launchError = error;
  });
  let result;
  try {
    const deadline = Date.now() + 360000;
    let captured;
    while (!result) {
      if (launchError) throw launchError;
      const shot =
        process.env.MCFPP_HOST_CAPTURE &&
        (await fs.readFile(report + ".capture", "utf8").catch(() => undefined));
      if (shot && shot !== captured) {
        if (process.platform !== "win32")
          throw new Error("This workbench screenshot helper requires Windows.");
        const { dir, name, ext } = path.parse(
          path.resolve(process.env.MCFPP_HOST_CAPTURE),
        );
        if (!/^[a-z-]+$/.test(shot))
          throw new Error("Invalid screenshot name: " + shot);
        const image =
          shot === "ready"
            ? path.resolve(process.env.MCFPP_HOST_CAPTURE)
            : path.join(dir, name + "-" + shot + ext);
        execFileSync(
          "powershell.exe",
          [
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            path.join(__dirname, "capture.ps1"),
            "-WindowProcess",
            String(child.pid),
            "-OutputImage",
            image,
          ],
          { windowsHide: true },
        );
        await fs.writeFile(report + ".captured", shot);
        captured = shot;
      }
      try {
        result = JSON.parse(await fs.readFile(report, "utf8"));
      } catch (error) {
        if (error.code !== "ENOENT" && !(error instanceof SyntaxError))
          throw error;
        if (child.exitCode !== null || child.signalCode)
          throw new Error("VS Code exited before reporting its results.");
        if (Date.now() > deadline)
          throw new Error("Timed out waiting for the VS Code extension host.");
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
    }
  } finally {
    if (child.pid && child.exitCode === null && !child.signalCode) {
      if (process.platform === "win32") {
        // Only stop the instance launched with this probe's dedicated profile.
        try {
          execFileSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
            stdio: "ignore",
            windowsHide: true,
          });
        } catch {}
      } else child.kill("SIGTERM");
    }
    child.unref();
  }
  if (result.error) throw new Error(result.error);
  console.log(result.checks.join("\n"));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
