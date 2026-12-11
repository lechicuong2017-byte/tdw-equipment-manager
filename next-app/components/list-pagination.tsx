import Link from "next/link";

type Props = {
  /** Đường dẫn trang, vd. "/maintenance" */
  basePath: string;
  /** Tham số hiện tại (bộ lọc, trang của danh sách khác) để giữ nguyên khi chuyển trang */
  params: Record<string, string | undefined>;
  /** Tên tham số trang của danh sách này, vd. "lpage" */
  pageParam: string;
  page: number;
  pageSize: number;
  total: number;
  /** Neo cuộn tới danh sách sau khi chuyển trang */
  anchor?: string;
  label?: string;
};

function pageWindow(page: number, totalPages: number) {
  const pages = new Set<number>([1, totalPages, page - 1, page, page + 1]);
  if (page <= 3) [2, 3, 4].forEach((item) => pages.add(item));
  if (page >= totalPages - 2) [totalPages - 3, totalPages - 2, totalPages - 1].forEach((item) => pages.add(item));
  const sorted = [...pages].filter((item) => item >= 1 && item <= totalPages).sort((a, b) => a - b);
  const result: (number | "gap")[] = [];
  sorted.forEach((item, index) => {
    if (index > 0 && item - sorted[index - 1] > 1) result.push("gap");
    result.push(item);
  });
  return result;
}

/** Phân trang có nút đầu/cuối, số trang và ô nhập số trang để nhảy tới. Không cần JavaScript. */
export function ListPagination({ basePath, params, pageParam, page, pageSize, total, anchor, label = "bản ghi" }: Props) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(Math.max(1, page), totalPages);
  const keep = Object.entries(params).filter(([key, value]) => key !== pageParam && value);
  const href = (target: number) => {
    const query = new URLSearchParams(keep as [string, string][]);
    if (target > 1) query.set(pageParam, String(target));
    const text = query.toString();
    return `${basePath}${text ? `?${text}` : ""}${anchor ? `#${anchor}` : ""}`;
  };
  const from = total ? (current - 1) * pageSize + 1 : 0;
  const to = Math.min(total, current * pageSize);

  return (
    <nav aria-label={`Phân trang ${label}`} className="list-pager">
      <span className="list-pager-info">
        {total ? <>Hiển thị <strong>{from}–{to}</strong> / {total.toLocaleString("vi-VN")} {label}</> : `Không có ${label}`}
      </span>
      {totalPages > 1 ? (
        <div className="list-pager-controls">
          <PagerLink disabled={current === 1} href={href(1)} label="Trang đầu">«</PagerLink>
          <PagerLink disabled={current === 1} href={href(current - 1)} label="Trang trước">‹</PagerLink>
          {pageWindow(current, totalPages).map((item, index) => (
            item === "gap" ? (
              <span aria-hidden="true" className="list-pager-gap" key={`gap-${index}`}>…</span>
            ) : (
              <Link
                aria-current={item === current ? "page" : undefined}
                aria-label={`Trang ${item}`}
                className={`list-pager-page ${item === current ? "is-current" : ""}`}
                href={href(item)}
                key={item}
                prefetch={false}
                scroll={!anchor}
              >
                {item}
              </Link>
            )
          ))}
          <PagerLink disabled={current === totalPages} href={href(current + 1)} label="Trang sau">›</PagerLink>
          <PagerLink disabled={current === totalPages} href={href(totalPages)} label="Trang cuối">»</PagerLink>
          <form action={`${basePath}${anchor ? `#${anchor}` : ""}`} className="list-pager-jump">
            {keep.map(([key, value]) => <input key={key} name={key} type="hidden" value={value} />)}
            <label>
              <span>Đến trang</span>
              <input
                aria-label="Số trang muốn đến"
                defaultValue={current}
                inputMode="numeric"
                max={totalPages}
                min={1}
                name={pageParam}
                required
                type="number"
              />
            </label>
            <span className="list-pager-total">/ {totalPages}</span>
            <button className="secondary-button" type="submit">Đi</button>
          </form>
        </div>
      ) : null}
    </nav>
  );
}

function PagerLink({ href, disabled, label, children }: { href: string; disabled: boolean; label: string; children: React.ReactNode }) {
  if (disabled) {
    return <span aria-disabled="true" aria-label={label} className="list-pager-step is-disabled">{children}</span>;
  }
  return (
    <Link aria-label={label} className="list-pager-step" href={href} prefetch={false} title={label}>
      {children}
    </Link>
  );
}

/** Đọc số trang từ tham số URL (mặc định 1). */
export function parsePage(value: string | undefined) {
  const number = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(number) && number > 0 ? Math.min(number, 100000) : 1;
}
