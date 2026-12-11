import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runScheduledBackupIfDue } from "@/lib/backup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function safeSecretEqual(provided: string, expected: string) {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Gọi định kỳ từ cron hPanel (vd. mỗi giờ). Chỉ sao lưu khi đã tới lịch đặt trong trang Sao lưu.
export async function GET(request: Request) {
  const secret = String(process.env.CRON_SECRET || "").trim();
  if (!secret || !safeSecretEqual(request.headers.get("authorization") || "", `Bearer ${secret}`)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const result = await runScheduledBackupIfDue();
    return NextResponse.json(result.ran
      ? { ran: true, id: result.manifest.id, status: result.manifest.status }
      : { ran: false, reason: result.reason });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Sao lưu thất bại" }, { status: 500 });
  }
}
