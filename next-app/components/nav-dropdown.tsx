"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AppIcon, type AppIconName } from "@/components/app-icon";

/** Đóng/mở một menu: tự đóng khi bấm ra ngoài, nhấn Esc hoặc chọn một liên kết. */
export function useMenuDisclosure<T extends HTMLElement>() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<T>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      toggleRef.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const closeOnLink = (event: { target: EventTarget }) => {
    if ((event.target as Element).closest("a")) setOpen(false);
  };

  return { open, setOpen, rootRef, toggleRef, closeOnLink };
}

/**
 * Bọc thanh tab của phân hệ. Máy tính: giữ nguyên thanh tab.
 * Điện thoại (≤ 760px): thu thành một nút ghi mục đang xem, bấm vào xổ danh sách dọc.
 */
export function NavDropdown({
  current,
  icon,
  alert = false,
  children,
}: {
  current: string;
  icon?: AppIconName;
  /** Chấm đỏ khi có mục khác cần xử lý gấp (số đếm bị ẩn lúc menu đóng) */
  alert?: boolean;
  children: ReactNode;
}) {
  const panelId = useId();
  const { open, setOpen, rootRef, toggleRef, closeOnLink } = useMenuDisclosure<HTMLDivElement>();

  return (
    <div className={`nav-drop ${open ? "is-open" : ""}`} ref={rootRef}>
      <button
        aria-controls={panelId}
        aria-expanded={open}
        className="nav-drop-toggle"
        onClick={() => setOpen((value) => !value)}
        ref={toggleRef}
        type="button"
      >
        {icon ? <span className="nav-drop-icon"><AppIcon name={icon} size={20} /></span> : null}
        <span className="nav-drop-copy">
          <small>Đang xem</small>
          <strong>{current}</strong>
        </span>
        {alert ? <span aria-label="Có mục cần xử lý" className="nav-drop-alert" role="img" /> : null}
        <span aria-hidden="true" className="nav-drop-chevron" />
      </button>
      <div className="nav-drop-panel" id={panelId} onClick={closeOnLink}>{children}</div>
    </div>
  );
}
