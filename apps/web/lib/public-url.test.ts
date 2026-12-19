import { describe, expect, it } from "vitest";
import { isPrivateIp, isPublicHttpUrl } from "./public-url";

describe("public-url", () => {
  it("reconhece IPs internos", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.0.1", "169.254.169.254", "0.0.0.0", "::1", "fd00::1", "::ffff:127.0.0.1"]) expect(isPrivateIp(ip)).toBe(true);
    for (const ip of ["8.8.8.8", "172.32.0.1", "2001:4860:4860::8888"]) expect(isPrivateIp(ip)).toBe(false);
  });
  it("barra URLs internas sem consultar DNS", async () => {
    for (const u of ["http://localhost/", "http://169.254.169.254/latest", "ftp://exemplo.com", "http://user:pw@8.8.8.8/", "http://[::1]/", "nada"]) expect(await isPublicHttpUrl(u)).toBe(false);
    expect(await isPublicHttpUrl("https://8.8.8.8/")).toBe(true);
  });
});
