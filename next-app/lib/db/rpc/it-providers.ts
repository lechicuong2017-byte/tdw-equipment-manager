import "server-only";
// Danh sách nhà cung cấp CNTT. Khoản chi, dịch vụ và chứng từ vẫn lưu tên nhà cung cấp;
// bảng này giữ tên chuẩn + mã số thuế, đổi tên hoặc gộp thì cập nhật luôn các hồ sơ đó.
// Bảng tự tạo và tự lấy các nhà cung cấp đã có trong lần dùng đầu (không cần migration).
import { clean, hasPermission, raise, tx, visible, type RpcHandler, type Tx } from "@/lib/db/rpc/helpers";
import { getPool, query } from "@/lib/db/pool";
import { providerKey, taxKey } from "@/lib/it-providers";

const SOURCES = ["it_cost_entries", "it_services", "it_documents"] as const;
type Row = { id: string; name: string; name_key: string; tax_code: string; contact: string; note: string; active: number; version: number };
type Used = { name: string; tax: string };

const INSERT = "INSERT IGNORE INTO it_providers (id, name, name_key, tax_code) VALUES (?, ?, ?, ?)";
let ready: Promise<void> | null = null;
export function ensureItProviders() {
  ready ??= (async () => {
    await query(getPool(), `CREATE TABLE IF NOT EXISTS it_providers (
      id VARCHAR(36) NOT NULL PRIMARY KEY,
      name VARCHAR(200) NOT NULL,
      name_key VARCHAR(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
      tax_code VARCHAR(20) NOT NULL DEFAULT '',
      contact VARCHAR(300) NOT NULL DEFAULT '',
      note VARCHAR(2000) NOT NULL DEFAULT '',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      version INT NOT NULL DEFAULT 1,
      created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
      updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
      UNIQUE KEY uq_it_provider_name (name_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    const known = new Set((await query<Row>(getPool(), "SELECT name_key FROM it_providers")).map((r) => r.name_key));
    // Chứng từ đứng đầu để lấy được mã số thuế.
    const used = await query<Used>(getPool(), `SELECT provider AS name, issuer_tax_code AS tax FROM it_documents WHERE provider <> '' ORDER BY issuer_tax_code = '', created_at DESC`);
    used.push(...await query<Used>(getPool(), `SELECT provider AS name, '' AS tax FROM it_cost_entries WHERE provider <> '' UNION ALL SELECT provider, '' FROM it_services WHERE provider <> ''`));
    for (const u of used) {
      const key = providerKey(u.name);
      if (!key || known.has(key)) continue;
      known.add(key);
      await query(getPool(), INSERT, [crypto.randomUUID(), clean(u.name).normalize("NFC").replace(/\s+/g, " "), key, clean(u.tax)]);
    }
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

/** Tên chuẩn của nhà cung cấp; tên mới thì thêm vào danh sách. Gọi ensureItProviders() trước khi mở giao dịch. */
export async function canonicalName(t: Tx, input: unknown, tax = "") {
  const name = clean(input).normalize("NFC").replace(/\s+/g, " "), key = providerKey(name), code = clean(tax);
  if (!key) return "";
  await t.exec(INSERT, [crypto.randomUUID(), name, key, code]);
  const row = (await t.one<Row>("SELECT * FROM it_providers WHERE name_key = ?", [key]))!;
  if (code && !row.tax_code) await t.exec("UPDATE it_providers SET tax_code = ? WHERE id = ?", [code, row.id]);
  return row.name;
}

/** Các hồ sơ đang ghi nhà cung cấp này (so theo khóa để không nhầm tên chỉ khác dấu). */
async function usedRows(t: Tx, table: (typeof SOURCES)[number], key: string) {
  const version = table === "it_documents" ? "0 AS version" : "version";
  return (await t.rows<{ id: string; provider: string; version: number }>(`SELECT id, provider, ${version} FROM ${table} WHERE provider <> '' FOR UPDATE`))
    .filter((r) => providerKey(r.provider) === key);
}

export const itProviderRpcs: Record<string, RpcHandler> = {
  async it_provider_list(_args, ctx) {
    if (!hasPermission(ctx, "it_costs.view")) return [];
    await ensureItProviders();
    const [providers, entries, services, documents] = await Promise.all([
      query<Row>(getPool(), "SELECT * FROM it_providers ORDER BY name, id"),
      ...SOURCES.map((s) => query<{ provider: string }>(getPool(), `SELECT provider FROM ${visible(ctx, s)} x WHERE provider <> ''`)),
    ]);
    const count = (rows: unknown[]) => {
      const out = new Map<string, number>();
      for (const r of rows as { provider: string }[]) out.set(providerKey(r.provider), (out.get(providerKey(r.provider)) ?? 0) + 1);
      return out;
    };
    const [e, s, d] = [entries, services, documents].map(count);
    return (providers as Row[]).map((p) => ({
      id: p.id, name: p.name, tax_code: p.tax_code, contact: p.contact, note: p.note, active: Boolean(Number(p.active)), version: Number(p.version),
      entries: e.get(p.name_key) ?? 0, services: s.get(p.name_key) ?? 0, documents: d.get(p.name_key) ?? 0,
    }));
  },

  async save_it_provider({ target_data: d }, ctx) {
    if (!ctx.session.userId || !hasPermission(ctx, "it_costs.settings")) raise("IT_FORBIDDEN");
    await ensureItProviders();
    return tx(ctx, async (t) => {
      const name = clean(d.name).normalize("NFC").replace(/\s+/g, " "), key = providerKey(name), tax = clean(d.tax_code);
      if (!key) raise("IT_INVALID_PROVIDER");
      const all = await t.rows<Row>("SELECT * FROM it_providers FOR UPDATE");
      if (!d.id) {
        if (all.some((p) => p.name_key === key || (tax && taxKey(p.tax_code) === taxKey(tax)))) raise("IT_PROVIDER_EXISTS");
        const id = crypto.randomUUID();
        await t.exec("INSERT INTO it_providers (id, name, name_key, tax_code, contact, note, active) VALUES (?, ?, ?, ?, ?, ?, ?)", [id, name, key, tax, clean(d.contact), clean(d.note), Boolean(d.active)]);
        return id;
      }
      const cur = all.find((p) => p.id === d.id);
      if (!cur || Number(cur.version) !== Number(d.version)) raise("IT_STALE");
      const target = d.merge_into ? all.find((p) => p.id === d.merge_into && p.id !== cur!.id) : undefined;
      if (d.merge_into && !target) raise("IT_NOT_FOUND");
      if (!target && all.some((p) => p.id !== cur!.id && (p.name_key === key || (tax && taxKey(p.tax_code) === taxKey(tax))))) raise("IT_PROVIDER_EXISTS");
      const finalName = target?.name ?? name;
      for (const table of SOURCES)
        for (const row of await usedRows(t, table, cur!.name_key)) {
          if (row.provider === finalName) continue;
          await t.update(table, { provider: finalName, ...(table === "it_documents" ? {} : { version: Number(row.version) + 1, updated_by: ctx.session.userId }) }, { id: row.id });
        }
      if (target) {
        await t.exec("DELETE FROM it_providers WHERE id = ?", [cur!.id]);
        if (!target.tax_code && cur!.tax_code) await t.exec("UPDATE it_providers SET tax_code = ? WHERE id = ?", [cur!.tax_code, target.id]);
        return target.id;
      }
      await t.exec("UPDATE it_providers SET name = ?, name_key = ?, tax_code = ?, contact = ?, note = ?, active = ?, version = version + 1 WHERE id = ?",
        [name, key, tax, clean(d.contact), clean(d.note), Boolean(d.active), cur!.id]);
      return cur!.id;
    });
  },

  async delete_it_provider({ target_id, target_version }, ctx) {
    if (!ctx.session.userId || !hasPermission(ctx, "it_costs.settings")) raise("IT_FORBIDDEN");
    await ensureItProviders();
    return tx(ctx, async (t) => {
      const cur = await t.one<Row>("SELECT * FROM it_providers WHERE id = ? FOR UPDATE", [target_id]);
      if (!cur || Number(cur.version) !== Number(target_version)) raise("IT_STALE");
      for (const table of SOURCES) if ((await usedRows(t, table, cur!.name_key)).length) raise("IT_PROVIDER_USED");
      await t.exec("DELETE FROM it_providers WHERE id = ?", [target_id]);
      return null;
    });
  },
};
