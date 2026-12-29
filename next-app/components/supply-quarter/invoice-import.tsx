"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { checkExistingInvoices, saveInvoicesAction } from "@/app/(protected)/supplies/quarter-actions";
import { parseInvoiceText, type ParsedInvoice, type PdfPageText } from "@/lib/supply-invoice-parser";
import { bestMatch, itemKey, rankCandidates, suggestSplit, type SplitPart } from "@/lib/supply-quarter/matching";
import { MoneyInput } from "@/components/money-input";

type Candidate = { id: string; name: string; key: string; category?: string; unit: string; qtyOrder: number; unitPrice: number };
type DraftLine = ParsedInvoice["lines"][number] & { proposalLineId: string | null; score: number | null; removed?: boolean; splitFrom?: string };
type DraftInvoice = Omit<ParsedInvoice, "lines"> & {
  fileName: string;
  file: File;
  lines: DraftLine[];
  include: boolean;
  duplicateNote: string;
  error?: string;
};

const money = (value: number) => Math.round(value).toLocaleString("vi-VN");
const qtyText = (value: number) => Number(value.toFixed(2)).toLocaleString("vi-VN");

/** Chia một dòng hoá đơn thành nhiều dòng theo số lượng; tiền chia theo tỷ lệ, dòng đầu nhận phần làm tròn. */
function splitDraftLine(line: DraftLine, parts: { proposalLineId: string | null; qty: number }[]): DraftLine[] {
  const out: DraftLine[] = [];
  let restTotal = line.totalWithVat;
  let restAmount = line.amount;
  parts.forEach((part, index) => {
    const last = index === parts.length - 1;
    const ratio = line.quantity ? part.qty / line.quantity : 0;
    const totalWithVat = last ? restTotal : Math.round(line.totalWithVat * ratio);
    const amount = last ? restAmount : Math.round(line.amount * ratio);
    restTotal -= totalWithVat;
    restAmount -= amount;
    out.push({ ...line, quantity: part.qty, totalWithVat, amount, proposalLineId: part.proposalLineId, score: part.proposalLineId ? 1 : null, splitFrom: line.name });
  });
  return out;
}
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
  bought = {},
}: {
  year: number;
  quarter: number;
  candidates: Candidate[];
  aliases: Record<string, string>;
  /** Số đã mua trong quý từ các lượt nhập trước, theo mặt hàng đề xuất. */
  bought?: Record<string, number>;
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

  // Số còn cần của từng mặt hàng đề xuất sau các dòng đang ghép (âm = dư).
  const remaining = useMemo(() => {
    const map = new Map(candidates.map((item) => [item.id, item.qtyOrder - (bought[item.id] ?? 0)]));
    for (const invoice of drafts) {
      if (!invoice.include || invoice.error) continue;
      for (const line of invoice.lines) {
        if (line.removed || line.promotional || !line.proposalLineId) continue;
        map.set(line.proposalLineId, (map.get(line.proposalLineId) ?? 0) - line.quantity);
      }
    }
    return map;
  }, [drafts, candidates, bought]);

  // Gợi ý chia dòng: hàng cùng nhóm (túi rác, khăn lau…) mà mặt hàng đang ghép đã đủ, mặt hàng khác còn thiếu.
  const splitHints = useMemo(() => {
    const working = new Map(remaining);
    const hints = new Map<string, SplitPart[]>();
    drafts.forEach((invoice, invoiceIndex) => {
      if (!invoice.include || invoice.error) return;
      invoice.lines.forEach((line, lineIndex) => {
        if (line.removed || line.promotional) return;
        const parts = suggestSplit({ name: line.name, quantity: line.quantity, candidateId: line.proposalLineId }, candidates, working);
        if (parts) hints.set(`${invoiceIndex}:${lineIndex}`, parts);
      });
    });
    return hints;
  }, [drafts, candidates, remaining]);

  const applySplit = (invoiceIndex: number, lineIndex: number, parts: { proposalLineId: string | null; qty: number }[]) =>
    setDrafts((current) => current.map((item, index) => {
      if (index !== invoiceIndex) return item;
      const lines = [...item.lines];
      lines.splice(lineIndex, 1, ...splitDraftLine(item.lines[lineIndex], parts));
      return { ...item, lines };
    }));

  const applyAllHints = () => {
    // Áp từ cuối lên để chỉ số dòng không lệch.
    const entries = [...splitHints.entries()].map(([key, parts]) => ({ key: key.split(":").map(Number), parts })).sort((a, b) => b.key[0] - a.key[0] || b.key[1] - a.key[1]);
    setDrafts((current) => {
      const next = current.map((item) => ({ ...item, lines: [...item.lines] }));
      for (const { key: [invoiceIndex, lineIndex], parts } of entries) {
        const invoice = next[invoiceIndex];
        invoice.lines.splice(lineIndex, 1, ...splitDraftLine(invoice.lines[lineIndex], parts.map((part) => ({ proposalLineId: part.candidateId || null, qty: part.qty }))));
      }
      return next;
    });
  };

  const manualSplit = (invoiceIndex: number, lineIndex: number) => {
    const line = drafts[invoiceIndex].lines[lineIndex];
    const answer = window.prompt(`Tách bao nhiêu (trên ${line.quantity} ${line.unit}) sang một dòng mới để ghép với mặt hàng khác?`, "");
    const amount = Number(String(answer ?? "").replace(",", "."));
    if (!answer || !(amount > 0 && amount < line.quantity)) return;
    applySplit(invoiceIndex, lineIndex, [{ proposalLineId: line.proposalLineId, qty: line.quantity - amount }, { proposalLineId: null, qty: amount }]);
  };

  const nameOf = (id: string) => candidates.find((item) => item.id === id)?.name ?? "Ngoài đề xuất";
  const stillShort = candidates.filter((item) => (remaining.get(item.id) ?? 0) > 0);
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

  const needLabel = (id: string) => {
    const left = remaining.get(id) ?? 0;
    return left > 0 ? `còn cần ${qtyText(left)}` : left < 0 ? `dư ${qtyText(-left)}` : "đủ";
  };
  const optionsFor = (line: DraftLine) => {
    const ranked = rankCandidates(line.name, candidates, aliasMap, 5);
    return (
      <>
        <option value="">— Ngoài đề xuất —</option>
        {ranked.length ? (
          <optgroup label="Gợi ý (cùng loại / giống tên)">
            {ranked.map(({ candidate }) => <option key={`s-${candidate.id}`} value={candidate.id}>★ {candidate.name} · {needLabel(candidate.id)}</option>)}
          </optgroup>
        ) : null}
        {(["VPP", "DCVS"] as const).map((category) => byCategory(category).length ? (
          <optgroup key={category} label={category === "VPP" ? "Văn phòng phẩm" : "Dụng cụ vệ sinh"}>
            {byCategory(category).filter((item) => !ranked.some((r) => r.candidate.id === item.id)).map((item) => <option key={item.id} value={item.id}>{item.name} · {needLabel(item.id)}</option>)}
          </optgroup>
        ) : null)}
      </>
    );
  };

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

      {drafts.length && (splitHints.size || stillShort.length) ? (
        <div className="sq-plan">
          {splitHints.size ? (
            <p className="sq-info">
              💡 {splitHints.size} dòng nên chia cho mặt hàng cùng loại còn thiếu (vd. khăn lau, túi rác cùng cỡ).
              <button className="secondary-button" onClick={applyAllHints} type="button">Áp dụng tất cả gợi ý</button>
            </p>
          ) : null}
          {stillShort.length ? (
            <details>
              <summary>Còn {stillShort.length} mặt hàng đề xuất chưa đủ sau lượt này</summary>
              <span className="sq-chips">
                {stillShort.map((item) => <span className="sq-chip sq-chip--short" key={item.id}>{item.name} · thiếu {qtyText(remaining.get(item.id) ?? 0)} {item.unit}</span>)}
              </span>
            </details>
          ) : null}
        </div>
      ) : null}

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
                          <MoneyInput aria-label={`Đơn giá gồm thuế ${line.name}`} className="sq-input-money" onValueChange={(value) => updateLine(invoiceIndex, lineIndex, { unitPriceWithVat: value ?? 0 })} value={line.unitPriceWithVat} />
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
                              {optionsFor(line)}
                            </select>
                          )}
                          {line.proposalLineId && line.score !== null && line.score < 0.7 ? <small className="sq-warn-inline">Ghép chưa chắc — kiểm tra lại</small> : null}
                          {!line.promotional && line.proposalLineId && !line.removed ? (
                            <small className={(remaining.get(line.proposalLineId) ?? 0) < 0 ? "sq-warn-inline" : "sq-muted"}>
                              Đề xuất {qtyText(candidates.find((item) => item.id === line.proposalLineId)?.qtyOrder ?? 0)} · {needLabel(line.proposalLineId)}
                            </small>
                          ) : null}
                          {line.splitFrom ? <small className="sq-muted">Tách từ dòng “{line.splitFrom.slice(0, 40)}”</small> : null}
                          {splitHints.get(`${invoiceIndex}:${lineIndex}`) ? (() => {
                            const parts = splitHints.get(`${invoiceIndex}:${lineIndex}`)!;
                            return (
                              <span className="sq-hint-split">
                                💡 Gợi ý chia: {parts.map((part) => `${qtyText(part.qty)} → ${part.candidateId ? nameOf(part.candidateId) : "ngoài đề xuất"}`).join(" · ")}
                                <button className="text-button" onClick={() => applySplit(invoiceIndex, lineIndex, parts.map((part) => ({ proposalLineId: part.candidateId || null, qty: part.qty })))} type="button">Áp dụng</button>
                              </span>
                            );
                          })() : null}
                        </td>
                        <td className="sq-line-tools">
                          {!line.promotional && !line.removed && line.quantity > 1 ? (
                            <button className="text-button" onClick={() => manualSplit(invoiceIndex, lineIndex)} title="Tách dòng để ghép một phần với mặt hàng khác" type="button">Tách</button>
                          ) : null}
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
