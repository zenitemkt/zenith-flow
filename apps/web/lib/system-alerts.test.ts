import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { alertTypeOfKey } from "./system-alerts";

// Todo alerta precisa cair num tipo, senão não aparece em "Tipos de alerta" e não dá pra desligar.
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !name.includes(".test.") ? [path] : [];
  });
}

describe("tipos de alerta", () => {
  it("cobrem todas as chaves usadas em raiseSystemAlert", () => {
    const root = join(__dirname, "..");
    const keys = new Set<string>();
    for (const file of [...sourceFiles(join(root, "lib")), ...sourceFiles(join(root, "app"))]) {
      const text = readFileSync(file, "utf8");
      if (!text.includes("raiseSystemAlert")) continue;
      for (const match of text.matchAll(/(?:key|_KEY)\s*[:=]\s*[`"]([a-z0-9-]+:[a-z0-9:-]*)/g)) if (match[1]) keys.add(match[1]);
    }
    expect(keys.size).toBeGreaterThan(10);
    expect([...keys].filter((key) => !alertTypeOfKey(`${key}x`) && !alertTypeOfKey(key))).toEqual([]);
  });
});
