"use client";
// Mỗi dịch vụ một dòng: hạn hiện tại, tình trạng, hóa đơn gần nhất và thao tác gia hạn.
import { useContext, type ComponentProps } from "react";
import { ActionSuccessContext, useActionToast } from "@/components/action-toast";
import { deleteItEntity } from "@/app/(protected)/it-costs/actions";
import { ConfirmAction, ModalTrigger } from "@/components/app-modal";
import { ItCostImport } from "@/components/it-cost-import";
import { ItPeriodForm, ItServiceForm } from "@/components/it-cost-forms";
import type { ItCategory, ItPeriod, ItService } from "@/lib/it-costs";
import { renewalAction, type buildItServiceRows } from "@/lib/it-service-status";
import { formatDate, formatMoney } from "@/lib/format";

export type ItServiceTableRow = ReturnType<typeof buildItServiceRows<ItService, ItPeriod>>[number];

/** Dòng bị xóa biến mất ngay khi danh sách làm mới, nên báo kết quả và đóng popup cha trước khi trả về. */
function DeleteItem(props: Omit<ComponentProps<typeof ConfirmAction>, "action">) {
  const { showToast } = useActionToast(), closeParent = useContext(ActionSuccessContext);
  return (
    <ConfirmAction
      {...props}
      action={async (form) => {
        const result = await deleteItEntity(form);
        if (result.success) {
          showToast(result.success);
          closeParent();
        }
        return result;
      }}
    />
  );
}

export function ItServiceTable({ rows, categories, services, periods, manage, importable, canDelete }: {
  rows: ItServiceTableRow[]; categories: ItCategory[]; services: ItService[]; periods: ItPeriod[]; manage: boolean; importable: boolean; canDelete: boolean;
}) {
  if (!rows.length) return <p className="muted">Chưa có dịch vụ phù hợp.</p>;
  return (
    <div className="table-wrap it-service-table">
      <table>
        <thead>
          <tr><th>Dịch vụ</th><th>Thời hạn</th><th>Tình trạng</th><th>Lần chi gần nhất</th><th>Thao tác</th></tr>
        </thead>
        <tbody>
          {rows.map(({ service, periods: own, status, extra }) => {
            const shown = status.current ?? status.last, due = status.state === "expired" || status.state === "soon";
            return (
              <tr key={service.id}>
                <td>
                  <strong>{service.name}</strong>
                  <small>{[categories.find((c) => c.id === service.category_id)?.name, service.provider].filter(Boolean).join(" · ")}</small>
                </td>
                <td data-label="Thời hạn">{shown ? <>{formatDate(shown.starts_on)} → <strong>{formatDate(shown.expires_on)}</strong></> : "—"}</td>
                <td className="it-service-status">
                  <span className={`status-pill ${status.className}`}>{status.label}</span>
                  {due ? <small>{renewalAction(extra?.contract)}</small> : null}
                </td>
                <td data-label="Lần chi gần nhất">
                  {extra ? formatMoney(extra.last_amount) : "—"}
                  {extra ? (
                    <small>
                      {formatDate(extra.last_on)}
                      {extra.document_id ? <> · <a className="it-nowrap" href={`/api/it-costs/documents/${extra.document_id}`} target="_blank" rel="noreferrer">Xem PDF</a></> : null}
                    </small>
                  ) : null}
                </td>
                <td className="it-service-actions">
                  <div className="it-row-actions">
                    {manage && importable && due ? (
                      <ItCostImport categories={categories} services={services} periods={periods} renewService={service} label="Nhập hóa đơn gia hạn" className="text-button" />
                    ) : null}
                    <ModalTrigger title={`Thời hạn: ${service.name}`} triggerLabel={status.last ? "Thời hạn" : "Bổ sung ngày hạn"} triggerClassName="text-button">
                      {own.length ? (
                        <div className="it-period-list">
                          {own.map((p) => (
                            <div key={p.id}>
                              <span>
                                {formatDate(p.starts_on)} → {formatDate(p.expires_on)}
                                {p.status === "active" ? ` · nhắc trước ${p.remind_days} ngày` : p.status === "cancelled" ? " · đã hủy" : " · đã thay thế"}
                              </span>
                              {manage ? (
                                <ModalTrigger title="Sửa thời hạn" triggerLabel="Sửa" triggerClassName="text-button" closeParentOnSuccess>
                                  <ItPeriodForm services={services} initial={p} />
                                </ModalTrigger>
                              ) : null}
                              {manage && canDelete ? (
                                <DeleteItem
                                  title="Xóa thời hạn này?"
                                  fields={{ kind: "period", id: p.id, version: p.version }}
                                  description={`Xóa kỳ ${formatDate(p.starts_on)} → ${formatDate(p.expires_on)} của “${service.name}”. Khoản chi và hóa đơn vẫn được giữ.`}
                                />
                              ) : null}
                            </div>
                          ))}
                        </div>
                      ) : null}
                      {manage ? (
                        <>
                          <h3>{status.last ? "Ghi nhận kỳ gia hạn mới" : "Nhập thời hạn sử dụng"}</h3>
                          <ItPeriodForm services={services} renew={status.last ?? undefined} serviceId={service.id} />
                        </>
                      ) : null}
                    </ModalTrigger>
                    {manage ? (
                      <ModalTrigger title="Sửa dịch vụ CNTT" triggerLabel="Sửa" triggerClassName="text-button">
                        <ItServiceForm categories={categories} initial={service} />
                      </ModalTrigger>
                    ) : null}
                    {manage && canDelete ? (
                      <DeleteItem
                        title="Xóa dịch vụ này?" triggerAriaLabel={`Xóa ${service.name}`}
                        fields={{ kind: "service", id: service.id, version: service.version }}
                        description={`Xóa “${service.name}” và các thời hạn của dịch vụ này, không khôi phục được. ${extra
                          ? `Dịch vụ này đã có khoản chi (gần nhất ${formatMoney(extra.last_amount)}). Khoản chi và hóa đơn vẫn được giữ và vẫn tính vào báo cáo. Nếu khoản chi cũng nhập nhầm, vào Chi phí & hóa đơn để hủy.`
                          : "Dịch vụ này chưa có khoản chi nên tổng chi phí không đổi."}`}
                      />
                    ) : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
