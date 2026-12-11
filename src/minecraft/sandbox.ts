import { spawn, ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";

interface Reply {
  id?: string;
  ok: boolean;
  result?: unknown;
  error?: { message?: string };
}
interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

/** A persistent DSB JSONL session, configured once for one Minecraft profile. */
export class Sandbox {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<string, Pending>();
  private readonly ready: Promise<unknown>;
  private sequence = 0;
  private stopped = false;

  constructor(
    java: string,
    jar: string,
    version: string,
    closed: () => void,
    log: (message: string) => void,
  ) {
    this.child = spawn(
      java,
      ["-Xmx384m", "-Dfile.encoding=UTF-8", "-jar", jar, "serve"],
      { windowsHide: true },
    );
    this.child.stderr.on("data", (chunk) => log(chunk.toString()));
    const fail = (message: string) => {
      if (this.stopped) return;
      this.stopped = true;
      for (const p of this.pending.values()) p.reject(new Error(message));
      this.pending.clear();
      this.child.kill();
      closed();
    };
    this.child.on("error", (err) => fail(err.message));
    this.child.on("exit", (code) =>
      fail("Datapack Sandbox exited (" + code + ")."),
    );
    this.child.stdin.on("error", (err) => fail(err.message));
    const output = createInterface({
      input: this.child.stdout,
      crlfDelay: Infinity,
    });
    output.on("line", (line) => {
      let reply: Reply;
      try {
        reply = JSON.parse(line);
      } catch {
        fail("Datapack Sandbox sent an invalid response.");
        return;
      }
      const id = reply.id ?? "hello";
      const request = this.pending.get(id);
      if (!request) return;
      this.pending.delete(id);
      if (reply.ok) request.resolve(reply.result);
      else
        request.reject(
          new Error(reply.error?.message || "Datapack Sandbox request failed."),
        );
    });
    this.ready = this.waitFor("hello")
      .then(async (handshake) => {
        if ((handshake as { protocol?: string })?.protocol !== "dps-jsonl")
          throw new Error("Unsupported Datapack Sandbox protocol.");
        await this.send("createSandbox", { version });
      })
      .catch((err) => {
        fail(String(err));
        throw err;
      });
  }

  private waitFor(id: string): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Datapack Sandbox timed out."));
        this.child.kill();
      }, 15000);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
    });
  }

  private send(method: string, params: object): Promise<unknown> {
    if (this.stopped)
      return Promise.reject(new Error("Datapack Sandbox is stopped."));
    const id = String(++this.sequence);
    const result = this.waitFor(id);
    this.child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    return result;
  }

  async request<T>(method: string, params: object): Promise<T> {
    await this.ready;
    return (await this.send(method, params)) as T;
  }

  dispose() {
    this.child.kill();
  }
}
