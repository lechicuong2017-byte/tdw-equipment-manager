"use client";

import { type ComponentProps, useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatMoneyText, moneyToText, parseMoneyText, pastedMoneyText } from "@/lib/money-input";

type Money = number | string | null | undefined;

type MoneyInputProps = Omit<ComponentProps<"input">, "type" | "value" | "defaultValue" | "onChange" | "min" | "max" | "step"> & {
  /** Dùng trong form gửi thẳng lên máy chủ: kèm `name`, máy chủ nhận số thuần (1234567). */
  defaultValue?: Money;
  /** Dùng khi component cha giữ giá trị: kèm `onValueChange`; ô trống trả về null. */
  value?: Money;
  onValueChange?: (value: number | null) => void;
  /** Số chữ số lẻ sau dấu phẩy; 0 là chỉ nhận đồng chẵn. */
  decimals?: number;
};

const sameMoney = (text: string, value: Money, decimals: number) =>
  parseMoneyText(text) === parseMoneyText(moneyToText(value, decimals));

/** Ô nhập tiền dùng chung cho mọi phân hệ: tự chấm hàng nghìn khi gõ, có đuôi VNĐ. */
export function MoneyInput({ className, decimals = 2, defaultValue, name, onValueChange, value, ...props }: MoneyInputProps) {
  const controlled = value !== undefined;
  const input = useRef<HTMLInputElement>(null);
  // `raw` giữ nguyên giá trị gốc cho tới khi người dùng sửa, tránh làm tròn ngoài ý muốn.
  const [state, setState] = useState<{ text: string; raw: Money; caret: number | null }>(() => ({
    text: moneyToText(controlled ? value : defaultValue, decimals),
    raw: defaultValue,
    caret: null,
  }));
  const text = controlled && !sameMoney(state.text, value, decimals) ? moneyToText(value, decimals) : state.text;
  const latestDefault = useRef(defaultValue);

  const apply = (next: string, caret: number) => {
    const number = parseMoneyText(next);
    setState({ text: next, raw: number, caret });
    onValueChange?.(number);
  };

  useEffect(() => { latestDefault.current = defaultValue; }, [defaultValue]);

  // Form tự xóa sau khi lưu (hoặc nút reset): ô tiền phải về giá trị ban đầu như các ô khác.
  useEffect(() => {
    const form = input.current?.form;
    if (!form || controlled) return;
    const reset = () => setTimeout(() => setState({
      text: moneyToText(latestDefault.current, decimals),
      raw: latestDefault.current,
      caret: null,
    }), 0);
    form.addEventListener("reset", reset);
    return () => form.removeEventListener("reset", reset);
  }, [controlled, decimals]);

  // Chấm thêm/bớt làm lệch con trỏ: đặt lại theo số ký tự thật đứng trước nó.
  useLayoutEffect(() => {
    if (state.caret === null || document.activeElement !== input.current) return;
    let position = 0;
    for (let seen = 0; position < text.length && seen < state.caret; position += 1) {
      if (text[position] !== ".") seen += 1;
    }
    input.current?.setSelectionRange(position, position);
  }, [state, text]);

  return (
    <div className={`money-input ${className ?? ""}`}>
      <input
        {...props}
        autoComplete="off"
        inputMode={decimals ? "decimal" : "numeric"}
        onChange={(event) => {
          const { selectionStart, value: typed } = event.target;
          const next = formatMoneyText(typed, decimals);
          const before = typed.slice(0, selectionStart ?? typed.length);
          apply(next, formatMoneyText(before, decimals).replace(/\./g, "").length);
        }}
        onFocus={(event) => {
          props.onFocus?.(event);
          // Ô đang là 0: gõ số mới là thay luôn, không phải xóa số 0.
          if (text === "0") event.target.select();
        }}
        onKeyDown={(event) => {
          props.onKeyDown?.(event);
          const { selectionStart: start, selectionEnd: end } = event.currentTarget;
          if (start === null || start !== end) return;
          // Xóa ngay tại dấu chấm thì xóa chữ số bên cạnh.
          if (event.key === "Backspace" && text[start - 1] === ".") event.currentTarget.setSelectionRange(start - 1, start - 1);
          if (event.key === "Delete" && text[start] === ".") event.currentTarget.setSelectionRange(start + 1, start + 1);
        }}
        onPaste={(event) => {
          const { selectionStart, selectionEnd, value: current } = event.currentTarget;
          if (current && current !== "0" && !(selectionStart === 0 && selectionEnd === current.length)) return;
          event.preventDefault();
          const next = pastedMoneyText(event.clipboardData.getData("text"), decimals);
          if (next) apply(next, next.length);
        }}
        ref={input}
        type="text"
        value={text}
      />
      <span aria-hidden="true">VNĐ</span>
      {name ? <input disabled={props.disabled} name={name} type="hidden" value={String((controlled ? value : state.raw) ?? "")} /> : null}
    </div>
  );
}
