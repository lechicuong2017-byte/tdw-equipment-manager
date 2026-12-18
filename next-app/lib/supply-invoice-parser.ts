// Đọc hoá đơn điện tử (PDF có lớp chữ) thành dữ liệu có cấu trúc. Không phụ thuộc thư viện:
// đầu vào là các đoạn chữ kèm toạ độ của từng trang (lấy bằng pdfjs ở trình duyệt).
// Cách làm chung cho nhiều phần mềm hoá đơn (MISA, Bkav, KiotViet, Thái Sơn…):
//  1. tìm khối tiêu đề bảng hàng (có "STT" và "Tên hàng"/"Hàng hoá"), gom tiêu đề theo cột;
//  2. mỗi dòng hàng bắt đầu bằng số thứ tự ở cột STT; chữ xuống dòng (ở trên/dưới) được gán
//     vào dòng gần nhất theo trung điểm giữa hai STT;
//  3. số lượng × đơn giá được kiểm tra với thành tiền để tự sửa khi cột bị lệch.

export type PdfTextItem = { str: string; x: number; y: number; w: number };
export type PdfPageText = { items: PdfTextItem[]; height?: number };

export type ParsedInvoiceLine = {
  lineNo: number;
  code: string;
  name: string;
  unit: string;
  quantity: number;
  unitPrice: number; // đơn giá trước thuế (sau chiết khấu)
  discount: number;
  amount: number; // thành tiền trước thuế (sau chiết khấu)
  vatRate: number | null; // 0.08 = 8%
  totalWithVat: number;
  unitPriceWithVat: number;
  promotional: boolean;
  warnings: string[];
};

export type ParsedInvoice = {
  sellerName: string;
  sellerTaxCode: string;
  invoiceSerial: string;
  invoiceNo: string;
  invoiceDate: string; // yyyy-mm-dd
  totalBeforeVat: number | null;
  vatAmount: number | null;
  totalAmount: number | null;
  lines: ParsedInvoiceLine[];
  warnings: string[];
};

type Line = { y: number; items: PdfTextItem[]; text: string };
type ColumnKind = "stt" | "code" | "name" | "unit" | "qty" | "price" | "discount" | "amount" | "vatRate" | "vatAmount" | "total";
type Column = { kind: ColumnKind; left: number; right: number; center: number };

const BUYER_TAX = "0303597508";

export function fold(text: string) {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();
}

/** "1.975.000,00" → 1975000 ; "12.500 VND" → 12500 ; "1,00" → 1 ; "4.900" → 4900 */
export function parseVnNumber(raw: string): number | null {
  let s = raw.replace(/VND|đ|₫/gi, "").replace(/\s+/g, "").trim();
  if (!/^-?[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
  if (s.includes(",") && s.includes(".")) {
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (s.includes(",")) {
    s = /^\d{1,3}(,\d{3}){2,}$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if (s.includes(".")) {
    if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  }
  const value = Number(s);
  return Number.isFinite(value) ? value : null;
}

function groupLines(items: PdfTextItem[]): Line[] {
  const sorted = items.filter((item) => item.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Line[] = [];
  for (const item of sorted) {
    const line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= 2.2);
    if (line) line.items.push(item);
    else lines.push({ y: item.y, items: [item], text: "" });
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    line.text = line.items.map((item) => item.str.trim()).join(" ").replace(/\s+/g, " ");
  }
  return lines.sort((a, b) => b.y - a.y);
}

function classify(text: string): ColumnKind | null {
  const t = fold(text);
  if (/^\s*(stt|\(no\)|no\.?)\b/.test(t) || /\bstt\b/.test(t)) return "stt";
  if (/ma hang|\(code\)/.test(t) && !/ten hang/.test(t)) return "code";
  if (/ten hang|hang hoa|description|name of goods|dich vu/.test(t)) return "name";
  if (/don gia|unit price/.test(t)) return "price";
  if (/don vi|dvt|\(unit\)/.test(t)) return "unit";
  if (/so luong|quantity|luong|\bsl\b/.test(t)) return "qty";
  if (/sau thue|with vat|10=|thanh tien sau/.test(t)) return "total";
  if (/tien thue|vat amount/.test(t)) return "vatAmount";
  if (/thue suat|vat rate/.test(t)) return "vatRate";
  if (/chiet khau|discount/.test(t) && !/thanh tien/.test(t)) return "discount";
  if (/thanh tien|amount/.test(t)) return "amount";
  return null;
}

const NUMBERING_ROW = /^[\d\s=x()+\-*/,.]+$/i;
const FOOTER = /^(cong tien|tong hop|tong cong|tong tien|thue suat gtgt|ghi chu|so tien viet|thanh tien truoc thue|khong ke khai|nguoi mua|tong so tien)/;

function detectColumns(lines: Line[], headerIndex: number): { columns: Column[]; headerEnd: number } {
  // Khối tiêu đề: từ dòng có STT tới trước dòng hàng đầu tiên (tối đa ~70pt bên dưới).
  const top = lines[headerIndex].y + 12;
  let end = headerIndex;
  const block: PdfTextItem[] = [];
  for (let i = Math.max(0, headerIndex - 3); i < lines.length; i += 1) {
    const line = lines[i];
    if (line.y > top) continue;
    if (line.y < lines[headerIndex].y - 75) break;
    const first = line.items[0];
    if (i > headerIndex && /^\d{1,3}$/.test(first.str.trim()) && line.items.length >= 3 && !NUMBERING_ROW.test(line.text)) break;
    block.push(...line.items);
    if (classify(line.text) !== null || /\((?:no\.?|unit|quantity|amount|description|code|vat|name|discount|total|tax|e-?sign)|^[a-z ]*\)$/i.test(line.text) || NUMBERING_ROW.test(line.text) || /\bstt\b/.test(fold(line.text))
      || line.items.every((item) => classify(item.str) !== null || /^(tinh|hang|gia|luong|tien|suat|khau|gtgt|thue|vu|so|don|thanh|ma)$/.test(fold(item.str.trim())))) end = i;
    if (i > headerIndex && NUMBERING_ROW.test(line.text) && line.items.length >= 4) break;
  }
  // Gom chữ tiêu đề theo cột: các đoạn chồng lên nhau theo chiều ngang thuộc cùng cột.
  const spans = block
    .filter((item) => !NUMBERING_ROW.test(item.str.trim()) || /stt/i.test(item.str))
    .map((item) => ({ left: item.x, right: item.x + Math.max(item.w, 4), texts: [{ y: item.y, s: item.str }] }))
    .sort((a, b) => a.left - b.left);
  const clusters: { left: number; right: number; texts: { y: number; s: string }[] }[] = [];
  for (const span of spans) {
    const target = clusters.find((cluster) => span.left < cluster.right - 2 && span.right > cluster.left + 2);
    if (target) {
      target.left = Math.min(target.left, span.left);
      target.right = Math.max(target.right, span.right);
      target.texts.push(...span.texts);
    } else clusters.push({ ...span });
  }
  const columns: Column[] = [];
  for (const cluster of clusters) {
    const text = cluster.texts.sort((a, b) => b.y - a.y).map((item) => item.s).join(" ");
    const kind = classify(text);
    if (!kind || columns.some((column) => column.kind === kind && kind !== "amount")) continue;
    columns.push({ kind, left: cluster.left, right: cluster.right, center: (cluster.left + cluster.right) / 2 });
  }
  return { columns: columns.sort((a, b) => a.center - b.center), headerEnd: end };
}

function nearestColumn(columns: Column[], item: PdfTextItem, numeric: boolean): Column | undefined {
  const center = item.x + item.w / 2;
  // Chữ (tên hàng) canh trái: nếu điểm bắt đầu nằm trong cột thì lấy cột đó.
  if (!numeric) {
    // Mỗi cột chữ "phủ" từ mép phải cột bên trái tới mép phải của nó (chữ canh trái, xuống dòng).
    for (let index = 0; index < columns.length; index += 1) {
      const from = index === 0 ? -Infinity : columns[index - 1].right;
      if (item.x >= from - 1 && item.x <= columns[index].right + 2) return columns[index];
    }
  }
  let best: Column | undefined;
  let distance = Infinity;
  for (const column of columns) {
    const d = center < column.left ? column.left - center : center > column.right ? center - column.right : 0;
    const score = d + Math.abs(center - column.center) * 0.15;
    if (score < distance) {
      distance = score;
      best = column;
    }
  }
  return best;
}

const UNIT_WORDS = /^(cai|chiec|hop|ram|cay|cuon|vien|chai|goi|tui|loc|bich|thung|xap|may|bo|bo|kg|lit|to|tam|quyen|cap|doi|lo|hu|binh|can|ong|set|pcs)$/;

function parseRows(lines: Line[], start: number, columns: Column[]): { rows: Line[][]; stop: number } {
  const stt = columns.find((column) => column.kind === "stt");
  const rowsStart: number[] = [];
  let stop = lines.length;
  for (let i = start; i < lines.length; i += 1) {
    const text = fold(lines[i].text);
    if (FOOTER.test(text) || /^trang \d+\s*\/\s*\d+$/.test(text)) {
      stop = i;
      break;
    }
    const first = lines[i].items[0];
    const isStt = /^\d{1,3}$/.test(first.str.trim())
      && (!stt || Math.abs(first.x + first.w / 2 - stt.center) <= Math.max(18, (stt.right - stt.left)))
      && !NUMBERING_ROW.test(lines[i].text);
    if (isStt) rowsStart.push(i);
  }
  const rows: Line[][] = rowsStart.map(() => []);
  if (!rowsStart.length) return { rows, stop };
  const ys = rowsStart.map((index) => lines[index].y);
  const gaps = ys.slice(1).map((y, index) => ys[index] - y);
  const typicalGap = gaps.length ? gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)] : 30;
  // Ranh giới giữa hai dòng hàng = trung điểm giữa hai STT; dòng đầu/cuối giới hạn theo
  // khoảng cách điển hình (chữ xuống dòng có thể nằm trên hoặc dưới số thứ tự).
  const reach = Math.max(14, typicalGap * 0.62);
  for (let i = start; i < stop; i += 1) {
    const line = lines[i];
    if (/^trang \d/.test(fold(line.text))) continue;
    let best = -1;
    let bestDistance = Infinity;
    ys.forEach((y, index) => {
      const distance = Math.abs(line.y - y);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = index;
      }
    });
    const edge = best === 0 || best === ys.length - 1;
    const limit = ys.length === 1 ? Infinity : edge ? Math.max(reach, typicalGap) : reach * 2;
    if (best >= 0 && bestDistance <= limit) rows[best].push(line);
  }
  return { rows, stop };
}

function buildLine(rowLines: Line[], columns: Column[], invoiceVatRate: number | null, salesInvoice: boolean): ParsedInvoiceLine | null {
  const cells = new Map<ColumnKind, { y: number; x: number; s: string }[]>();
  for (const line of rowLines) {
    for (const item of line.items) {
      const s = item.str.trim();
      if (!s) continue;
      const numeric = parseVnNumber(s) !== null || /%$/.test(s) || /^[xX]$/.test(s);
      const column = nearestColumn(columns, item, numeric);
      if (!column) continue;
      if (!cells.has(column.kind)) cells.set(column.kind, []);
      cells.get(column.kind)!.push({ y: line.y, x: item.x, s });
    }
  }
  const text = (kind: ColumnKind) => (cells.get(kind) ?? []).sort((a, b) => b.y - a.y || a.x - b.x).map((item) => item.s).join(" ").replace(/\s+/g, " ").trim();
  const num = (kind: ColumnKind) => {
    const values = (cells.get(kind) ?? []).map((item) => parseVnNumber(item.s)).filter((value): value is number => value !== null);
    return values.length ? values[values.length - 1] : null;
  };
  const lineNo = Number((cells.get("stt") ?? [])[0]?.s ?? NaN);
  let name = text("name");
  let unit = text("unit");
  const codeRaw = (cells.get("code") ?? []).sort((a, b) => b.y - a.y).map((item) => item.s).join("");
  // Đơn vị đôi khi bị gom vào tên (cột đơn vị hẹp): tách từ cuối nếu là đơn vị quen thuộc.
  if (!unit) {
    const parts = name.split(" ");
    if (parts.length > 1 && UNIT_WORDS.test(fold(parts[parts.length - 1]))) unit = parts.pop() ?? "";
    name = parts.join(" ");
  }
  const warnings: string[] = [];
  let quantity = num("qty");
  let price = num("price");
  let amount = num("amount");
  const discount = num("discount") ?? 0;
  let total = num("total");
  let vatRate: number | null = null;
  const rateText = text("vatRate") || [...(cells.values())].flat().map((item) => item.s).find((s) => /^\d{1,2}\s*%$/.test(s)) || "";
  if (/^\d{1,2}\s*%$/.test(rateText.trim())) vatRate = Number(rateText.replace("%", "")) / 100;
  else if (/^x$/i.test(rateText.trim()) || /kct|khong chiu/i.test(fold(rateText))) vatRate = 0;
  else vatRate = salesInvoice ? 0 : invoiceVatRate;

  const promotional = /khuyen mai|khong thu tien/.test(fold(name)) || ((amount ?? 0) === 0 && (price ?? 0) === 0 && (total ?? 0) === 0);
  if (!name) return null;
  if (quantity === null || quantity <= 0) {
    if (promotional) quantity = quantity ?? 1;
    else return null;
  }
  // Tự kiểm tra: số lượng × đơn giá ≈ thành tiền (+ chiết khấu).
  if (price !== null && amount !== null && quantity) {
    const gross = quantity * price;
    if (Math.abs(gross - amount - discount) > Math.max(2, amount * 0.01) && Math.abs(gross - amount) > Math.max(2, amount * 0.01)) {
      warnings.push("Số lượng × đơn giá không khớp thành tiền, vui lòng kiểm tra");
    }
  }
  if (amount === null && price !== null && quantity) amount = quantity * price - discount;
  if (price === null && amount !== null && quantity) price = (amount + discount) / quantity;
  amount = amount ?? 0;
  price = price ?? 0;
  const net = amount; // thành tiền đã trừ chiết khấu
  if (total === null || total < net - 1) total = vatRate !== null ? Math.round(net * (1 + vatRate)) : net;
  if (vatRate === null) {
    vatRate = net > 0 ? Math.round(((total - net) / net) * 100) / 100 : 0;
  }
  const unitPriceWithVat = quantity ? Math.round(total / quantity) : 0;
  return {
    lineNo: Number.isFinite(lineNo) ? lineNo : 0,
    code: codeRaw,
    name: name.replace(/\s+/g, " ").trim(),
    unit,
    quantity: quantity ?? 0,
    unitPrice: quantity ? Math.round((net / quantity) * 100) / 100 : price,
    discount,
    amount: Math.round(net),
    vatRate,
    totalWithVat: Math.round(total),
    unitPriceWithVat,
    promotional,
    warnings,
  };
}

function lastNumberOnLine(line: string) {
  const matches = line.match(/-?\d[\d.,]*/g) ?? [];
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const value = parseVnNumber(matches[i]);
    if (value !== null && value >= 1000) return value;
  }
  return null;
}

function findHeader(lines: Line[]) {
  for (let i = 0; i < lines.length; i += 1) {
    if (!/\bstt\b/.test(fold(lines[i].text))) continue;
    const y = lines[i].y;
    const near = lines.map((line, index) => ({ line, index })).filter(({ line }) => Math.abs(line.y - y) <= 32);
    if (!near.some(({ line }) => /(ten hang|hang hoa|dich vu|description)/.test(fold(line.text)))) continue;
    const keyed = near.filter(({ line }) => classify(line.text) !== null || /\bstt\b/.test(fold(line.text)));
    return Math.min(...keyed.map(({ index }) => index));
  }
  return -1;
}

export function parseInvoiceText(pages: PdfPageText[]): ParsedInvoice {
  const pageLines = pages.map((page) => groupLines(page.items));
  const allText = pageLines.flat().map((line) => line.text);
  const joined = allText.join("\n");
  const folded = fold(joined);
  const warnings: string[] = [];

  const salesInvoice = /hoa don ban hang|sales invoice/.test(folded) && !/gia tri gia tang/.test(folded);
  const rateMatch = folded.match(/thue suat gtgt[^:\n]*:\s*(\d{1,2})\s*%/);
  const invoiceVatRate = rateMatch ? Number(rateMatch[1]) / 100 : null;

  // Thông tin chung
  const serial = joined.match(/K[ýy]\s*hi[ệe]u[^:\n]*:\s*([0-9][A-Z0-9]{5,})/i)?.[1] ?? "";
  const number = joined.match(/(?:^|\s)S[ốo]\s*(?:\((?:Invoice\s*)?No\.?\))?\s*:\s*0*(\d{1,10})\b/im)?.[1] ?? "";
  const dateMatch = folded.match(/ngay\s*(?:\([^)]*\))?\s*(\d{1,2})\s*thang\s*(?:\([^)]*\))?\s*(\d{1,2})\s*nam\s*(?:\([^)]*\))?\s*(\d{4})/);
  const invoiceDate = dateMatch ? `${dateMatch[3]}-${dateMatch[2].padStart(2, "0")}-${dateMatch[1].padStart(2, "0")}` : "";
  const taxCodes = [...joined.matchAll(/(?:M[ãa]\s*s[ốo]\s*thu[ếe]|MST)[^:\n]*:\s*([\d\s-]{10,20})/gi)]
    .map((match) => match[1].replace(/[\s-]/g, "")).filter((code) => /^\d{10,14}$/.test(code));
  const sellerTaxCode = taxCodes.find((code) => code !== BUYER_TAX) ?? "";
  let sellerName = joined.match(/[ĐD][ơo]n v[ịi] b[áa]n[^:\n]*:\s*(.+)/i)?.[1]?.trim() ?? "";
  if (!sellerName) {
    sellerName = allText.find((line) => /^(CÔNG TY|HỘ KINH DOANH|CỬA HÀNG|DOANH NGHIỆP|CHI NHÁNH)/i.test(line.trim()) && !/B\.?O\.?O/i.test(line))?.trim() ?? "";
  }
  sellerName = sellerName.replace(/\s{2,}.*/, "").trim();

  let totalAmount: number | null = null;
  let totalBeforeVat: number | null = null;
  let vatAmount: number | null = null;
  for (const line of allText) {
    const f = fold(line);
    if (/(tong cong tien thanh toan|tong tien thanh toan|cong tien thanh toan|^tong cong\s*(\(total\))?\s*:)/.test(f)) {
      const value = lastNumberOnLine(line);
      if (value !== null) totalAmount = value;
      const numbers = (line.match(/\d[\d.,]*/g) ?? []).map(parseVnNumber).filter((v): v is number => v !== null && v >= 0);
      if (numbers.length >= 3 && /tong cong/.test(f)) {
        totalBeforeVat = numbers[numbers.length - 3];
        vatAmount = numbers[numbers.length - 2];
      }
    }
    if (/cong tien hang|tong tien hang/.test(f) && totalBeforeVat === null) totalBeforeVat = lastNumberOnLine(line);
    if (/cong tien thue|tien thue gtgt \(vat amount\)\s*:/.test(f) && vatAmount === null) vatAmount = lastNumberOnLine(line);
  }

  // Bảng hàng, có thể kéo sang nhiều trang
  const lines: ParsedInvoiceLine[] = [];
  let carryColumns: Column[] | null = null;
  for (const linesOfPage of pageLines) {
    const headerIndex = findHeader(linesOfPage);
    let columns: Column[] | null = carryColumns;
    let start = 0;
    if (headerIndex >= 0) {
      const detected = detectColumns(linesOfPage, headerIndex);
      if (detected.columns.some((column) => column.kind === "name") && detected.columns.some((column) => column.kind === "qty")) {
        columns = detected.columns;
        start = detected.headerEnd + 1;
      }
    } else if (!columns) continue;
    if (!columns) continue;
    carryColumns = columns;
    const { rows } = parseRows(linesOfPage, start, columns);
    for (const row of rows) {
      const parsed = buildLine(row, columns, invoiceVatRate, salesInvoice);
      if (parsed) lines.push(parsed);
    }
  }
  // Bỏ dòng trùng do tiêu đề lặp lại ở trang sau
  const unique = lines.filter((line, index) => lines.findIndex((other) => other.lineNo === line.lineNo && other.name === line.name) === index);
  if (!unique.length) warnings.push("Không đọc được bảng hàng hoá — vui lòng nhập tay.");
  const sum = unique.reduce((total, line) => total + line.totalWithVat, 0);
  if (totalAmount !== null && unique.length && Math.abs(sum - totalAmount) > Math.max(5, totalAmount * 0.005)) {
    warnings.push(`Tổng các dòng (${sum.toLocaleString("vi-VN")}) lệch tổng hoá đơn (${totalAmount.toLocaleString("vi-VN")}) — kiểm tra lại các dòng.`);
  }
  if (!invoiceDate) warnings.push("Không đọc được ngày hoá đơn.");
  return {
    sellerName,
    sellerTaxCode,
    invoiceSerial: serial,
    invoiceNo: number,
    invoiceDate,
    totalBeforeVat,
    vatAmount,
    totalAmount,
    lines: unique,
    warnings,
  };
}
