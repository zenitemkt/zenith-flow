import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { imageInfo, imagesToPdf, UnsupportedImageError } from "./images-to-pdf";

function crc32(buf: Buffer) {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
/** PNG RGBA 2x2: vermelho opaco, transparente, verde opaco, azul opaco (filtro "Sub" na 2ª linha). */
function png() {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(2, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.from([0, 255, 0, 0, 255, 0, 0, 0, 0, 1, 0, 255, 0, 255, 0, 1, 0, 0]);
  // 2ª linha com filtro Sub: pixel 2 = azul (0,0,255,255) - verde (0,255,0,255) = (0,1,255,0) em mod 256.
  raw[9] = 1;
  raw.set([0, 255, 0, 255, 0, 1, 255, 0], 10);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
/** JPEG mínimo: SOI + APP0 + SOF0 de 640x480 com 3 componentes (o PDF só precisa do tamanho). */
function jpeg() {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xd9]);
}

describe("imagesToPdf", () => {
  it("lê tamanho do JPEG", () => {
    expect(imageInfo(jpeg())).toMatchObject({ width: 640, height: 480, filter: "DCTDecode", colorSpace: "DeviceRGB" });
  });
  it("decodifica PNG com transparência sobre branco e filtro Sub", async () => {
    const info = imageInfo(png());
    const { inflateSync } = await import("node:zlib");
    expect([...inflateSync(info.data)]).toEqual([255, 0, 0, 255, 255, 255, 0, 255, 0, 0, 0, 255]);
  });
  it("gera um PDF com uma página por imagem", () => {
    const pdf = imagesToPdf([jpeg(), png()], "Carrossel (teste)").toString("latin1");
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toContain("/Count 2");
    expect(pdf).toContain("/Title (Carrossel \\(teste\\))");
    expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);
  });
  it("recusa WEBP", () => {
    expect(() => imageInfo(Buffer.from("RIFF0000WEBPVP8 ", "latin1"))).toThrow(UnsupportedImageError);
  });
});
