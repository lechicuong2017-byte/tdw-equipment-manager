import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { requireAccess } from "@/lib/auth";
import { backupFilePath } from "@/lib/backup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string; file: string }> }) {
  const { access } = await requireAccess();
  if (!access.roles.includes("admin")) return NextResponse.json({ error: "Chỉ quản trị viên được tải bản sao lưu." }, { status: 403 });
  const { id, file } = await params;
  const found = await backupFilePath(id, file);
  if (!found) return NextResponse.json({ error: "Không tìm thấy file sao lưu." }, { status: 404 });
  const stream = Readable.toWeb(createReadStream(found.full)) as ReadableStream;
  return new Response(stream, {
    headers: {
      "Content-Type": "application/gzip",
      "Content-Length": String(found.entry.bytes),
      "Content-Disposition": `attachment; filename="tdw-${id}-${found.entry.file}"`,
      "Cache-Control": "no-store",
    },
  });
}
