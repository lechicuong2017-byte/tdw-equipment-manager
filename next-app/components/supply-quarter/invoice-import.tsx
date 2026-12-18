"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { checkExistingInvoices, saveInvoicesAction } from "@/app/(protected)/supplies/quarter-actions";
import { parseInvoiceText, type ParsedInvoice, type PdfPageText } from "@/lib/supply-invoice-parser";
import { bestMatch, itemKey } from "@/lib/supply-quarter/matching";

type Candidate = { id: string; name: string; key: string; category?: string; unit: string; qtyOrder: number; unitPrice: number };
type DraftLine = ParsedInvoice["lines"][number] & { proposalLineId: string | null; score: number | null; removed?: boolean };
type DraftInvoice = Omit<ParsedInvoice, "lines"> & {
  fileName: string;
  file: File;
  lines: DraftLine[];
  include: boolean;
  duplicateNote: string;
  error?: string;
};

const money = (value: number) => Math.round(value).toLocaleString("vi-VN");
const MAX_FILES = 10;

async function readPdf(file: File): Promise<PdfPageText[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, useWorkerFetch: false }).promise;
  const pages: PdfPageText[] = [];
  for (let index = 1; index <= doc.numPages; index += 1) {
    const content = await (await doc.getPage(index)).getTextContent();
    pages.push({
      items: content.items
        .filter((item): item is typeof item & { str: string; transform: number[]; width: number } => "str" in item)
        .map((item) => ({ str: item.str, x: item.transform[4], y: item.transform[5], w: item.width })),
    });
  }
  await doc.destroy();
  return pages;
}

export function InvoiceImport({
  year,
  quarter,
  candidates,
  aliases,
}: {
  year: number;
  quarter: number;
  candidates: Candidate[];
  aliases: Record<string, string>;
}) {
  const router = useRouter();
  const [drafts, setDrafts] = useState<DraftInvoice[]>([]);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [pending, startTransition] = useTransition();
  const aliasMap = new Map(Object.entries(aliases));
  const byCategory = (category: string) => candidates.filter((item) => item.category === category);

  const onFiles = async (list: FileList | null) => {
    setError("");
    setMessage("");
    const files = [...(list ?? [])].filter((file) => /\.pdf$/i.test(file.name));
    if (!files.length) return;
    if (files.length + drafts.length > MAX_FILES) {
      setError(`Tối đa ${MAX_FILES} file mỗi lần (đang có ${drafts.length}).`);
      return;
    }
    const parsed: DraftInvoice[] = [];
    for (const [index, file] of files.entries()) {
      setProgress(`Đang đọc ${index + 1}/${files.length}: ${file.name}`);
      try {
        const invoice = parseInvoiceText(await readPdf(file));
        parsed.push({
          ...invoice,
          fileName: file.name,
          file,
          include: true,
          duplicateNote: "",
          lines: invoice.lines.map((line) => {
            const match = line.promotional ? null : bestMatch(line.name, candidates, aliasMap);
            return { ...line, proposalLineId: match?.candidate.id ?? null, score: match ? match.score : null };
          }),
        });
      } catch (readError) {
        parsed.push({
          sellerName: "", sellerTaxCode: "", invoiceSerial: "", invoiceNo: "", invoiceDate: "", totalAmount: null, totalBeforeVat: null, vatAmount: null,
          warnings: [], lines: [], fileName: file.name, file, include: false, duplicateNote: "",
          error: readError instanceof Error ? readError.message : "Không đọc được file",
        });
      }
    }
    setProgress("Đang kiểm tra trùng…");
    const all = [...drafts, ...parsed];
    // Trùng trong cùng lượt: cùng người bán, cùng tổng tiền, cùng danh sách hàng → giữ tờ đầu.
    all.forEach((invoice, index) => {
      if (invoice.duplicateNote) return;
      const signature = (item: DraftInvoice) => `${item.sellerTaxCode}|${item.totalAmount}|${item.lines.map((line) => `${itemKey(line.name)}:${line.quantity}`).sort().join(",")}`;
      const earlier = all.slice(0, index).find((other) => other.lines.length && signature(other) === signature(invoice));
      if (earlier && invoice.lines.length) {
        invoice.duplicateNote = `Có thể trùng với hoá đơn ${earlier.invoiceSerial} #${earlier.invoiceNo} (${earlier.fileName}) — cùng người bán, cùng hàng, cùng tổng tiền. Đã tạm bỏ chọn.`;
        invoice.include = false;
      }
    });
    const check = await checkExistingInvoices(all.map((item) => ({ sellerTaxCode: item.sellerTaxCode, invoiceSerial: item.invoiceSerial, invoiceNo: item.invoiceNo })));
    if (check.ok) {
      for (const invoice of all) {
        const hit = check.data.find((item) => item.key === `${invoice.sellerTaxCode}|${invoice.invoiceSerial}|${invoice.invoiceNo}`);
        if (hit) {
          invoice.duplicateNote = `Hoá đơn này đã được ghi nhận ở ${hit.period}.`;
          invoice.include = false;
        }
      }
    }
    setDrafts(all);
    setProgress("");
  };

  const update = (invoiceIndex: number, patch: Partial<DraftInvoice>) =>
    setDrafts((current) => current.map((item, index) => (index === invoiceIndex ? { ...item, ...patch } : item)));
  const updateLine = (invoiceIndex: number, lineIndex: number, patch: Partial<DraftLine>) =>
    setDrafts((current) => current.map((item, index) => {
      if (index !== invoiceIndex) return item;
      return {
        ...item,
        lines: item.lines.map((line, i) => {
          if (i !== lineIndex) return line;
          const next = { ...line, ...patch };
          if (patch.quantity !== undefined || patch.unitPriceWithVat !== undefined) {
            next.totalWithVat = Math.round(next.quantity * next.unitPriceWithVat);
            next.amount = next.vatRate ? Math.round(next.totalWithVat / (1 + next.vatRate)) : next.totalWithVat;
            next.unitPrice = next.quantity ? Math.round((next.amount / next.quantity) * 100) / 100 : 0;
          }
          return next;
        }),
      };
    }));

  const included = drafts.filter((item) => item.include && !item.error);
  const matchedLines = included.flatMap((item) => item.lines.filter((line) => !line.removed && !line.promotional));
  const unmatched = matchedLines.filter((line) => !line.proposalLineId).length;

  const save = () => {
    if (!included.length) {
      setError("Chưa chọn hoá đơn nào để lưu.");
      return;
    }
    setError("");
    const data = new FormData();
    data.set("year", String(year));
    data.set("quarter", String(quarter));
    data.set("payload", JSON.stringify(included.map((invoice) => ({
      fileName: invoice.fileName,
      sellerName: invoice.sellerName,
      sellerTaxCode: invoice.sellerTaxCode,
      invoiceSerial: invoice.invoiceSerial,
      invoiceNo: invoice.invoiceNo,
      invoiceDate: invoice.invoiceDate,
      totalBeforeVat: invoice.totalBeforeVat,
      vatAmount: invoice.vatAmount,
      totalAmount: invoice.totalAmount,
      lines: invoice.lines.filter((line) => !line.removed).map((line) => ({
        lineNo: line.lineNo,
        name: line.name,
        unit: line.unit,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        amount: line.amount,
        vatRate: line.vatRate,
        totalWithVat: line.totalWithVat,
        unitPriceWithVat: line.unitPriceWithVat,
        promotional: line.promotional,
        proposalLineId: line.proposalLineId,
      })),
    }))));
    for (const invoice of included) data.append("files", invoice.file);
    startTransition(async () => {
      const result = await saveInvoicesAction(data);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage(result.message ?? "Đã lưu.");
      setDrafts([]);
      router.refresh();
    });
  };

  const options = (
    <>
      <option value="">— Ngoài đề xuất —</option>
      {(["VPP", "DCVS"] as const).map((category) => byCategory(category).length ? (
        <optgroup key={category} label={category === "VPP" ? "Văn phòng phẩm" : "Dụng cụ vệ sinh"}>
          {byCategory(category).map((item) => <option key={item.id} value={item.id}>{item.name} ({item.qtyOrder} {item.unit})</option>)}
        </optgroup>
      ) : null)}
    </>
  );

  return (
    <div className="sq-import">
      {!candidates.length ? (
        <p className="sq-warn">⚠️ Quý {quarter}/{year} chưa có đề xuất — mọi dòng sẽ ghi “Ngoài đề xuất”. Nên nhập đề xuất trước để đối chiếu.</p>
      ) : null}
      <label className={`sq-drop ${pending ? "is-disabled" : ""}`}>
        <input accept="application/pdf,.pdf" disabled={pending || Boolean(progress)} multiple onChange={(event) => { void onFiles(event.target.files); event.target.value = ""; }} type="file" />
        <strong>Chọn hoặc kéo thả hoá đơn PDF</strong>
        <small>Tối đa {MAX_FILES} file mỗi lần · đọc ngay trên máy của bạn · ghi nhận vào Quý {quarter}/{year}</small>
      </label>
      {progress ? <p className="sq-hint">{progress}</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {message ? <p className="sq-ok" role="status">{message}</p> : null}

      {drafts.map((invoice, invoiceIndex) => {
        const sum = invoice.lines.filter((line) => !line.removed).reduce((total, line) => total + line.totalWithVat, 0);
        return (
          <section className={`sq-invoice ${invoice.include ? "" : "is-excluded"}`} key={`${invoice.fileName}-${invoiceIndex}`}>
            <header className="sq-invoice-head">
              <label className="sq-include">
                <input checked={invoice.include} disabled={Boolean(invoice.error)} onChange={(event) => update(invoiceIndex, { include: event.target.checked })} type="checkbox" />
                <span>
                  <strong>{invoice.sellerName || invoice.fileName}</strong>
                  <small>
                    {[invoice.invoiceSerial && `${invoice.invoiceSerial} #${invoice.invoiceNo}`, invoice.invoiceDate && invoice.invoiceDate.split("-").reverse().join("/"), invoice.sellerTaxCode && `MST ${invoice.sellerTaxCode}`, invoice.fileName].filter(Boolean).join(" · ")}
                  </small>
                </span>
              </label>
              <div className="sq-invoice-total">
                <strong>{money(invoice.totalAmount ?? sum)} đ</strong>
                {invoice.totalAmount !== null && Math.abs(sum - invoice.totalAmount) > 5 ? <small className="sq-warn-inline">Tổng dòng {money(sum)}</small> : null}
              </div>
              <button className="text-button text-danger" onClick={() => setDrafts((current) => current.filter((_, index) => index !== invoiceIndex))} type="button">Bỏ file</button>
            </header>
            {invoice.error ? <p className="form-error">{invoice.error}</p> : null}
            {invoice.duplicateNote ? <p className="sq-warn">⚠️ {invoice.duplicateNote}</p> : null}
            {invoice.warnings.map((item) => <p className="sq-warn" key={item}>⚠️ {item}</p>)}
            {invoice.lines.length ? (
              <div className="table-wrap">
                <table className="sq-table sq-table--compact">
                  <thead>
                    <tr>
                      <th>Hàng trên hoá đơn</th>
                      <th className="num">SL</th>
                      <th>ĐVT</th>
                      <th className="num">Đơn giá gồm thuế</th>
                      <th className="num">Thành tiền</th>
                      <th>Ghép với mặt hàng đề xuất</th>
                      <th aria-label="Bỏ dòng" />
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.lines.map((line, lineIndex) => (
                      <tr className={line.removed ? "is-removed" : line.promotional ? "is-promo" : ""} key={`${line.lineNo}-${lineIndex}`}>
                        <td>
                          <strong>{line.name}</strong>
                          {line.promotional ? <small className="sq-muted">Hàng khuyến mãi · không tính</small> : null}
                          {line.warnings.map((item) => <small className="sq-warn-inline" key={item}>{item}</small>)}
                        </td>
                        <td className="num">
                          <input className="sq-input-num" min={0} onChange={(event) => updateLine(invoiceIndex, lineIndex, { quantity: Number(event.target.value) || 0 })} type="number" value={line.quantity} />
                        </td>
                        <td>{line.unit}</td>
                        <td className="num">
                          <input className="sq-input-money" min={0} onChange={(event) => updateLine(invoiceIndex, lineIndex, { unitPriceWithVat: Number(event.target.value) || 0 })} type="number" value={line.unitPriceWithVat} />
                          {line.vatRate ? <small className="sq-muted">VAT {Math.round(line.vatRate * 100)}%</small> : null}
                        </td>
                        <td className="num">{money(line.totalWithVat)}</td>
                        <td>
                          {line.promotional ? <span className="sq-muted">—</span> : (
                            <select
                              className={`sq-match ${line.proposalLineId ? (line.score !== null && line.score < 0.7 ? "is-weak" : "is-ok") : "is-none"}`}
                              onChange={(event) => updateLine(invoiceIndex, lineIndex, { proposalLineId: event.target.value || null, score: 1 })}
                              value={line.proposalLineId ?? ""}
                            >
                              {options}
                            </select>
                          )}
                          {line.proposalLineId && line.score !== null && line.score < 0.7 ? <small className="sq-warn-inline">Ghép chưa chắc — kiểm tra lại</small> : null}
                        </td>
                        <td>
                          <button aria-label={line.removed ? "Lấy lại dòng" : "Bỏ dòng"} className="text-button" onClick={() => updateLine(invoiceIndex, lineIndex, { removed: !line.removed })} type="button">
                            {line.removed ? "↺" : "✕"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        );
      })}

      {drafts.length ? (
        <div className="sq-actions sq-actions--sticky">
          <span className="sq-muted">
            {included.length}/{drafts.length} hoá đơn · {matchedLines.length} dòng hàng
            {unmatched ? ` · ${unmatched} dòng ngoài đề xuất` : ""}
          </span>
          <button className="secondary-button" disabled={pending} onClick={() => setDrafts([])} type="button">Huỷ</button>
          <button className="primary-button" disabled={pending || !included.length} onClick={save} type="button">
            {pending ? "Đang lưu…" : `Ghi nhận ${included.length} hoá đơn vào Quý ${quarter}/${year}`}
          </button>
        </div>
      ) : null}
    </div>
  );
}
