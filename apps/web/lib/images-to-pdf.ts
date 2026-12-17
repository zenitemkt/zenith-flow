import { deflateSync, inflateSync } from "node:zlib";

/**
 * Junta imagens num PDF, uma por página, no tamanho da própria imagem (carrossel em documento do
 * LinkedIn). Sem dependência: JPEG entra como está (DCTDecode); PNG é decodificado com o zlib do
 * Node, a transparência vira fundo branco e a imagem entra como RGB comprimido.
 */

interface PdfImage {
  width: number;
  height: number;
  filter: "DCTDecode" | "FlateDecode";
  colorSpace: "DeviceRGB" | "DeviceGray" | "DeviceCMYK";
  data: Buffer;
}

export class UnsupportedImageError extends Error {}

function jpegInfo(buf: Buffer): PdfImage {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = buf[i + 1]!;
    // SOF0..SOF15, menos DHT (C4), JPG (C8) e DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = buf.readUInt16BE(i + 5);
      const width = buf.readUInt16BE(i + 7);
      const components = buf[i + 9];
      const colorSpace = components === 1 ? "DeviceGray" : components === 4 ? "DeviceCMYK" : "DeviceRGB";
      return { width, height, filter: "DCTDecode", colorSpace, data: buf };
    }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  throw new UnsupportedImageError("JPEG sem cabeçalho de tamanho.");
}

function paeth(a: number, b: number, c: number) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function pngInfo(buf: Buffer): PdfImage {
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;
  const idat: Buffer[] = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("latin1", pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8]!;
      colorType = data[9]!;
      interlace = data[12]!;
    } else if (type === "PLTE") palette = data;
    else if (type === "tRNS") trns = data;
    else if (type === "IDAT") idat.push(data);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  if (!width || !height) throw new UnsupportedImageError("PNG inválido.");
  if (interlace) throw new UnsupportedImageError("PNG entrelaçado não é aceito. Exporte de novo como PNG comum ou JPG.");
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType as 0 | 2 | 3 | 4 | 6];
  if (!channels || ![1, 2, 4, 8, 16].includes(bitDepth)) throw new UnsupportedImageError("PNG em formato pouco comum. Exporte como JPG.");

  const raw = inflateSync(Buffer.concat(idat));
  const stride = Math.ceil((width * channels * bitDepth) / 8);
  const bpp = Math.max(1, (channels * bitDepth) / 8);
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    const out = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? rows[out + x - bpp]! : 0;
      const b = y > 0 ? rows[out - stride + x]! : 0;
      const c = x >= bpp && y > 0 ? rows[out - stride + x - bpp]! : 0;
      const v = raw[src + x]!;
      rows[out + x] = (filter === 0 ? v : filter === 1 ? v + a : filter === 2 ? v + b : filter === 3 ? v + ((a + b) >> 1) : v + paeth(a, b, c)) & 0xff;
    }
  }
  // Amostras em 8 bits por canal (16 bits: byte alto; 1/2/4 bits: desempacota; cinza é escalado para 0-255).
  const pixels = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y++) {
    for (let i = 0; i < width * channels; i++) {
      let v: number;
      if (bitDepth === 8) v = rows[y * stride + i]!;
      else if (bitDepth === 16) v = rows[y * stride + i * 2]!;
      else {
        const bit = i * bitDepth;
        v = (rows[y * stride + (bit >> 3)]! >> (8 - bitDepth - (bit & 7))) & ((1 << bitDepth) - 1);
        if (colorType === 0) v = Math.round((v * 255) / ((1 << bitDepth) - 1));
      }
      pixels[y * width * channels + i] = v;
    }
  }

  const rgb = Buffer.alloc(width * height * 3);
  for (let p = 0; p < width * height; p++) {
    let r: number;
    let g: number;
    let bl: number;
    let alpha = 255;
    if (colorType === 3) {
      const idx = pixels[p]!;
      r = palette?.[idx * 3] ?? 0;
      g = palette?.[idx * 3 + 1] ?? 0;
      bl = palette?.[idx * 3 + 2] ?? 0;
      alpha = trns && idx < trns.length ? trns[idx]! : 255;
    } else if (colorType === 0 || colorType === 4) {
      r = g = bl = pixels[p * channels]!;
      if (colorType === 4) alpha = pixels[p * channels + 1]!;
    } else {
      r = pixels[p * channels]!;
      g = pixels[p * channels + 1]!;
      bl = pixels[p * channels + 2]!;
      if (colorType === 6) alpha = pixels[p * channels + 3]!;
    }
    // Transparência sobre fundo branco.
    rgb[p * 3] = Math.round((r * alpha + 255 * (255 - alpha)) / 255);
    rgb[p * 3 + 1] = Math.round((g * alpha + 255 * (255 - alpha)) / 255);
    rgb[p * 3 + 2] = Math.round((bl * alpha + 255 * (255 - alpha)) / 255);
  }
  return { width, height, filter: "FlateDecode", colorSpace: "DeviceRGB", data: deflateSync(rgb) };
}

export function imageInfo(buf: Buffer): PdfImage {
  if (buf[0] === 0xff && buf[1] === 0xd8) return jpegInfo(buf);
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return pngInfo(buf);
  throw new UnsupportedImageError("O carrossel do LinkedIn aceita imagens JPG ou PNG.");
}

export function imagesToPdf(images: Buffer[], title?: string): Buffer {
  if (!images.length) throw new Error("Nenhuma imagem para o PDF.");
  const parsed = images.map(imageInfo);
  const objects: Buffer[] = [];
  const add = (content: Buffer | string) => {
    objects.push(typeof content === "string" ? Buffer.from(content, "latin1") : content);
    return objects.length;
  };
  // 1 = catálogo, 2 = páginas, 3 = info; o resto vem depois.
  add("");
  add("");
  const safeTitle = (title ?? "").replace(/[^\x20-\x7e]/g, "").replace(/[()\\]/g, "\\$&").slice(0, 120);
  add(`<< /Producer (Zenith Flow)${safeTitle ? ` /Title (${safeTitle})` : ""} >>`);
  const pageIds: number[] = [];
  parsed.forEach((img, index) => {
    // Página no tamanho da imagem, limitada a 1440 pt no lado maior (o LinkedIn reamostra).
    const scale = Math.min(1, 1440 / Math.max(img.width, img.height));
    const w = Math.round(img.width * scale * 100) / 100;
    const h = Math.round(img.height * scale * 100) / 100;
    const imgId = add(
      Buffer.concat([
        Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /${img.colorSpace} /BitsPerComponent 8 /Filter /${img.filter}${img.colorSpace === "DeviceCMYK" ? " /Decode [1 0 1 0 1 0 1 0]" : ""} /Length ${img.data.length} >>\nstream\n`, "latin1"),
        img.data,
        Buffer.from("\nendstream", "latin1"),
      ]),
    );
    const draw = `q ${w} 0 0 ${h} 0 0 cm /Im${index} Do Q`;
    const contentId = add(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im${index} ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>`));
  });
  objects[0] = Buffer.from("<< /Type /Catalog /Pages 2 0 R >>", "latin1");
  objects[1] = Buffer.from(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`, "latin1");

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let offset = chunks[0]!.length;
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(offset);
    const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, "latin1"), body, Buffer.from("\nendobj\n", "latin1")]);
    chunks.push(chunk);
    offset += chunk.length;
  });
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`)].join("");
  chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${offset}\n%%EOF\n`, "latin1"));
  return Buffer.concat(chunks);
}
