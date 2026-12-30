import Link from "next/link";
import { AppIcon } from "@/components/app-icon";
import { categoryLabels, type SupplyCategory } from "@/lib/supply-quarter/db";

export const supplyCategories: SupplyCategory[] = ["VPP", "DCVS"];

/** Loại đang xem: theo URL; chưa chọn thì mở loại đầu tiên có kết quả để không gặp tab trống. */
export function activeCategory(requested: string | undefined, counts: Record<SupplyCategory, number>, totals: Record<SupplyCategory, number>): SupplyCategory {
  return supplyCategories.find((item) => item === requested)
    ?? supplyCategories.find((item) => counts[item] > 0)
    ?? supplyCategories.find((item) => totals[item] > 0)
    ?? "VPP";
}

/** Hai tab Văn phòng phẩm / Dụng cụ vệ sinh; số đếm theo bộ lọc đang dùng. */
export function CategoryTabs({ active, counts, href }: { active: SupplyCategory; counts: Record<SupplyCategory, number>; href: (category: SupplyCategory) => string }) {
  return (
    <nav aria-label="Loại hàng" className="section-tabs sq-category-tabs">
      {supplyCategories.map((item) => (
        <Link aria-current={item === active ? "page" : undefined} className={item === active ? "active" : ""} href={href(item)} key={item} prefetch={false} scroll={false}>
          <AppIcon name={item === "VPP" ? "assets" : "archive"} size={18} />
          <span>{categoryLabels[item]}</span>
          <span className="section-tabs-count">{counts[item].toLocaleString("vi-VN")}</span>
        </Link>
      ))}
    </nav>
  );
}

/** Tab này không có kết quả nhưng tab kia có: chỉ đường sang thay vì để người dùng tưởng là không tìm thấy. */
export function OtherCategoryHint({ active, counts, href }: { active: SupplyCategory; counts: Record<SupplyCategory, number>; href: (category: SupplyCategory) => string }) {
  const other = supplyCategories.find((item) => item !== active)!;
  if (counts[active] || !counts[other]) return null;
  return <> <Link className="text-button" href={href(other)} prefetch={false} scroll={false}>Có {counts[other]} kết quả ở {categoryLabels[other]} →</Link></>;
}
