import { describe, expect, it } from "vitest";
import { videoIssues, facebookReelTooLong } from "./video-rules";

const v = (duration: number, width = 1080, height = 1920) => ({ duration, width, height });

describe("videoIssues", () => {
  it("Reels do Facebook acima de 90 s vira aviso (sai como vídeo normal)", () => {
    const out = videoIssues(v(120), { platforms: ["FACEBOOK"], format: "REEL" });
    expect(out).toEqual([expect.objectContaining({ level: "warn" })]);
    expect(facebookReelTooLong(v(120), "REEL")).toBe(true);
    expect(facebookReelTooLong(v(60), "REEL")).toBe(false);
  });
  it("avisa Shorts acima de 3 min sem bloquear", () => {
    const out = videoIssues(v(200), { platforms: ["YOUTUBE"], format: "REEL" });
    expect(out).toEqual([expect.objectContaining({ level: "warn" })]);
  });
  it("usa o limite da conta do TikTok", () => {
    expect(videoIssues(v(70), { platforms: ["TIKTOK"], format: "REEL", tiktokMaxSec: 60 })[0]?.level).toBe("error");
    expect(videoIssues(v(50), { platforms: ["TIKTOK"], format: "REEL", tiktokMaxSec: 60 })).toEqual([]);
  });
  it("Story de vídeo do Instagram até 60 s", () => {
    expect(videoIssues(v(61), { platforms: ["INSTAGRAM"], format: "STORY" })[0]?.level).toBe("error");
  });
  it("avisa vídeo horizontal em Reels", () => {
    expect(videoIssues(v(30, 1920, 1080), { platforms: ["INSTAGRAM"], format: "REEL" })[0]?.level).toBe("warn");
  });
});
