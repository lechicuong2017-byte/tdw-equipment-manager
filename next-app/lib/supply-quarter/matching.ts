// Chuẩn hoá tên mặt hàng và ghép tên trên hoá đơn với mặt hàng trong đề xuất.
// Dùng được ở cả máy chủ và trình duyệt (không phụ thuộc Node).

export function foldText(text: string) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

const STOP = new Set(["va", "cho", "loai", "mau", "hang", "cai", "chai", "goi", "loc", "1", "don", "vi", "x", "nho", "lon", "s", "co", "op", "select", "coop", "coopselect"]);

// Cách gọi khác nhau giữa phiếu đề xuất và hoá đơn (siêu thị, nhà sách…).
const SYNONYMS: [RegExp, string][] = [
  [/\bmouse luoi\b/g, "mut luoi"],
  [/\bhs\b/g, "ho so"],
  [/\bthan thien moi truong\b/g, "sinh hoc"],
  [/\btoilet\b/g, "bon cau"],
  [/\blau san\b/g, "lau nha"],
  [/\bbot giat\b/g, "xa bong bot"],
  [/\bwirele\s*ss\b|\bwireless\b/g, "khong day"],
  [/\bnuoc khoang\b/g, "nuoc chai"],
  [/\bpulppy\b/g, "pulppi"],
  [/\banan\b/g, "an an"],
  [/\blifebuoy\b/g, "lifebouy"],
];
const MEASURE = /^\d+(?:[.,]\d+)?(?:mm|cm|m|g|gr|kg|ml|l|lit|gsm|to|t|tb|gb|w|v|x\d+.*)$/;

/** Khoá ổn định của một mặt hàng: chữ thường, bỏ dấu, bỏ ký tự đặc biệt. */
export function itemKey(name: string) {
  return foldText(name).replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ").slice(0, 250);
}

function normalizedWords(name: string) {
  let text = itemKey(name);
  for (const [pattern, replacement] of SYNONYMS) text = text.replace(pattern, replacement);
  return text;
}

function tokens(name: string) {
  // Số đứng riêng (02, 10, 180…) ít giúp nhận diện; kích thước được so riêng bên dưới.
  return normalizedWords(name).split(" ").filter((token) => token && !STOP.has(token) && !/^\d+$/.test(token));
}

function sizes(name: string) {
  return (itemKey(name).match(/\d+/g) ?? []).map(Number).filter((value) => value >= 20 && value <= 2000);
}

function nearlyEqual(a: string, b: string) {
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  // khoảng cách sửa ≤ 1
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i += 1; j += 1; continue; }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else { i += 1; j += 1; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** Mã model (có cả chữ và số, vd. W2110A, 85A, HV320) — trùng mã là dấu hiệu rất mạnh. */
function models(name: string) {
  return new Set(tokens(name).filter((token) => /\d/.test(token) && /[a-z]/.test(token) && token.length >= 3 && !MEASURE.test(token)));
}

function bigrams(text: string) {
  const s = ` ${normalizedWords(text).replace(/ /g, "")} `;
  const out = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i += 1) {
    const gram = s.slice(i, i + 2);
    out.set(gram, (out.get(gram) ?? 0) + 1);
  }
  return out;
}

export function similarity(a: string, b: string) {
  const ta = new Set(tokens(a));
  const tb = new Set(tokens(b));
  if (!ta.size || !tb.size) return 0;
  let common = 0;
  for (const token of ta) {
    if (tb.has(token)) common += 1;
    else if ([...tb].some((other) => (other.length >= 4 && token.length >= 4 && (other.startsWith(token) || token.startsWith(other))) || nearlyEqual(token, other))) common += 0.8;
  }
  // Tỷ lệ phủ theo tên NGẮN hơn: tên đề xuất thường ngắn ("Giấy A4"), tên hoá đơn dài.
  const coverage = common / Math.min(ta.size, tb.size);
  const ga = bigrams(a);
  const gb = bigrams(b);
  let inter = 0;
  let total = 0;
  for (const [gram, count] of ga) {
    inter += Math.min(count, gb.get(gram) ?? 0);
    total += count;
  }
  for (const count of gb.values()) total += count;
  const dice = total ? (2 * inter) / total : 0;
  let score = coverage * 0.65 + dice * 0.35;
  const sa = sizes(a);
  const sb = sizes(b);
  if (sa.length && sb.length) {
    if (sa[0] === sb[0]) score += 0.12;
    else if (sa.some((value) => sb.includes(value))) score += 0.05;
  }
  const ma = models(a);
  const mb = models(b);
  if (ma.size && mb.size) {
    const shared = [...ma].some((model) => mb.has(model) || [...mb].some((other) => other.includes(model) || model.includes(other)));
    score = shared ? Math.max(score, 0.85) : score * 0.55;
  }
  return Math.round(score * 1000) / 1000; // có thể >1 khi trùng cả kích thước — chỉ dùng để xếp hạng
}

export type MatchCandidate = { id: string; name: string; key: string; category?: string };

export function bestMatch(name: string, candidates: MatchCandidate[], aliases: Map<string, string>) {
  const alias = aliases.get(itemKey(name));
  if (alias) {
    const hit = candidates.find((candidate) => candidate.key === alias);
    if (hit) return { candidate: hit, score: 1, fromAlias: true };
  }
  let best: MatchCandidate | null = null;
  let bestScore = 0;
  for (const candidate of candidates) {
    const score = similarity(name, candidate.name);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best && bestScore >= 0.5 ? { candidate: best, score: bestScore, fromAlias: false } : null;
}

/** "HCNS 9\nTCKT 15 SX-VH 4" → [{HCNS,9},{TCKT,15},{SX-VH,4}] */
export function parseDepartments(text: string) {
  const out: { department: string; qty: number }[] = [];
  const re = /([A-Za-zĐđ]{2,}(?:\s*-\s*[A-Za-zĐđ]{1,})?)\s*[:\-]?\s*(\d+(?:[.,]\d+)?)/g;
  for (const match of String(text ?? "").matchAll(re)) {
    const department = match[1].replace(/\s+/g, "").toUpperCase();
    const qty = Number(match[2].replace(",", "."));
    if (!qty || /^(SL|SO|CAI|HOP)$/.test(foldText(department).toUpperCase())) continue;
    const existing = out.find((item) => item.department === department);
    if (existing) existing.qty += qty;
    else out.push({ department, qty });
  }
  return out;
}

/** Chia số lượng mua cho các bộ phận theo tỷ lệ đề xuất (phương pháp phần dư lớn nhất). */
export function allocate(bought: number, targets: { department: string; qty: number }[]) {
  const totalTarget = targets.reduce((sum, item) => sum + item.qty, 0);
  if (!targets.length) return [];
  if (bought >= totalTarget || totalTarget === 0) {
    // Đủ hoặc dư: mỗi bộ phận nhận đủ, phần dư ghi cho bộ phận đầu tiên.
    const extra = bought - totalTarget;
    return targets.map((item, index) => ({ department: item.department, qty: item.qty + (index === 0 ? Math.max(0, extra) : 0) }));
  }
  const raw = targets.map((item) => ({ department: item.department, exact: (bought * item.qty) / totalTarget }));
  const floors = raw.map((item) => ({ department: item.department, qty: Math.floor(item.exact), rest: item.exact - Math.floor(item.exact) }));
  let remaining = Math.round(bought - floors.reduce((sum, item) => sum + item.qty, 0));
  for (const item of [...floors].sort((a, b) => b.rest - a.rest)) {
    if (remaining <= 0) break;
    item.qty += 1;
    remaining -= 1;
  }
  return floors.map(({ department, qty }) => ({ department, qty }));
}
