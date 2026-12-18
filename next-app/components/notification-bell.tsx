"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { markAllNotificationsRead, markNotificationRead } from "@/app/(protected)/modules/actions";

export type NotificationItem = {
  key: string;
  module: string;
  severity: "overdue" | "soon";
  title: string;
  detail: string;
  date: string;
  href: string;
  read?: boolean;
};

const dateFormat = new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });

export function NotificationBell({ items, moduleLabels }: { items: NotificationItem[]; moduleLabels: Record<string, string> }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [moduleFilter, setModuleFilter] = useState("");
  const [readLocal, setReadLocal] = useState<Set<string>>(new Set());
  const [pending, startTransition] = useTransition();
  const rootRef = useRef<HTMLDivElement>(null);

  const isRead = (item: NotificationItem) => item.read || readLocal.has(item.key);
  const unread = items.filter((item) => !isRead(item)).length;
  const modules = useMemo(() => [...new Set(items.map((item) => item.module))], [items]);
  const visible = items.filter((item) => (!onlyUnread || !isRead(item)) && (!moduleFilter || item.module === moduleFilter));

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const openItem = (item: NotificationItem) => {
    if (!isRead(item)) {
      setReadLocal((prev) => new Set(prev).add(item.key));
      startTransition(() => { void markNotificationRead([item.key]); });
    }
    setOpen(false);
    router.push(item.href);
  };

  const markAll = () => {
    setReadLocal(new Set(items.map((item) => item.key)));
    startTransition(async () => {
      await markAllNotificationsRead();
      router.refresh();
    });
  };

  return (
    <div className="notif" ref={rootRef}>
      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={unread ? `Thông báo: ${unread} chưa đọc` : "Thông báo"}
        className={`notif-bell ${unread ? "has-unread" : ""}`}
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        <svg aria-hidden="true" fill="none" height="22" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="22">
          <path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8" />
          <path d="M10.3 20a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unread ? <span className="notif-badge">{unread > 99 ? "99+" : unread}</span> : null}
      </button>

      {open ? (
        <div aria-label="Thông báo" className="notif-panel" role="dialog">
          <header className="notif-head">
            <div>
              <strong>Thông báo</strong>
              <small>{unread ? `${unread} chưa đọc` : "Bạn đã xem hết"}</small>
            </div>
            <button className="text-button" disabled={!unread || pending} onClick={markAll} type="button">
              ✓ Đánh dấu đã đọc hết
            </button>
          </header>
          <div className="notif-filters">
            <button className={!onlyUnread ? "is-active" : ""} onClick={() => setOnlyUnread(false)} type="button">Tất cả</button>
            <button className={onlyUnread ? "is-active" : ""} onClick={() => setOnlyUnread(true)} type="button">Chưa đọc{unread ? ` (${unread})` : ""}</button>
            {modules.length > 1 ? (
              <select aria-label="Lọc theo phân hệ" onChange={(event) => setModuleFilter(event.target.value)} value={moduleFilter}>
                <option value="">Mọi phân hệ</option>
                {modules.map((module) => <option key={module} value={module}>{moduleLabels[module] ?? module}</option>)}
              </select>
            ) : null}
          </div>
          <ul className="notif-list">
            {visible.map((item) => (
              <li key={item.key}>
                <button className={`notif-item ${isRead(item) ? "is-read" : ""}`} onClick={() => openItem(item)} type="button">
                  <span className={`notif-dot notif-dot--${item.severity}`} aria-hidden="true" />
                  <span className="notif-body">
                    <span className={`notif-module notif-module--${item.module}`}>{moduleLabels[item.module] ?? item.module}</span>
                    <strong>{item.title}</strong>
                    <small>{item.detail}</small>
                  </span>
                  <span className="notif-meta">
                    <time dateTime={item.date}>{dateFormat.format(new Date(`${item.date}T00:00:00Z`))}</time>
                    {!isRead(item) ? <span className="notif-unread" aria-label="Chưa đọc" /> : null}
                  </span>
                </button>
              </li>
            ))}
            {!visible.length ? (
              <li className="notif-empty">
                {items.length ? "Không có thông báo chưa đọc." : "Chưa có thông báo nào. Hệ thống sẽ báo khi có việc sắp đến hạn hoặc quá hạn."}
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
