"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setLineMatchAction, splitLineAction } from "@/app/(protected)/supplies/quarter-actions";

type Option = { id: string; name: string; category: string };

/** Ghép lại một dòng hoá đơn đã lưu với mặt hàng đề xuất (hệ thống nhớ cho các quý sau). */
export function MatchSelect({ lineId, value, options, disabled, quantity, suggested = [] }: { lineId: string; value: string | null; options: Option[]; disabled?: boolean; quantity?: number; suggested?: string[] }) {
  const router = useRouter();
  const [current, setCurrent] = useState(value ?? "");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  return (
    <span className="sq-match-wrap">
      <select
        aria-label="Ghép với mặt hàng đề xuất"
        className={`sq-match ${current ? "is-ok" : "is-none"}`}
        disabled={disabled || pending}
        onChange={(event) => {
          const next = event.target.value;
          setCurrent(next);
          setError("");
          startTransition(async () => {
            const result = await setLineMatchAction(lineId, next || null);
            if (!result.ok) {
              setError(result.error);
              setCurrent(value ?? "");
            } else router.refresh();
          });
        }}
        value={current}
      >
        <option value="">— Ngoài đề xuất —</option>
        {suggested.length ? (
          <optgroup label="Gợi ý (cùng loại / giống tên)">
            {suggested.map((id) => options.find((option) => option.id === id)).filter(Boolean).map((option) => <option key={`s-${option!.id}`} value={option!.id}>★ {option!.name}</option>)}
          </optgroup>
        ) : null}
        {(["VPP", "DCVS"] as const).map((category) => (
          <optgroup key={category} label={category === "VPP" ? "Văn phòng phẩm" : "Dụng cụ vệ sinh"}>
            {options.filter((option) => option.category === category && !suggested.includes(option.id)).map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
          </optgroup>
        ))}
      </select>
      {quantity && quantity > 1 && !disabled ? (
        <button
          className="text-button sq-split"
          disabled={pending}
          onClick={() => {
            const answer = window.prompt(`Tách bao nhiêu (trên ${quantity}) sang một dòng mới để ghép với mặt hàng khác?`, "");
            const amount = Number(String(answer ?? "").replace(",", "."));
            if (!answer || !(amount > 0 && amount < quantity)) return;
            setError("");
            startTransition(async () => {
              const result = await splitLineAction(lineId, amount);
              if (!result.ok) setError(result.error);
              else router.refresh();
            });
          }}
          title="Một dòng hoá đơn dùng cho nhiều mặt hàng đề xuất"
          type="button"
        >
          Tách dòng
        </button>
      ) : null}
      {error ? <small className="sq-warn-inline">{error}</small> : null}
    </span>
  );
}
