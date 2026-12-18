import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LayaSidecar, findFreePort } from "./sidecar.js";

describe("findFreePort", () => {
  it("returns a usable port", async () => {
    const port = await findFreePort();
    expect(port).toBeGreaterThan(1024);
    expect(port).toBeLessThan(65536);
  });
});

describe("LayaSidecar", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "laya-sidecar-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("starts stopped and reports the managed mode", () => {
    const sidecar = new LayaSidecar({ dataDir: dir });
    expect(sidecar.getStatus()).toMatchObject({
      state: "stopped",
      managed: true,
    });
    expect(sidecar.isExternal()).toBe(false);
  });

  it("never provisions when an external URL is configured", async () => {
    const sidecar = new LayaSidecar({
      dataDir: dir,
      externalBaseUrl: "http://127.0.0.1:9999",
    });
    expect(sidecar.isExternal()).toBe(true);
    const status = await sidecar.ensureRunning();
    expect(status).toMatchObject({
      state: "running",
      managed: false,
      baseUrl: "http://127.0.0.1:9999",
    });
    expect(sidecar.isProvisioned()).toBe(false);
  });

  it("refuses to install in external mode", async () => {
    const sidecar = new LayaSidecar({
      dataDir: dir,
      externalBaseUrl: "http://x",
    });
    await expect(sidecar.install()).rejects.toThrow(/external base URL/);
  });

  it("reports a clear error when the runtime is not installed", async () => {
    const sidecar = new LayaSidecar({ dataDir: dir });
    const status = await sidecar.ensureRunning();
    expect(status.state).toBe("error");
    expect(status.error).toMatch(/not installed yet/);
  });

  it("detects an installed runtime by its venv executable", async () => {
    const sidecar = new LayaSidecar({ dataDir: dir });
    expect(sidecar.isProvisioned()).toBe(false);
    const binDir = join(
      dir,
      "venv",
      process.platform === "win32" ? "Scripts" : "bin",
    );
    await mkdir(binDir, { recursive: true });
    await writeFile(
      join(
        binDir,
        process.platform === "win32" ? "laya-serve.exe" : "laya-serve",
      ),
      "",
      "utf8",
    );
    expect(sidecar.isProvisioned()).toBe(true);
  });

  it("probes without throwing when nothing is running", async () => {
    const sidecar = new LayaSidecar({ dataDir: dir });
    const probe = await sidecar.probe();
    expect(probe.running).toBe(false);
  });

  it("stops cleanly when no process was spawned", async () => {
    const sidecar = new LayaSidecar({ dataDir: dir });
    const status = await sidecar.stop();
    expect(status.state).toBe("stopped");
  });

  it("builds a client only once a base URL exists", async () => {
    const sidecar = new LayaSidecar({ dataDir: dir });
    expect(() => sidecar.createClient()).toThrow(/not running/);
    const external = new LayaSidecar({
      dataDir: dir,
      externalBaseUrl: "http://127.0.0.1:9999",
    });
    expect(external.createClient().getBaseUrl()).toBe("http://127.0.0.1:9999");
  });
});
