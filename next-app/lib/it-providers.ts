import { z } from "zod";

// Dùng chung cho trình duyệt và máy chủ.
export type ItProvider = {
  id: string; name: string; tax_code: string; contact: string; note: string; active: boolean; version: number;
  entries: number; services: number; documents: number;
};
/** Cùng tên khi chỉ khác chữ hoa/thường hoặc khoảng trắng; khác dấu là công ty khác. */
export const providerKey = (name: unknown) => String(name ?? "").normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
export const taxKey = (code: unknown) => String(code ?? "").replace(/[^0-9]/g, "");
export const itProviderSchema = z.object({
  id: z.union([z.uuid(), z.literal("")]),
  version: z.number().int(),
  name: z.string().trim().min(1, "Nhập tên nhà cung cấp.").max(200),
  tax_code: z.string().trim().max(20),
  contact: z.string().trim().max(300),
  note: z.string().trim().max(2000),
  active: z.boolean(),
  merge_into: z.union([z.uuid(), z.literal("")]),
});
/** Tên chuẩn trong danh sách: ưu tiên mã số thuế, rồi đến tên. Không có thì giữ tên đọc được. */
export function canonicalProvider(providers: ItProvider[], name: string, tax: string) {
  const code = taxKey(tax);
  return ((code && providers.find((p) => taxKey(p.tax_code) === code)) || providers.find((p) => providerKey(p.name) === providerKey(name)))?.name ?? name;
}
