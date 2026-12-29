import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";

const ts = createRequire(new URL("../next-app/package.json", import.meta.url))("typescript");
const source = await readFile(new URL("../next-app/lib/money-input.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { formatMoneyText, moneyToText, parseMoneyText, pastedMoneyText } = await import(`data:text/javascript,${encodeURIComponent(outputText)}`);

// Gõ
for (const [raw, expected] of [["1000000", "1.000.000"], ["1.0000", "10.000"], ["1.234.567", "1.234.567"], ["1234,5", "1.234,5"], ["1234,", "1.234,"],
  ["1234,567", "1.234,56"], ["007", "7"], ["0", "0"], ["", ""], ["abc", ""], [",5", "0,5"]]) assert.equal(formatMoneyText(raw), expected, raw);
assert.equal(formatMoneyText("1234,5", 0), "1.234");
// Đọc lại
for (const [text, expected] of [["1.000.000", 1000000], ["1.234.567,89", 1234567.89], ["1.234,", 1234], ["", null], ["0", 0]]) assert.equal(parseMoneyText(text), expected, text);
// Số đã lưu
for (const [value, expected] of [[18500000, "18.500.000"], ["18500000.00", "18.500.000"], ["1234.50", "1.234,5"], [0, "0"], [null, ""], [undefined, ""], [NaN, ""], [1234567.899, "1.234.567,9"]]) assert.equal(moneyToText(value), expected, String(value));
// Dán
for (const [raw, expected] of [["1.234.567 đ", "1.234.567"], ["1,234,567", "1.234.567"], ["1234567.89", "1.234.567,89"], ["1.234.567,89", "1.234.567,89"], ["1,234,567.50 VND", "1.234.567,50"], ["1.000", "1.000"], ["", ""]]) assert.equal(pastedMoneyText(raw), expected, raw);

// Không để ô tiền nào quay lại kiểu number (bỏ qua giao diện VPP cũ đã ẩn).
const root = new URL("../next-app/", import.meta.url);
const files = (await Promise.all(["components", "app"].map(async (dir) => (await readdir(new URL(dir, root), { recursive: true })).filter((name) => name.endsWith(".tsx")).map((name) => `${dir}/${name}`)))).flat();
for (const file of files) {
  if (file.endsWith("supply-forms.tsx")) continue;
  const text = await readFile(new URL(file.split("/").map(encodeURIComponent).join("/"), root), "utf8");
  for (const [tag] of text.matchAll(/<input\b[\s\S]*?\/>/g)) {
    if (/type="number"/.test(tag)) assert.doesNotMatch(tag, /price|cost|amount|recovery_value/i, `${file}: dùng MoneyInput cho ô tiền`);
  }
}
console.log("money-input: OK");
