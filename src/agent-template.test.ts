import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  LAYA_AGENT_ID,
  agentFilePath,
  installLayaAgent,
} from "./agent-template.js";

describe("Laya sub-agent template", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "laya-agent-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("points at the global agents directory by default", () => {
    expect(agentFilePath("global", "/cfg")).toBe(
      join("/cfg", "agents", `${LAYA_AGENT_ID}.agent.md`),
    );
  });

  it("points at the project agents directory in project scope", () => {
    expect(agentFilePath("project", "/cfg", "/proj")).toBe(
      join("/proj", ".openfox", "agents", `${LAYA_AGENT_ID}.agent.md`),
    );
  });

  it("writes a sub-agent definition allowed to call laya_decide", async () => {
    const path = await installLayaAgent("global", dir);
    const content = await readFile(path, "utf8");
    expect(content.startsWith("---")).toBe(true);
    expect(content).toContain(`id: ${LAYA_AGENT_ID}`);
    expect(content).toContain("subagent: true");
    expect(content).toContain("- laya_decide");
    expect(content).toContain("- return_value");
    expect(content).toContain("Gate on `route`");
  });

  it("creates the project agents directory when missing", async () => {
    const path = await installLayaAgent("project", dir, dir);
    expect(path).toBe(
      join(dir, ".openfox", "agents", `${LAYA_AGENT_ID}.agent.md`),
    );
    await expect(readFile(path, "utf8")).resolves.toContain("Laya Decider");
  });
});
