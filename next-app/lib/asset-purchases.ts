type PurchaseDates = { purchase_year: number | null; purchase_date: string | null };

/** Năm trên URL; giá trị lạ thì về năm hiện tại. */
export function parsePurchaseYear(value: unknown, currentYear: number) {
  const text = String(value ?? "");
  const year = Number(text);
  return /^\d{4}$/.test(text) && year >= 1990 && year <= 2100 ? year : currentYear;
}

/**
 * Cùng quy tắc với get_dashboard_stats để danh sách khớp thẻ "Giá trị mua sắm":
 * ưu tiên năm mua đã nhập, chưa nhập năm thì lấy theo ngày mua.
 */
export function purchaseYearFilter(year: number) {
  return `purchase_year.eq.${year},and(purchase_year.is.null,purchase_date.gte.${year}-01-01,purchase_date.lt.${year + 1}-01-01)`;
}

/** Các năm có mua sắm, mới nhất trước; luôn có năm hiện tại và năm đang xem. */
export function purchaseYearOptions(rows: readonly PurchaseDates[], currentYear: number, selectedYear: number) {
  const years = new Set([currentYear, selectedYear]);
  for (const row of rows) {
    const year = row.purchase_year ?? Number(String(row.purchase_date ?? "").slice(0, 4));
    if (year >= 1990 && year <= 2100) years.add(year);
  }
  return [...years].sort((a, b) => b - a);
}
