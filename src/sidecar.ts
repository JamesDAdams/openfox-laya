import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { LayaClient } from "./client.js";
import type {
  LayaHealth,
  LayaSidecarOptions,
  LayaSidecarStatus,
} from "./types.js";

const VENV_DIR = "venv";
const CONFIG_FILE = "sidecar.json";
const SERVE_PACKAGE = "laya[serve]";
const READY_TIMEOUT_MS = 240_000;
const READY_POLL_MS = 1_000;

interface PersistedConfig {
  pythonPath?: string;
  installed?: boolean;
  installedAt?: string;
}

type Log = NonNullable<LayaSidecarOptions["log"]>;

function noopLog(): void {
  /* no-op */
}

/** Ask the OS for a free TCP port by binding to 0 and reading it back. */
export async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() =>
          reject(new Error("Could not determine a free port")),
        );
        return;
      }
      const { port } = address;
      server.close(() => resolve(port));
    });
  });
}

function venvPython(dataDir: string): string {
  return process.platform === "win32"
    ? join(dataDir, VENV_DIR, "Scripts", "python.exe")
    : join(dataDir, VENV_DIR, "bin", "python");
}

function venvServe(dataDir: string): string {
  return process.platform === "win32"
    ? join(dataDir, VENV_DIR, "Scripts", "laya-serve.exe")
    : join(dataDir, VENV_DIR, "bin", "laya-serve");
}

/**
 * Owns the `laya-serve` process used by the plugin.
 *
 * Three modes, checked in order:
 * 1. `externalBaseUrl` — never spawns anything, just talks to that URL.
 * 2. `serveCommand` — spawns an already-installed `laya-serve`.
 * 3. Managed — provisions a venv under the plugin data dir (`python -m venv`
 *    + `pip install laya[serve]`), then spawns it on a free port.
 *
 * Provisioning downloads PyTorch and the checkpoints on first use, so it is
 * only ever triggered by an explicit `install()` call or by `ensureRunning()`
 * when `autoInstall` is enabled.
 */
export class LayaSidecar {
  private readonly options: LayaSidecarOptions;
  private readonly log: Log;
  private child: ChildProcess | undefined;
  private status: LayaSidecarStatus = { state: "stopped", managed: true };
  private starting: Promise<LayaSidecarStatus> | undefined;
  private readonly recentLogs: string[] = [];

  constructor(options: LayaSidecarOptions) {
    this.options = options;
    this.log = options.log ?? noopLog;
    this.status = { state: "stopped", managed: !options.externalBaseUrl };
  }

  getStatus(): LayaSidecarStatus {
    return { ...this.status };
  }

  getLogs(): string[] {
    return [...this.recentLogs];
  }

  /** True when the plugin talks to a server it did not spawn. */
  isExternal(): boolean {
    return Boolean(this.options.externalBaseUrl);
  }

  getBaseUrl(): string | undefined {
    if (this.options.externalBaseUrl) return this.options.externalBaseUrl;
    return this.status.baseUrl;
  }

  createClient(): LayaClient {
    const baseUrl = this.getBaseUrl();
    if (!baseUrl) throw new Error("laya-serve is not running");
    return new LayaClient({
      baseUrl,
      ...(this.options.apiKey ? { apiKey: this.options.apiKey } : {}),
    });
  }

  /** Health probe that never throws; `running` is false on any failure. */
  async probe(): Promise<{
    running: boolean;
    health?: LayaHealth;
    error?: string;
  }> {
    const baseUrl = this.getBaseUrl();
    if (!baseUrl) return { running: false, error: "laya-serve is not running" };
    const client = new LayaClient({
      baseUrl,
      ...(this.options.apiKey ? { apiKey: this.options.apiKey } : {}),
    });
    try {
      const health = await client.health({ timeoutMs: 5_000 });
      return { running: true, health };
    } catch (error) {
      return {
        running: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private appendLog(line: string): void {
    this.recentLogs.push(line);
    if (this.recentLogs.length > 200) this.recentLogs.shift();
  }

  private async writeConfig(next: PersistedConfig): Promise<void> {
    await mkdir(this.options.dataDir, { recursive: true });
    await writeFile(
      join(this.options.dataDir, CONFIG_FILE),
      JSON.stringify(next, null, 2),
      "utf8",
    );
  }

  isProvisioned(): boolean {
    return existsSync(venvServe(this.options.dataDir));
  }

  private pythonBinary(): string {
    return this.options.pythonPath ?? process.env["LAYA_PYTHON"] ?? "python3";
  }

  private async runCommand(command: string, args: string[]): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const proc = spawn(command, args, {
        cwd: this.options.dataDir,
        stdio: ["ignore", "pipe", "pipe"],
      });
      proc.stdout?.on("data", (chunk: Buffer) =>
        this.appendLog(chunk.toString()),
      );
      proc.stderr?.on("data", (chunk: Buffer) =>
        this.appendLog(chunk.toString()),
      );
      proc.on("error", reject);
      proc.on("close", (code) => {
        if (code === 0) resolve();
        else
          reject(
            new Error(
              `${command} ${args.join(" ")} exited with code ${code ?? "null"}`,
            ),
          );
      });
    });
  }

  /**
   * Create the venv and install `laya[serve]`. Idempotent: an existing venv is
   * reused, and a successful install is recorded so a restart does not re-run it.
   */
  async install(): Promise<LayaSidecarStatus> {
    if (this.options.externalBaseUrl) {
      throw new Error(
        "Cannot provision laya-serve: an external base URL is configured",
      );
    }
    await mkdir(this.options.dataDir, { recursive: true });
    const python = venvPython(this.options.dataDir);

    if (!existsSync(python)) {
      this.log("info", "Creating the laya venv", {
        dataDir: this.options.dataDir,
      });
      await this.runCommand(this.pythonBinary(), [
        "-m",
        "venv",
        join(this.options.dataDir, VENV_DIR),
      ]);
    }

    if (!this.isProvisioned()) {
      this.log(
        "info",
        "Installing laya[serve] — this downloads PyTorch and the checkpoints",
        {},
      );
      await this.runCommand(python, [
        "-m",
        "pip",
        "install",
        "--upgrade",
        "pip",
      ]);
      await this.runCommand(python, ["-m", "pip", "install", SERVE_PACKAGE]);
    }

    await this.writeConfig({
      pythonPath: python,
      installed: true,
      installedAt: new Date().toISOString(),
    });
    return this.getStatus();
  }

  private buildEnv(port: number): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      LAYA_HOST: "127.0.0.1",
      LAYA_PORT: String(port),
      LAYA_PRELOAD: this.options.preload ? "1" : "0",
    };
    if (this.options.device) env["LAYA_DEVICE"] = this.options.device;
    if (this.options.defaultModel)
      env["LAYA_DEFAULT_MODEL"] = this.options.defaultModel;
    if (this.options.models && this.options.models.length > 0)
      env["LAYA_MODELS"] = this.options.models.join(",");
    if (this.options.apiKey) env["LAYA_API_KEY"] = this.options.apiKey;
    return env;
  }

  private resolveSpawn(): { command: string; args: string[] } {
    if (this.options.serveCommand)
      return { command: this.options.serveCommand, args: [] };
    const serve = venvServe(this.options.dataDir);
    if (existsSync(serve)) return { command: serve, args: [] };
    return {
      command: venvPython(this.options.dataDir),
      args: ["-m", "laya.serve"],
    };
  }

  /** Start the server if it is not already answering `/health`. */
  async ensureRunning(): Promise<LayaSidecarStatus> {
    if (this.options.externalBaseUrl) {
      this.status = {
        state: "running",
        baseUrl: this.options.externalBaseUrl,
        managed: false,
      };
      return this.getStatus();
    }
    if (this.status.state === "running") {
      const probe = await this.probe();
      if (probe.running) return this.getStatus();
      this.status = { state: "stopped", managed: true };
    }
    if (this.starting) return this.starting;

    this.starting = this.start().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  private async start(): Promise<LayaSidecarStatus> {
    if (
      !this.options.externalBaseUrl &&
      !this.isProvisioned() &&
      !this.options.serveCommand
    ) {
      this.status = {
        state: "error",
        managed: true,
        error:
          'laya-serve is not installed yet. Run "Install Laya" in the plugin settings.',
      };
      return this.getStatus();
    }

    const port = await findFreePort();
    const { command, args } = this.resolveSpawn();
    this.status = {
      state: "starting",
      managed: true,
      port,
      baseUrl: `http://127.0.0.1:${port}`,
    };
    this.log("info", "Starting laya-serve", { command, port });

    const child = spawn(command, args, {
      cwd: this.options.dataDir,
      env: this.buildEnv(port),
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child = child;
    child.stdout?.on("data", (chunk: Buffer) =>
      this.appendLog(chunk.toString()),
    );
    child.stderr?.on("data", (chunk: Buffer) =>
      this.appendLog(chunk.toString()),
    );
    child.on("exit", (code, signal) => {
      if (this.child === child) {
        this.child = undefined;
        this.status = {
          state: code === 0 ? "stopped" : "error",
          managed: true,
          ...(code === 0
            ? {}
            : {
                error: `laya-serve exited (code ${code ?? "null"}, signal ${signal ?? "none"})`,
              }),
        };
        this.log(code === 0 ? "info" : "error", "laya-serve exited", {
          code,
          signal,
        });
      }
    });

    const baseUrl = `http://127.0.0.1:${port}`;
    const ready = await this.waitUntilReady(baseUrl);
    if (ready) {
      this.status = {
        state: "running",
        managed: true,
        port,
        baseUrl,
        ...(child.pid ? { pid: child.pid } : {}),
      };
      this.log("info", "laya-serve is ready", { port });
    } else {
      this.status = {
        state: "error",
        managed: true,
        port,
        baseUrl,
        error: `laya-serve did not answer /health within ${READY_TIMEOUT_MS} ms`,
      };
    }
    return this.getStatus();
  }

  private async waitUntilReady(baseUrl: string): Promise<boolean> {
    const client = new LayaClient({
      baseUrl,
      ...(this.options.apiKey ? { apiKey: this.options.apiKey } : {}),
    });
    const deadline = Date.now() + READY_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (!this.child) return false;
      try {
        const health = await client.health({
          timeoutMs: 2_000,
          authenticated: false,
        });
        if (health.status === "ok") return true;
      } catch {
        // not up yet
      }
      await new Promise((resolve) => setTimeout(resolve, READY_POLL_MS));
    }
    return false;
  }

  /** Stop a spawned server. External servers are never touched. */
  async stop(): Promise<LayaSidecarStatus> {
    const child = this.child;
    if (!child) {
      this.status = {
        state: "stopped",
        managed: !this.options.externalBaseUrl,
      };
      return this.getStatus();
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        resolve();
      }, 5_000);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
      child.kill("SIGTERM");
    });
    this.child = undefined;
    this.status = { state: "stopped", managed: !this.options.externalBaseUrl };
    return this.getStatus();
  }
}
