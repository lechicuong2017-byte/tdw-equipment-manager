import { NextResponse } from "next/server";
import { hasModule, requireAccess } from "@/lib/auth";
import { getBatchArchive } from "@/lib/supply-quarter/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ batchId: string }> }) {
  const { access } = await requireAccess();
  if (!hasModule(access, "supplies")) return NextResponse.json({ error: "Không có quyền." }, { status: 403 });
  const { batchId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) return NextResponse.json({ error: "Mã không hợp lệ." }, { status: 400 });
  const archive = await getBatchArchive(batchId).catch(() => null);
  if (!archive) return NextResponse.json({ error: "Không tìm thấy file nén." }, { status: 404 });
  return new Response(new Uint8Array(archive.bytes), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Length": String(archive.bytes.length),
      "Content-Disposition": `attachment; filename="${archive.name}"`,
      "Cache-Control": "no-store",
    },
  });
}
