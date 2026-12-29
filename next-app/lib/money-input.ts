// Quy tắc chung của mọi ô nhập tiền: dấu chấm ngăn hàng nghìn, dấu phẩy cho phần lẻ của đồng.
const MAX_INTEGER_DIGITS = 13;

/** Chuẩn hóa nội dung đang gõ: "1234567" -> "1.234.567", "1234,5" -> "1.234,5". */
export function formatMoneyText(raw: string, decimals = 2) {
  const cleaned = raw.replace(/[^\d,]/g, "");
  const comma = cleaned.indexOf(",");
  const integer = (comma < 0 ? cleaned : cleaned.slice(0, comma)).replace(/^0+(?=\d)/, "").slice(0, MAX_INTEGER_DIGITS);
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  if (comma < 0 || !decimals) return grouped;
  return `${grouped || "0"},${cleaned.slice(comma + 1).replace(/,/g, "").slice(0, decimals)}`;
}

/** "1.234.567,5" -> 1234567.5; ô trống -> null. */
export function parseMoneyText(text: string) {
  const plain = text.replace(/\./g, "").replace(",", ".");
  return plain === "" ? null : Number(plain);
}

/** Số lưu trong hệ thống -> chữ trong ô nhập. */
export function moneyToText(value: number | string | null | undefined, decimals = 2) {
  if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return "";
  const [integer, fraction = ""] = Math.max(0, Number(value)).toFixed(decimals).split(".");
  const cents = fraction.replace(/0+$/, "");
  return formatMoneyText(cents ? `${integer},${cents}` : integer, decimals);
}

/**
 * Nội dung dán từ Excel, hóa đơn: nhận cả "1.234.567 đ", "1,234,567" và "1234567.89".
 * Dấu cuối cùng chỉ là phần lẻ khi theo sau là 1-2 chữ số.
 */
export function pastedMoneyText(raw: string, decimals = 2) {
  const text = raw.replace(/[^\d.,]/g, "").replace(/[.,]+$/, "");
  const fraction = text.match(/^(.*)[.,](\d{1,2})$/);
  return fraction
    ? formatMoneyText(`${fraction[1].replace(/\D/g, "")},${fraction[2]}`, decimals)
    : formatMoneyText(text.replace(/\D/g, ""), decimals);
}
