// Đọc hóa đơn GTGT điện tử của dịch vụ CNTT theo VỊ TRÍ chữ trên trang (không phụ thuộc mẫu của
// từng nhà phát hành: Mắt Bão, P.A, VNPT, Viettel, MISA...). Chạy hoàn toàn trong trình duyệt.
// Nguyên tắc: không đoán. Trường không thấy trên hóa đơn thì để trống và nêu trong `missing`.
import { emptyItLine, type ItLine } from "./it-costs";
import { parseItMoney, type ItTextItem, type ItTextSource } from "./it-cost-documents";

export type ItInvoiceLine = ItLine & {
  /** Có thời hạn sử dụng, cần theo dõi gia hạn. false = chi một lần. */
  recurring: boolean;
  /** Số tháng ghi trên hóa đơn ("12 tháng", "1 năm", đơn vị tính Năm × số lượng); 0 = không ghi. */
  months: number;
  category_code: string;
};
export type ItInvoice = {
  provider: string;
  issuer_tax_code: string;
  number: string;
  series: string;
  issued_on: string;
  reference: string;
  total_amount: number | null;
  lines: ItInvoiceLine[];
  /** Tên các trường không đọc được, để người dùng nhập. */
  missing: string[];
  warnings: string[];
};

export const foldVi = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D");

type Cell = { text: string; x: number; x2: number };
type Row = { y: number; h: number; cells: Cell[]; text: string };

/** Gom chữ thành dòng rồi thành ô: khe hẹp thì nối liền, khe vừa là dấu cách, khe rộng là ô mới. */
export function layoutRows(items: ItTextItem[]): Row[] {
  const lines: { y: number; h: number; items: ItTextItem[] }[] = [];
  for (const item of items.filter((i) => i.s.trim()).sort((a, b) => a.y - b.y)) {
    const line = lines.find((l) => Math.abs(l.y - item.y) < Math.max(3, item.h * 0.28));
    if (line) line.items.push(item);
    else lines.push({ y: item.y, h: item.h, items: [item] });
  }
  return lines.map(({ y, h, items: list }) => {
    const cells: Cell[] = [];
    for (const i of list.sort((a, b) => a.x - b.x)) {
      const last = cells[cells.length - 1], gap = last ? i.x - last.x2 : Infinity, em = i.h || h || 10;
      if (gap > em * 0.75) cells.push({ text: i.s.trim(), x: i.x, x2: i.x + i.w });
      else {
        last!.text += (gap > em * 0.11 || /\s$/.test(last!.text) || /^\s/.test(i.s) ? " " : "") + i.s.trim();
        last!.x2 = Math.max(last!.x2, i.x + i.w);
      }
    }
    return { y, h, cells, text: cells.map((c) => c.text).join(" ").replace(/\s+/g, " ").normalize("NFC") };
  });
}

function isoDate(day: string, month: string, year: string) {
  const v = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`, d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : "";
}
/** Ngày hết hạn của kỳ N tháng tính từ ngày bắt đầu (08/04/2026 + 12 tháng → 07/04/2027). */
export function addMonthsMinusDay(start: string, months: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !(months > 0)) return "";
  const [y, m, d] = start.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastDay)));
  // 31/01 + 1 tháng → 28/02 là ngày cuối kỳ, không lùi thêm.
  if (d <= lastDay) end.setUTCDate(end.getUTCDate() - 1);
  return end.toISOString().slice(0, 10);
}
export function nextDay(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

const DATE = "(\\d{1,2})\\s*[/.-]\\s*(\\d{1,2})\\s*[/.-]\\s*(20\\d{2})";
export function periodOf(description: string) {
  const f = foldVi(description).replace(/\s+/g, " ");
  const both = f.match(new RegExp(`${DATE}\\s*(?:-|–|den)?\\s*(?:den|het|ngay|\\s)*\\s*${DATE}`, "i"));
  if (both) return { starts_on: isoDate(both[1], both[2], both[3]), expires_on: isoDate(both[4], both[5], both[6]) };
  const end = f.match(new RegExp(`(?:den het|het han|den)\\s*(?:ngay)?\\s*:?\\s*${DATE}`, "i"));
  return { starts_on: "", expires_on: end ? isoDate(end[1], end[2], end[3]) : "" };
}
export function monthsOf(description: string, unit: string, quantity: number) {
  const f = foldVi(description).replace(/\s+/g, " ");
  const year = f.match(/(?:^|[^\d/.])(\d{1,2})\s*-?\s*(?:nam|years?)\b(?!\s*20\d{2})/i);
  if (year && Number(year[1]) >= 1 && Number(year[1]) <= 20) return Number(year[1]) * 12;
  const month = f.match(/(?:^|[^\d/.])(\d{1,3})\s*-?\s*(?:thang|months?)\b(?!\s*\d)/i);
  if (month && Number(month[1]) >= 1 && Number(month[1]) <= 240) return Number(month[1]);
  const u = foldVi(unit).trim().toLowerCase();
  if (Number.isInteger(quantity) && quantity <= 120) {
    if (u === "nam") return quantity * 12;
    if (u === "thang") return quantity;
  }
  return 0;
}
export function categoryOf(description: string) {
  const f = foldVi(description).toLowerCase();
  if (/\bssl\b|chung thu so/.test(f)) return "ssl";
  if (/email|thu dien tu|mail server/.test(f)) return "email";
  if (/lap trinh|phan mem|software|ban quyen|license|office|windows server|xu ly loi|sua loi|\bdata\b|\bpm\b/.test(f)
    && !/hosting/.test(f)) return "software";
  if (/hosting|\bhost\b/.test(f)) return "hosting";
  if (/ten mien|domain/.test(f)) return "domain";
  if (/metronet|\bmw\d{4,}/.test(f)) return "metronet";
  if (/\bvps\b|may chu|cloud server|\bserver\b/.test(f)) return "server";
  if (/internet|cap quang|fiber|ftth|tra truoc|leased line/.test(f)) return "fiber";
  return "other";
}
export function identifierOf(description: string) {
  const code = description.match(/\bMW\d{4,}\b/i);
  if (code) return code[0].toUpperCase();
  const domain = description.match(/\b((?!(?:com|net|org|edu|gov)\.)[a-z0-9-]{2,}(?:\.[a-z0-9-]+)*\.(?:vn|com|net|org|info|io))\b/i);
  if (domain) return domain[1].toLowerCase();
  const prepaid = foldVi(description).match(/tra truoc\s+([A-Za-z0-9_.-]{4,})\s+\d+\s*thang/i);
  return prepaid ? prepaid[1] : "";
}
const PREFIX: Record<string, string> = { metronet: "Metronet", fiber: "Internet cáp quang" };
/** Tên gọi ngắn để theo dõi qua các năm: bỏ thời hạn, ngày, số hợp đồng và các từ "gia hạn / duy trì". */
export function serviceNameOf(description: string, category: string, identifier: string) {
  if (identifier && PREFIX[category]) return `${PREFIX[category]} ${identifier}`;
  if (category === "domain") {
    if (identifier) return `Tên miền ${identifier}`;
    const tld = description.match(/\.(?:com|net|org)?\.?vn\b|\.com\b|\.net\b/i);
    return `Tên miền${tld ? ` ${tld[0].toLowerCase()}` : ""}`;
  }
  let s = description.normalize("NFC")
    .replace(/\((?:thanh toán\s*)?theo hợp đồng[^)]*\)/gi, " ")
    .replace(/theo hợp đồng.*$/i, " ")
    .replace(/,?\s*(?:tính\s*)?từ\s*(?:ngày)?\s*\d{1,2}\/.*$/i, " ")
    .replace(/\(?\s*\b\d{1,3}\s*-?\s*(?:tháng|năm)(?![\p{L}])\s*\)?/giu, " ")
    .replace(/^(?:\s*(?:phí|dịch vụ|duy trì|gia hạn|trả trước|cước)(?![\p{L}]))+/iu, " ")
    .replace(/\s*[|,–-]\s*$/, "").replace(/\s+/g, " ").trim().replace(/\s*[|,–-]\s*$/, "").trim();
  if (s && s === s.toUpperCase()) s = s.toLowerCase().replace(/\b(ssl|v\d+|vps)\b/g, (m) => m.toUpperCase());
  return (s ? s[0].toUpperCase() + s.slice(1) : description).slice(0, 200);
}
/** Khóa so khớp tên dịch vụ, không phân biệt hoa thường / dấu / khoảng trắng. */
export const nameKey = (s: string) => foldVi(s).toLowerCase().replace(/[^a-z0-9]+/g, "");

const moneyCell = (s: string) => parseItMoney(s.replace(/\s/g, ""));
const isRate = (s: string) => /^(?:\d{1,2}\s*%?|KCT|KKKNT|KHAC|\\|-)$/i.test(foldVi(s).trim());

type RawLine = { description: string; unit: string; quantity: number; unit_price: number | null; before: number; tax: number; after: number; rate: number | null; ref: string; key: string };

function readTable(rows: Row[], page: number, ref: string): RawLine[] {
  // Dòng đánh số cột "1 2 3 4 5 6=4x5" có trong mọi mẫu hóa đơn GTGT và nằm ngay trên dòng hàng đầu tiên.
  const index = rows.findIndex((r) => /^1 2 3 4 5 6\b/.test(r.text));
  const header = index >= 0 ? index : rows.findIndex((r) => /ten hang hoa/i.test(foldVi(r.text)));
  if (header < 0) return [];
  let end = rows.findIndex((r, i) => i > header && /^(?:cong tien|tong cong|tong tien|thue suat|so tien viet|thu ho cac)/i.test(foldVi(r.text)));
  if (end < 0) end = rows.length;
  const body = rows.slice(header + 1, end);
  type Anchor = { at: number; row: Row; desc: Cell[]; unit: Cell | null; nums: Cell[] };
  const anchors: Anchor[] = [];
  body.forEach((row, at) => {
    const cells = [...row.cells];
    if (!cells.length) return;
    // "1 Dịch vụ..." có thể dính số thứ tự vào ô nội dung khi cột STT hẹp.
    const lead = cells[0].text.match(/^(\d{1,3})\s+(\D.*)$/);
    if (/^\d{1,3}$/.test(cells[0].text)) cells.shift();
    else if (lead) cells[0] = { ...cells[0], text: lead[2] };
    else return;
    let first = cells.length;
    while (first > 0 && (moneyCell(cells[first - 1].text) !== null || isRate(cells[first - 1].text))) first--;
    const nums = cells.slice(first);
    if (nums.filter((c) => moneyCell(c.text) !== null).length < 2) return;
    const words = cells.slice(0, first);
    // Đơn vị tính là ô chữ sát cột số lượng; chỉ có một ô chữ thì đó là nội dung nếu nằm sát lề trái.
    let unit: Cell | null = null;
    if (words.length >= 2) unit = words.pop()!;
    else if (words.length === 1 && words[0].text.length <= 12 && nums[0].x - words[0].x2 < words[0].x - row.cells[0].x2) unit = words.pop()!;
    anchors.push({ at, row, desc: words, unit, nums });
  });
  if (!anchors.length) return [];
  const unitLeft = Math.min(...anchors.filter((a) => a.unit).map((a) => a.unit!.x), ...anchors.map((a) => a.nums[0].x));
  const parts = anchors.map((a) => a.desc.map((c) => ({ y: a.row.y, text: c.text })));
  const rest = body.map((row, at) => ({ row, at })).filter(({ at }) => !anchors.some((a) => a.at === at));
  const descLeft = Math.min(...anchors.flatMap((a) => a.desc.map((c) => c.x)), ...rest.flatMap(({ row }) => row.cells.map((c) => c.x)));
  const descCells = (row: Row) => row.cells.filter((c) => c.x < unitLeft - 2 && c.x < descLeft + (unitLeft - descLeft) * 0.6);
  // Dòng số không kèm nội dung, hoặc có nội dung phía trên dòng số đầu tiên → ô căn giữa theo
  // chiều dọc (lấy dòng số gần nhất); ngược lại là căn trên (thuộc dòng số ngay phía trên).
  const centered = anchors.some((a) => !a.desc.length) || rest.some(({ row, at }) => at < anchors[0].at && descCells(row).length > 0);
  for (const { row, at } of rest) {
    const cells = descCells(row);
    if (!cells.length) continue;
    let target = 0;
    if (centered && !/^\s*theo hop dong/i.test(foldVi(cells[0].text)))
      anchors.forEach((a, i) => { if (Math.abs(a.row.y - row.y) < Math.abs(anchors[target].row.y - row.y)) target = i; });
    else anchors.forEach((a, i) => { if (a.at < at) target = i; });
    parts[target].push(...cells.map((c) => ({ y: row.y, text: c.text })));
  }
  return anchors.map((a, i) => {
    const values = a.nums.map((c) => c.text);
    let quantity = 1;
    if (values.length >= 3 || !a.unit) {
      const q = values[0].replace(/\s/g, "").replace(",", ".");
      if (/^\d{1,5}(?:\.\d{1,2})?$/.test(q) && Number(q) > 0) { quantity = Number(q); values.shift(); }
    }
    const money = values.map(moneyCell);
    const unit_price = money[0] ?? null;
    let before = money[1] ?? money[0] ?? NaN, tax = NaN, after = NaN, rate: number | null = null;
    if (values.length >= 4) {
      const [b, t, total] = [money[1], money[money.length - 2], money[money.length - 1]];
      if (b !== null && t !== null && total !== null && Math.abs(b + t - total) <= 1) { before = b; tax = t; after = total; }
    } else if (values.length === 3 && isRate(values[2])) {
      before = money[1] ?? NaN;
      rate = /\d/.test(values[2]) ? Number(values[2].replace(/\D/g, "")) : 0;
    }
    return {
      description: parts[i].sort((p, q) => p.y - q.y).map((p) => p.text).join(" ").replace(/\s+/g, " ").normalize("NFC").trim().slice(0, 2000),
      unit: (a.unit?.text || "").slice(0, 50), quantity, unit_price, before, tax, after, rate,
      ref: `${ref} · dòng ${i + 1}`, key: `inv-p${page}-${i + 1}`,
    };
  });
}

const amounts = (text: string) => (text.match(/\d[\d.,]*/g) || []).filter((s) => !/^\d{1,2}$/.test(s) || s === "0").map(parseItMoney).filter((n): n is number => n !== null);
const squeeze = (text: string) => text.replace(/(\d)\s*([.,])\s*(?=\d{3}(?!\d))/g, "$1$2");

export function parseItInvoice(sources: ItTextSource[]): ItInvoice {
  const pages = sources.map((s) => ({ ref: s.ref, rows: layoutRows(s.items || []) }));
  const rows = pages.flatMap((p) => p.rows), lines = rows.map((r) => r.text), plain = lines.map(foldVi);
  // Đơn vị cung cấp phần mềm hóa đơn điện tử không phải người bán.
  const vendor = (f: string) => /cung cap (?:dich vu|giai phap)|phat hanh boi|giai phap hoa don/i.test(f);
  let buyer = plain.findIndex((f) => /(?:ten )?nguoi mua|ten don vi/i.test(f) && !vendor(f));
  if (buyer < 0) buyer = plain.length;

  let provider = "";
  for (let i = 0; i < buyer && !provider; i++) {
    if (vendor(plain[i])) continue;
    const m = plain[i].match(/(?:don vi ban(?: hang)?|ten nguoi ban|nguoi ban hang)\s*(?:\([^)]*\))?\s*:\s*/i);
    if (m) provider = lines[i].slice(m.index! + m[0].length).trim();
  }
  for (let i = 0; i < buyer && !provider; i++) {
    if (vendor(plain[i])) continue;
    const cell = rows[i].cells.find((c) => /^(?:tong cong ty|cong ty|vien thong|tap doan|doanh nghiep|chi nhanh|trung tam)\b/i.test(foldVi(c.text)));
    if (cell) provider = cell.text.normalize("NFC");
  }

  let issuer_tax_code = "";
  for (let i = 0; i < buyer && !issuer_tax_code; i++) {
    if (vendor(plain[i])) continue;
    const m = plain[i].match(/(?:ma so thue|\bMST)\s*(?:\([^)]*\))?\s*:?\s*(\d(?:[\s-]*\d){9,12})/i);
    const digits = m?.[1].replace(/\D/g, "") || "";
    if (digits.length === 10 || digits.length === 13) issuer_tax_code = digits.length === 13 ? `${digits.slice(0, 10)}-${digits.slice(10)}` : digits;
  }

  let series = "", number = "", issued_on = "";
  for (const f of plain) {
    if (!series) {
      const m = f.match(/ky hieu\s*(?:\([^)]*\))?\s*:?\s*([1-6]?\s*[CK]\s*\d\s*\d\s*[A-Z](?:\s*[A-Z0-9]){2})\b/i);
      if (m) series = m[1].replace(/\s/g, "").toUpperCase();
    }
    if (!number) {
      const m = f.match(/(?:^|\s)So\s*(?:\(\s*No\.?\s*\))?\s*:\s*(\d{1,8})(?!\d)/i);
      if (m) number = m[1];
    }
    if (!issued_on) {
      const m = f.match(/Ngay\s*(?:\([^)]*\))?\s*(\d{1,2})\s*thang\s*(?:\([^)]*\))?\s*(\d{1,2})\s*nam\s*(?:\([^)]*\))?\s*(20\d{2})/i);
      if (m) issued_on = isoDate(m[1], m[2], m[3]);
    }
  }

  // Số tiền tổng nằm cuối dòng tương ứng (mẫu có cột thuế: trước thuế · VAT · sau thuế).
  let total: number | null = null, invoiceTax: number | null = null, invoiceBefore: number | null = null;
  plain.forEach((raw) => {
    const f = squeeze(raw), after = (label: RegExp) => { const m = f.match(label); return m ? amounts(f.slice(m.index! + m[0].length)) : []; };
    if (total === null) total = after(/^.*?tong (?:cong )?tien thanh toan\s*(?:\([^)]*\))?\s*:?/i).at(-1) ?? null;
    if (invoiceBefore === null) invoiceBefore = after(/^\s*cong tien hang[^:]*:?/i)[0] ?? null;
    if (invoiceTax === null && !/^tong tien (?:chiu|khong)/i.test(f)) invoiceTax = after(/tien thue GTGT\s*(?:\([^)]*\))?\s*:/i).at(-1) ?? null;
  });

  const raw = pages.flatMap((p, i) => readTable(p.rows, i + 1, p.ref));
  // Thuế ghi chung cả hóa đơn: chia theo thuế suất rồi dồn phần lẻ vào dòng cuối để khớp tổng.
  const known = raw.every((l) => Number.isFinite(l.after));
  if (raw.length && !known) {
    const sum = raw.reduce((n, l) => n + l.before, 0);
    const tax = invoiceTax ?? (total !== null && Math.abs(total - sum) <= 1 ? 0 : total !== null && total > sum ? total - sum : null);
    if (tax !== null && Number.isFinite(sum) && (total === null || Math.abs(sum + tax - total) <= 1)) {
      let left = tax;
      raw.forEach((l, i) => {
        const share = i === raw.length - 1 ? left : l.rate !== null ? Math.round((l.before * l.rate) / 100) : sum ? Math.round((tax * l.before) / sum) : 0;
        l.tax = share; l.after = l.before + share; left -= share;
      });
    }
  }

  const all = plain.join(" ");
  const contract = all.match(/hop dong\s*(?:so)?\s*:?\s*((?=[A-Z0-9 ./_-]*\d)[A-Z0-9]+(?:\s?[./_-]\s?[A-Z0-9]+)+)/i);
  const reference = contract ? contract[1].replace(/\s/g, "").slice(0, 200) : "";
  const out: ItInvoiceLine[] = raw.map((l) => {
    const period = periodOf(l.description), months = monthsOf(l.description, l.unit, l.quantity);
    const category_code = categoryOf(l.description), identifier = identifierOf(l.description);
    const recurring = !!period.expires_on || months > 0;
    return {
      ...emptyItLine(), description: l.description, unit: l.unit, quantity: l.quantity, unit_price: l.unit_price,
      amount_before_tax: l.before, tax_amount: l.tax, amount_after_tax: l.after, source_key: l.key, source_ref: l.ref,
      ...period, recurring, months, category_code, new_identifier: recurring ? identifier : "",
      new_service_name: recurring ? serviceNameOf(l.description, category_code, identifier) : "",
    };
  });
  if (!out.length) out.push({
    ...emptyItLine(), source_key: "document-total", source_ref: "Tổng hóa đơn", amount_before_tax: invoiceBefore ?? NaN,
    tax_amount: invoiceTax ?? NaN, amount_after_tax: total ?? NaN, recurring: false, months: 0, category_code: "other",
  });
  const missing = [
    !provider && "nhà cung cấp", !number && "số hóa đơn", !issued_on && "ngày hóa đơn", total === null && "tổng tiền",
    (!raw.length || out.some((l) => !Number.isFinite(l.amount_after_tax))) && "số tiền từng dòng",
  ].filter((s): s is string => !!s);
  const warnings: string[] = [];
  const sum = out.reduce((n, l) => n + l.amount_after_tax, 0);
  if (total !== null && Number.isFinite(sum) && Math.abs(sum - total) > 1) warnings.push("Tổng các dòng chưa khớp tổng tiền trên hóa đơn, hãy kiểm tra lại.");
  if (sources.some((s) => s.ocr)) warnings.push("Đây là bản scan, số liệu đọc bằng nhận diện ảnh. Hãy đối chiếu kỹ với bản gốc.");
  return { provider: provider.slice(0, 200), issuer_tax_code, number, series, issued_on, reference, total_amount: total, lines: out, missing, warnings };
}
