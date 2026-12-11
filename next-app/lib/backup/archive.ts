import "server-only";
// Ghi file .gz / .tar.gz bằng Node thuần (không cần lệnh tar/mysqldump trên máy chủ).

import { createReadStream, createWriteStream } from "node:fs";
import { once } from "node:events";
import { createGzip } from "node:zlib";

export class GzipFileWriter {
  private gzip = createGzip({ level: 6 });
  private out;
  private done: Promise<void>;
  bytesIn = 0;

  constructor(file: string) {
    this.out = createWriteStream(file, { mode: 0o600 });
    this.gzip.pipe(this.out);
    this.done = new Promise((resolve, reject) => {
      this.out.on("finish", () => resolve());
      this.out.on("error", reject);
      this.gzip.on("error", reject);
    });
  }

  async write(chunk: string | Buffer) {
    const buffer = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    this.bytesIn += buffer.length;
    if (!this.gzip.write(buffer)) await once(this.gzip, "drain");
  }

  async close() {
    this.gzip.end();
    await this.done;
  }
}

function octal(value: number, length: number) {
  return value.toString(8).padStart(length - 1, "0") + "\0";
}

function header(name: string, size: number, mtime: Date, type: "0" | "x") {
  const block = Buffer.alloc(512, 0);
  block.write(name.slice(0, 99), 0, 100, "utf8");
  block.write(octal(type === "x" ? 0o644 : 0o644, 8), 100, 8, "ascii");
  block.write(octal(0, 8), 108, 8, "ascii");
  block.write(octal(0, 8), 116, 8, "ascii");
  block.write(octal(size, 12), 124, 12, "ascii");
  block.write(octal(Math.floor(mtime.getTime() / 1000), 12), 136, 12, "ascii");
  block.fill(" ", 148, 156);
  block.write(type, 156, 1, "ascii");
  block.write("ustar\0", 257, 6, "ascii");
  block.write("00", 263, 2, "ascii");
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(octal(sum, 7) + " ", 148, 8, "ascii");
  return block;
}

function paxRecord(key: string, value: string) {
  const body = ` ${key}=${value}\n`;
  let length = Buffer.byteLength(body) + 1;
  while (String(length).length + Buffer.byteLength(body) !== length) length += 1;
  return `${length}${body}`;
}

/** Tạo file .tar.gz; tên dài hoặc có dấu tiếng Việt được ghi bằng header PAX. */
export class TarGzWriter {
  private writer: GzipFileWriter;
  files = 0;

  constructor(file: string) {
    this.writer = new GzipFileWriter(file);
  }

  private async pad(size: number) {
    const rest = size % 512;
    if (rest) await this.writer.write(Buffer.alloc(512 - rest, 0));
  }

  private async entryHeader(name: string, size: number, mtime: Date) {
    const ascii = /^[\x20-\x7e]*$/.test(name);
    if (!ascii || name.length > 99) {
      const pax = Buffer.from(paxRecord("path", name), "utf8");
      await this.writer.write(header(`PaxHeader/${this.files}`, pax.length, mtime, "x"));
      await this.writer.write(pax);
      await this.pad(pax.length);
    }
    const shortName = ascii && name.length <= 99 ? name : `file-${this.files}`;
    await this.writer.write(header(shortName, size, mtime, "0"));
  }

  async addBuffer(name: string, data: Buffer, mtime = new Date()) {
    await this.entryHeader(name, data.length, mtime);
    await this.writer.write(data);
    await this.pad(data.length);
    this.files += 1;
  }

  async addFile(name: string, path: string, size: number, mtime: Date) {
    await this.entryHeader(name, size, mtime);
    let written = 0;
    for await (const chunk of createReadStream(path)) {
      const buffer = chunk as Buffer;
      // File thay đổi trong lúc sao lưu: cắt/đệm cho đúng kích thước đã khai báo.
      const slice = buffer.subarray(0, Math.max(0, size - written));
      written += slice.length;
      if (slice.length) await this.writer.write(slice);
      if (written >= size) break;
    }
    if (written < size) await this.writer.write(Buffer.alloc(size - written, 0));
    await this.pad(size);
    this.files += 1;
  }

  async close() {
    await this.writer.write(Buffer.alloc(1024, 0));
    await this.writer.close();
  }
}
