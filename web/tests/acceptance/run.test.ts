// The thin node runner for the web edition's Gherkin scenarios (plan,
// decision 11): the @cucumber/gherkin parser, the step table, and node:test.
// Each scenario is a test; the world is fresh for every one.

import { test } from "node:test";
import assert from "node:assert/strict";
import { AstBuilder, GherkinClassicTokenMatcher, Parser } from "@cucumber/gherkin";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { World } from "./world.ts";
import { steps, type GherkinStep } from "./steps.ts";

const FEATURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../features");

const parser = new Parser(new AstBuilder(() => crypto.randomUUID()), new GherkinClassicTokenMatcher());

interface Scenario {
  name: string;
  tags: string[];
  steps: GherkinStep[];
}

const scenarios_of = (file: string): Scenario[] => {
  const doc = parser.parse(fs.readFileSync(file, "utf8")) as unknown as { feature: { children: readonly unknown[] } };
  const out: Scenario[] = [];
  let background: GherkinStep[] = [];
  for (const child of doc.feature.children as ReadonlyArray<Record<string, { steps?: GherkinStep[]; tags?: Array<{ name: string }>; name?: string }>>) {
    if (child.background) {
      background = child.background.steps ?? [];
      continue;
    }
    const scenario = child.scenario;
    if (!scenario) continue;
    out.push({
      name: scenario.name ?? "",
      tags: (scenario.tags ?? []).map((t) => t.name),
      steps: [...background, ...(scenario.steps ?? [])],
    });
  }
  return out;
};

const run_step = async (world: World, step: GherkinStep): Promise<void> => {
  let fallback: (typeof steps)[number] | null = null;
  for (const def of steps) {
    const match = step.text.match(def.pattern);
    if (!match) continue;
    if (def.keyword === undefined || def.keyword === step.keywordType) {
      await def.run(world, match, step);
      return;
    }
    fallback ??= def;
  }
  if (fallback) {
    const match = step.text.match(fallback.pattern)!;
    await fallback.run(world, match, step);
    return;
  }
  throw new Error(`no step definition for: ${step.text}`);
};

for (const file of fs.readdirSync(FEATURES).filter((f) => f.endsWith(".feature")).sort()) {
  const scenarios = scenarios_of(path.join(FEATURES, file));
  test.describe(path.basename(file, ".feature"), () => {
    for (const scenario of scenarios) {
      test(scenario.name, async () => {
        const world = new World();
        for (const step of scenario.steps) {
          await run_step(world, step);
        }
        assert.ok(true);
      });
    }
  });
}
