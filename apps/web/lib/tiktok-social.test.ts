import { describe, expect, it } from "vitest";
import { tiktokChunks } from "./tiktok-social";

const MB = 1024 * 1024;
describe("tiktokChunks", () => {
  it("vídeo pequeno vai inteiro", () => {
    expect(tiktokChunks(3 * MB)).toEqual({ chunkSize: 3 * MB, count: 1, ranges: [[0, 3 * MB - 1]] });
  });
  it("última parte absorve o resto", () => {
    const r = tiktokChunks(25 * MB + 7);
    expect(r.count).toBe(2);
    expect(r.ranges[1]).toEqual([10 * MB, 25 * MB + 6]);
  });
  it("cobre todos os bytes sem buraco", () => {
    const size = 123 * MB + 5;
    const { ranges } = tiktokChunks(size);
    expect(ranges[0]![0]).toBe(0);
    expect(ranges.at(-1)![1]).toBe(size - 1);
    for (let i = 1; i < ranges.length; i++) expect(ranges[i]![0]).toBe(ranges[i - 1]![1] + 1);
  });
});
