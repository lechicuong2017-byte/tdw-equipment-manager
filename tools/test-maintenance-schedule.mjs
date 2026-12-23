import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(new URL("../next-app/package.json", import.meta.url));
const ts = require("typescript");
const source = await readFile(new URL("../next-app/lib/maintenance-schedule.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { addDays, maintenanceAddMonths, nextMaintenanceDueDate } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
);

assert.equal(maintenanceAddMonths("2027-01-31", 1), "2027-02-28");
assert.equal(maintenanceAddMonths("2028-01-31", 1), "2028-02-29");
assert.equal(maintenanceAddMonths("2026-12-19", 1), "2027-01-19");
assert.equal(addDays("2026-12-28", 7), "2027-01-04");

// Quá hạn vài ngày: sang đúng kỳ kế tiếp, giữ ngày trong tháng.
assert.equal(nextMaintenanceDueDate("2026-12-19", "QUARTERLY", "2026-12-23"), "2027-03-19");
// Chưa đến hạn vẫn được dời thêm một kỳ.
assert.equal(nextMaintenanceDueDate("2027-01-17", "MONTHLY", "2026-12-23"), "2027-02-17");
// Bỏ lỡ nhiều kỳ: hạn mới phải ở tương lai, kể cả khi trùng đúng hôm nay.
assert.equal(nextMaintenanceDueDate("2026-08-23", "MONTHLY", "2026-12-23"), "2027-01-23");
// Kẹp cuối tháng tính từ hạn gốc, không bị trôi dần về ngày 28.
assert.equal(nextMaintenanceDueDate("2026-12-31", "MONTHLY", "2027-03-01"), "2027-03-31");
assert.equal(nextMaintenanceDueDate("2024-02-29", "YEARLY", "2026-12-23"), "2027-02-28");
assert.equal(nextMaintenanceDueDate("2026-12-19", "WEEKLY", "2026-12-23"), null);

console.log("Maintenance schedule checks passed.");
