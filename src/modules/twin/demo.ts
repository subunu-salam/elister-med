import "server-only";
import { tenantCol } from "@/core/db";
import { money, toDecimal128 } from "@/core/money";

/**
 * Demo data for every department of the Healthcare Twin, so each agent has something real to answer from.
 *
 * Only in demo mode (ELISTER_DEMO=1). Stored in the database (not generated per request), so it survives refreshes and redeploys.
 * The first visit fills the last 60 days plus the master lists (wards and beds, insurers, stock items, staff, the audit checklist);
 * after that, the first visit of each new day adds that day. A marker per organisation and day makes it run once, even when
 * several servers start at the same moment. Synthetic data only, linked to the demo clinic's existing synthetic patients and doctors.
 */

const DAY = 86400000;
const OFF = 4 * 3600000;
const BACKFILL = 60;
const ymdOf = (d: Date) => new Date(d.getTime() + OFF).toISOString().slice(0, 10);
const startOf = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00Z`) - OFF);
const aed = (v: number) => toDecimal128(money(Math.round(v * 100) / 100));

function rng(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  const next = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1));
  const pick = <T,>(xs: T[]) => xs[Math.floor(next() * xs.length)];
  const chance = (p: number) => next() < p;
  return { next, int, pick, chance };
}

const LAB_TESTS = [
  { code: "CBC", name: "Complete blood count", unit: "" }, { code: "HBA1C", name: "HbA1c", unit: "%" }, { code: "LIPID", name: "Lipid profile", unit: "mmol/L" },
  { code: "TSH", name: "TSH", unit: "mIU/L" }, { code: "VITD", name: "Vitamin D", unit: "ng/mL" }, { code: "LFT", name: "Liver function", unit: "U/L" },
  { code: "RFT", name: "Kidney function", unit: "umol/L" }, { code: "K", name: "Potassium", unit: "mmol/L" }, { code: "CRP", name: "CRP", unit: "mg/L" }, { code: "URINE", name: "Urine routine", unit: "" },
];
const RAD = [["X-ray", "Chest PA"], ["X-ray", "Knee AP/Lat"], ["Ultrasound", "Abdomen"], ["Ultrasound", "Pelvis"], ["CT", "Brain plain"], ["MRI", "Lumbar spine"], ["X-ray", "Hand"], ["Ultrasound", "Thyroid"]];
const DRUGS = [
  ["Paracetamol 500 mg", "1 tab", "TDS"], ["Amoxicillin 500 mg", "1 cap", "TDS"], ["Metformin 500 mg", "1 tab", "BD"], ["Atorvastatin 20 mg", "1 tab", "OD"], ["Omeprazole 20 mg", "1 cap", "OD"],
  ["Cetirizine 10 mg", "1 tab", "OD"], ["Ibuprofen 400 mg", "1 tab", "TDS"], ["Amlodipine 5 mg", "1 tab", "OD"], ["Vitamin D3 50,000 IU", "1 cap", "weekly"], ["Azithromycin 500 mg", "1 tab", "OD"],
  ["Salbutamol inhaler", "2 puffs", "PRN"], ["Losartan 50 mg", "1 tab", "OD"], ["Clotrimazole cream", "apply", "BD"], ["Ferrous sulfate 200 mg", "1 tab", "OD"],
];
const PAYERS = [["Daman", "DAMAN"], ["AXA Gulf", "AXA"], ["Neuron", "NEURON"], ["NAS", "NAS"], ["MetLife", "METLIFE"], ["Oman Insurance", "OIC"], ["NextCare", "NEXTCARE"]];
const SUPPLIERS = ["Gulf Drug LLC", "City Pharmacy Wholesale", "Al Zahrawi Medical", "Medline Middle East"];
const ROLES = ["Doctor", "Doctor", "Doctor", "Nurse", "Nurse", "Nurse", "Nurse", "Pharmacist", "Lab technician", "Radiographer", "Receptionist", "Receptionist", "Accountant", "Insurance coordinator", "Cleaner", "Driver"];
const FIRST = ["Aisha", "Omar", "Priya", "Rahul", "Fatima", "Joseph", "Maria", "Ahmed", "Sana", "Vinod", "Grace", "Hassan", "Anitha", "Khalid", "Divya", "Rashid", "Neha", "Yousef", "Lakshmi", "Ali"];
const LAST = ["Khan", "Nair", "Menon", "Al Mansoori", "Thomas", "Fernandes", "Hussain", "Pillai", "Rahman", "George", "Iyer", "Saeed", "Varghese", "Qureshi"];
const COMPLAINT_CATS = ["Waiting time", "Billing query", "Staff attitude", "Appointment changed", "Insurance rejection", "Parking"];
const ER_COMPLAINTS = ["Chest pain", "Fever", "Abdominal pain", "Shortness of breath", "Fall injury", "Laceration", "Vomiting", "Headache", "Allergic reaction"];
const PROCEDURES = ["Laparoscopic cholecystectomy", "Hernia repair", "Knee arthroscopy", "Tonsillectomy", "Cataract surgery", "Dental extraction under GA", "Excision of lipoma"];
const CHECKLIST = ["Infection control policy reviewed", "Fire drill this quarter", "Controlled drug register reconciled", "Hand hygiene audit", "Crash cart check log", "Staff BLS certificates valid", "Sharps disposal contract", "Patient rights displayed", "Medical records retention policy", "Cold-chain temperature logs", "DHA licence displayed", "Consent forms in Arabic and English", "Radiation safety badges", "Lab QC records", "Waste segregation audit", "Incident reporting training", "Emergency drug expiry check", "Privacy (PDPL) training", "Equipment maintenance log", "Generator test log", "Pharmacy storage temperatures", "Allergy alert process", "Fall risk assessment", "Patient ID wristbands", "Complaint handling SOP", "Antibiotic stewardship review", "Credentialing files complete", "Housekeeping checklist", "Elevator certificate", "Water tank cleaning"];

let running: Promise<void> | null = null;
let doneFor = "";

/** Fills anything missing. Cheap after the first call of the day (one in-memory check). Never throws. */
export async function ensureTwinDemo(orgId: string): Promise<void> {
  if (process.env.ELISTER_DEMO !== "1") return;
  const today = ymdOf(new Date());
  if (doneFor === `${orgId}:${today}`) return;
  running ??= fill(orgId, today).then(() => { doneFor = `${orgId}:${today}`; }).catch((e) => console.error("twin demo", e)).finally(() => { running = null; });
  await running;
}

async function claim(orgId: string, key: string): Promise<boolean> {
  try { await tenantCol(orgId, "twin_demo").insertOne({ _id: `${orgId}:${key}`, at: new Date() } as never); return true; }
  catch { return false; } // duplicate key: already done (or being done by another server)
}

async function fill(orgId: string, today: string) {
  const col = (n: string) => tenantCol(orgId, n);
  const pts = (await col("patients").find({} as never, { projection: { _id: 1 }, limit: 400 })).map((p) => String(p._id));
  const docAgg = (await col("appointments").aggregate([{ $group: { _id: "$doctorId" } }, { $limit: 20 }] as never)) as { _id: string }[];
  let doctors = docAgg.map((d) => d._id).filter(Boolean);
  if (!doctors.length) doctors = (await col("staff").find({} as never, { projection: { _id: 1 }, limit: 10 })).map((s) => String(s._id));
  if (!pts.length || !doctors.length) return; // the clinic seed has not run yet; try again on the next visit

  if (await claim(orgId, "base")) await base(orgId);
  const masters = {
    beds: (await col("beds").find({} as never, { projection: { _id: 1 }, limit: 200 })).map((b) => String(b._id)),
    payers: (await col("payers").find({} as never, { projection: { _id: 1 }, limit: 50 })).map((b) => String(b._id)),
    items: (await col("inv_items").find({ category: "medicine" } as never, { projection: { _id: 1, name: 1 }, limit: 200 })) as unknown as { _id: string; name: string }[],
    theatres: (await col("theatres").find({} as never, { projection: { _id: 1 }, limit: 10 })).map((b) => String(b._id)),
    suppliers: (await col("suppliers").find({} as never, { projection: { _id: 1 }, limit: 20 })).map((b) => String(b._id)),
    employees: (await col("employees").find({} as never, { projection: { _id: 1 }, limit: 100 })).map((b) => String(b._id)),
  };

  const days = Array.from({ length: BACKFILL + 1 }, (_, i) => ymdOf(new Date(startOf(today).getTime() - (BACKFILL - i) * DAY + 12 * 3600000)));
  const have = new Set((await col("twin_demo").find({ _id: { $in: days.map((d) => `${orgId}:${d}`) } } as never, { projection: { _id: 1 } })).map((x) => String(x._id)));
  const todo = days.filter((d) => !have.has(`${orgId}:${d}`));
  if (!todo.length) return;
  // claim all missing days in one write; if another server got there first, leave it to that one
  try { await col("twin_demo").insertMany(todo.map((d) => ({ _id: `${orgId}:${d}`, at: new Date() })) as never); } catch { return; }
  const all: Record<string, Record<string, unknown>[]> = {};
  for (const d of todo) for (const [c, docs] of Object.entries(day(orgId, d, today, pts, doctors, masters))) (all[c] ??= []).push(...docs);
  for (const [c, docs] of Object.entries(all)) {
    for (let i = 0; i < docs.length; i += 2000) await col(c).insertMany(docs.slice(i, i + 2000) as never).catch((e) => console.error("twin demo insert", c, e?.message));
  }
  await refreshPositions(orgId, today);
}

async function base(orgId: string) {
  const col = (n: string) => tenantCol(orgId, n);
  const r = rng(`${orgId}:base`);
  const now = new Date();
  const ins = async (n: string, docs: Record<string, unknown>[]) => { if (docs.length && (await col(n).count({} as never)) === 0) await col(n).insertMany(docs as never); };

  await ins("wards", [{ _id: "demo-ward-gen", code: "GEN", name: "General ward" }, { _id: "demo-ward-day", code: "DAY", name: "Day care" }]);
  await ins("beds", Array.from({ length: 24 }, (_, i) => ({ _id: `demo-bed-${i + 1}`, wardId: i < 16 ? "demo-ward-gen" : "demo-ward-day", bedNo: `${i < 16 ? "G" : "D"}-${String(i + 1).padStart(2, "0")}`, status: "free" })));
  await ins("theatres", [{ _id: "demo-ot-1", name: "Theatre 1", code: "OT1" }, { _id: "demo-ot-2", name: "Theatre 2", code: "OT2" }]);
  await ins("payers", PAYERS.map(([name, code]) => ({ _id: `demo-payer-${code}`, name, code, kind: "insurer", active: true })));
  await ins("suppliers", SUPPLIERS.map((name, i) => ({ _id: `demo-sup-${i + 1}`, name, code: `SUP${i + 1}`, active: true })));
  await ins("inv_items", DRUGS.map(([name], i) => ({ _id: `demo-item-${i + 1}`, sku: `MED-${String(i + 1).padStart(3, "0")}`, name, category: "medicine", uom: "unit", reorderLevel: r.int(40, 120), reorderQty: 200, sellingPrice: aed(r.int(8, 90)), taxCode: "ZR", controlled: false, active: true })));
  const items = (await col("inv_items").find({ category: "medicine" } as never, { projection: { _id: 1, reorderLevel: 1 }, limit: 200 })) as unknown as { _id: string; reorderLevel: number }[];
  if ((await col("inv_batches").count({} as never)) === 0) {
    const batches = items.flatMap((it, i) => {
      const low = i % 5 === 1; // about one item in five below its reorder level
      return [0, 1].map((k) => ({
        _id: `demo-batch-${i}-${k}`, itemId: it._id, locationId: "main", batchNo: `B${2600 + i * 3 + k}`,
        expiry: new Date(now.getTime() + (k === 0 && i % 7 === 2 ? r.int(20, 85) : k === 0 && i % 11 === 4 ? -r.int(3, 20) : r.int(150, 700)) * DAY),
        qtyOnHand: low ? r.int(3, Math.max(5, Math.floor((it.reorderLevel ?? 50) / 3))) : r.int(80, 400), unitCost: aed(r.int(2, 40)), supplierId: `demo-sup-${(i % 4) + 1}`, receivedAt: new Date(now.getTime() - r.int(20, 200) * DAY),
      }));
    });
    await col("inv_batches").insertMany(batches as never);
  }
  await ins("employees", Array.from({ length: 42 }, (_, i) => {
    const role = ROLES[i % ROLES.length], clinical = ["Doctor", "Nurse", "Pharmacist", "Lab technician", "Radiographer"].includes(role);
    return {
      _id: `demo-emp-${i + 1}`, empNo: `E${1001 + i}`, name: `${FIRST[i % FIRST.length]} ${LAST[(i * 3) % LAST.length]}`, role, status: "active",
      joinDate: new Date(now.getTime() - r.int(60, 1800) * DAY),
      contract: { type: "unlimited", start: new Date(now.getTime() - r.int(60, 1800) * DAY), basic: aed(role === "Doctor" ? 32000 : clinical ? 9000 : 5500), allowances: [{ name: "Housing", amount: aed(2500) }] },
      ...(clinical ? { licence: { authority: "DHA", number: `DHA-${70000 + i}`, expiry: new Date(now.getTime() + (i % 9 === 3 ? r.int(10, 55) : r.int(120, 900)) * DAY) } } : {}),
      advanceBalance: aed(0),
    };
  }));
  await ins("leave_requests", Array.from({ length: 9 }, (_, i) => {
    const from = new Date(now.getTime() + r.int(-20, 30) * DAY);
    return { _id: `demo-leave-${i}`, employeeId: `demo-emp-${(i * 5) % 42 + 1}`, typeCode: r.pick(["ANNUAL", "SICK", "EMERGENCY"]), from: ymdOf(from), to: ymdOf(new Date(from.getTime() + 3 * DAY)), days: r.int(1, 5), status: i < 4 ? "pending" : "approved", requestedBy: "demo", reason: "Personal" };
  }));
  await ins("compliance_checklist", CHECKLIST.map((title, i) => ({ _id: `demo-chk-${i}`, title, authority: i % 3 ? "DHA" : "JCI", status: i % 6 === 0 ? "open" : i % 10 === 3 ? "in_progress" : "compliant", dueDate: new Date(now.getTime() + r.int(5, 60) * DAY), evidenceIds: [] })));
}

type Masters = { beds: string[]; payers: string[]; items: { _id: string; name: string }[]; theatres: string[]; suppliers: string[]; employees: string[] };

function day(orgId: string, ymd: string, today: string, pts: string[], doctors: string[], m: Masters): Record<string, Record<string, unknown>[]> {
  const r = rng(`${orgId}:${ymd}`);
  const d0 = startOf(ymd), age = Math.round((startOf(today).getTime() - d0.getTime()) / DAY), isToday = age === 0;
  const dow = new Date(d0.getTime() + OFF).getUTCDay();
  const busy = dow === 0 ? 0.35 : dow === 6 ? 0.75 : 1; // Sundays quiet, Saturdays lighter
  const at = (h1 = 8, h2 = 21) => new Date(d0.getTime() + (h1 * 60 + r.int(0, (h2 - h1) * 60)) * 60000);
  const n = (lo: number, hi: number) => Math.max(0, Math.round(r.int(lo, hi) * busy));
  const pt = () => r.pick(pts), doc = () => r.pick(doctors);
  const tag = ymd.replaceAll("-", "");
  const out: Record<string, Record<string, unknown>[]> = {};
  const push = (c: string, x: Record<string, unknown>) => { (out[c] ??= []).push(x); };

  // laboratory
  for (let i = 0; i < n(18, 30); i++) {
    const t = at(), tests = Array.from({ length: r.int(1, 3) }, () => r.pick(LAB_TESTS)).map((x) => ({ testId: `demo-${x.code}`, ...x }));
    const status = !isToday ? (r.chance(0.97) ? "released" : "cancelled") : r.pick(["ordered", "collected", "received", "processing", "resulted", "verified", "released", "released"]);
    const id = `demo-lab-${tag}-${i}`;
    push("lab_orders", { _id: id, number: `L${tag}${String(i + 1).padStart(3, "0")}`, encounterId: "demo", patientId: pt(), doctorId: doc(), priority: r.chance(0.06) ? "stat" : r.chance(0.12) ? "urgent" : "routine", tests, status, orderedAt: t, orderedBy: "demo", ...(status === "released" ? { releasedAt: new Date(t.getTime() + r.int(2, 26) * 3600000), releasedBy: "demo" } : {}) });
    if (r.chance(0.04)) push("lab_critical_alerts", { _id: `demo-crit-${tag}-${i}`, orderId: id, testName: "Potassium", value: r.chance(0.5) ? 6.4 : 2.7, flag: r.chance(0.5) ? "critical_high" : "critical_low", status: age <= 1 ? "open" : "acknowledged", at: t });
  }
  // radiology
  for (let i = 0; i < n(6, 11); i++) {
    const [modality, study] = r.pick(RAD), t = at();
    const status = !isToday ? "released" : r.pick(["ordered", "scheduled", "performed", "performed", "reported", "released"]);
    push("rad_orders", { _id: `demo-rad-${tag}-${i}`, number: `R${tag}${i + 1}`, encounterId: "demo", patientId: pt(), doctorId: doc(), modality, study, status, orderedAt: t, orderedBy: "demo", ...(status === "scheduled" ? { scheduledAt: at(14, 20) } : {}), ...(["reported", "released"].includes(status) ? { report: { findings: "No acute abnormality.", impression: "Normal study.", by: "demo", at: t } } : {}), ...(status === "released" ? { releasedAt: new Date(t.getTime() + r.int(1, 8) * 3600000) } : {}) });
  }
  // pharmacy
  for (let i = 0; i < n(25, 40); i++) {
    const t = at(), lines = Array.from({ length: r.int(1, 3) }, () => { const [name, dose, frequency] = r.pick(DRUGS); const item = m.items.find((x) => x.name === name); return { itemId: item?._id ?? "demo", name, dose, frequency, durationDays: r.int(3, 30), qty: r.int(6, 60), substitutionAllowed: true, dispensed: 0 }; });
    const status = !isToday ? (r.chance(0.94) ? "dispensed" : "cancelled") : r.pick(["signed", "signed", "verified", "partially_dispensed", "dispensed", "dispensed", "dispensed"]);
    const id = `demo-rx-${tag}-${i}`, patientId = pt();
    if (status === "dispensed") lines.forEach((l) => { l.dispensed = l.qty; });
    push("prescriptions", { _id: id, number: `P${tag}${i + 1}`, encounterId: "demo", patientId, doctorId: doc(), status, lines, alerts: [], createdBy: "demo", signedAt: t, createdAt: t, ...(status !== "signed" ? { verifiedBy: "demo", verifiedAt: new Date(t.getTime() + 600000) } : {}) });
    if (status === "dispensed") push("dispensings", { _id: `demo-disp-${tag}-${i}`, prescriptionId: id, encounterId: "demo", patientId, lines: lines.map((l) => ({ itemId: l.itemId, dispensedItemId: l.itemId, name: l.name, qty: l.qty, returned: 0, allocations: [], substitute: false, cogs: aed(l.qty * 1.5) })), idempotencyKey: id, at: new Date(t.getTime() + r.int(10, 60) * 60000), by: "demo", journalEntryId: "demo" });
  }
  if (age <= 3) for (let i = 0; i < r.int(0, 2); i++) push("refill_requests", { _id: `demo-refill-${tag}-${i}`, prescriptionId: `demo-rx-${tag}-0`, patientId: pt(), status: "pending", createdAt: at() });

  // inpatient, ER, theatre
  for (let i = 0; i < n(1, 3); i++) {
    const t = at(9, 20), stay = r.int(1, 5), discharged = age >= stay;
    push("admissions", { _id: `demo-adm-${tag}-${i}`, number: `A${tag}${i + 1}`, patientId: pt(), bedId: r.pick(m.beds) ?? "demo-bed-1", doctorId: doc(), reason: r.pick(["Observation", "Post-op care", "Dehydration", "Pneumonia", "Cellulitis"]), status: discharged ? "discharged" : "admitted", admittedAt: t, ...(discharged ? { dischargedAt: new Date(t.getTime() + stay * DAY), disposition: "home", summary: "Recovered well." } : {}), transfers: [], carePlans: [] });
  }
  for (let i = 0; i < n(8, 14); i++) {
    const t = at(0, 24), status = isToday ? r.pick(["waiting", "in_treatment", "disposed", "disposed"]) : "disposed";
    push("er_visits", { _id: `demo-er-${tag}-${i}`, number: `ER${tag}${i + 1}`, patientId: pt(), complaint: r.pick(ER_COMPLAINTS), arrivalAt: t, arrivalMode: r.pick(["walk-in", "ambulance", "private car"]), status, triage: { level: r.pick([2, 3, 3, 4, 4, 5]), by: "demo", at: t }, ...(status === "disposed" ? { disposition: { type: r.chance(0.12) ? "admit" : "discharge", note: "Stable", at: new Date(t.getTime() + 2 * 3600000), by: "demo" } } : {}) });
  }
  if (dow !== 0) for (let i = 0; i < r.int(1, 3); i++) {
    const s = at(8, 16), status = isToday ? r.pick(["scheduled", "in_theatre", "completed"]) : r.chance(0.95) ? "completed" : "cancelled";
    push("surgeries", { _id: `demo-surg-${tag}-${i}`, number: `S${tag}${i + 1}`, theatreId: r.pick(m.theatres) ?? "demo-ot-1", patientId: pt(), procedure: r.pick(PROCEDURES), surgeonId: doc(), team: [], start: s, end: new Date(s.getTime() + r.int(45, 150) * 60000), status, checklist: [], recovery: [], materials: [] });
  }

  // insurance
  for (let i = 0; i < n(15, 25); i++) {
    const total = r.int(180, 1600), status = age > 30 ? (r.chance(0.82) ? "paid" : r.chance(0.5) ? "rejected" : "partially_paid") : age > 7 ? r.pick(["submitted", "accepted", "accepted", "paid", "rejected"]) : r.pick(["draft", "validated", "submitted", "submitted"]);
    const paid = status === "paid" ? total : status === "partially_paid" ? Math.round(total * 0.6) : 0, out2 = ["submitted", "accepted", "partially_paid"].includes(status) ? total - paid : 0;
    const t = at();
    push("claims", { _id: `demo-claim-${tag}-${i}`, number: `C${tag}${i + 1}`, invoiceId: "demo", patientId: pt(), policyId: "demo", payerId: r.pick(m.payers) ?? "demo-payer-DAMAN", planId: "demo", status, version: 1, items: [{ serviceCode: "99213", name: "Consultation", qty: 1, gross: aed(total), patientShare: aed(0), payerShare: aed(total), diagnosisCodes: ["J06.9"] }], total: aed(total), outstanding: aed(out2), paid: aed(paid), writtenOff: aed(0), validationErrors: [], serviceDate: t, submissions: [], denials: status === "rejected" ? [{ reason: r.pick(["Pre-approval missing", "Diagnosis does not support service", "Duplicate claim", "Member not eligible"]), at: t, stage: "initial" }] : [], history: [], createdAt: t, createdBy: "demo" });
  }
  for (let i = 0; i < n(2, 4); i++) push("preauths", { _id: `demo-pa-${tag}-${i}`, patientId: pt(), policyId: "demo", serviceCodes: ["70450"], estimatedAmount: aed(r.int(800, 6000)), status: age > 2 ? (r.chance(0.85) ? "approved" : "rejected") : "requested", requestedAt: at(), requestedBy: "demo" });

  // supply
  if (r.chance(0.5) && m.items.length) push("purchase_orders", { _id: `demo-po-${tag}`, number: `PO${tag}`, supplierId: r.pick(m.suppliers) ?? "demo-sup-1", lines: [{ itemId: r.pick(m.items)._id, qty: 200, unitCost: aed(4), received: age > 5 ? 200 : 0 }], status: age > 5 ? "received" : "issued", receivedValue: aed(age > 5 ? 800 : 0), invoicedValue: aed(0), createdBy: "demo", createdAt: at(9, 17) });

  // patient experience
  for (let i = 0; i < n(4, 9); i++) push("enquiries", { _id: `demo-enq-${tag}-${i}`, name: `${r.pick(FIRST)} ${r.pick(LAST)}`, phone: "+97150000000", channel: r.pick(["whatsapp", "phone", "website", "walk-in"]), source: r.pick(["Google", "Instagram", "Referral", "Corporate"]), interest: r.pick(["Dermatology", "Dental", "General check-up", "Paediatrics", "Physiotherapy"]), status: age > 7 ? (r.chance(0.55) ? "converted" : "lost") : r.pick(["new", "contacted", "converted"]), notes: [], createdAt: at(), createdBy: "demo" });
  if (r.chance(0.3)) push("complaints", { _id: `demo-cmp-${tag}`, patientId: pt(), category: r.pick(COMPLAINT_CATS), description: "Raised at the front desk.", status: age > 5 ? "resolved" : r.pick(["open", "investigating"]), openedAt: at(), openedBy: "demo" });
  for (let i = 0; i < n(8, 15); i++) { const rating = r.pick([5, 5, 5, 4, 4, 4, 3, 5, 4, 2]); push("feedback", { _id: `demo-fb-${tag}-${i}`, patientId: pt(), rating, nps: rating >= 5 ? 10 : rating === 4 ? 8 : 5, comment: rating >= 4 ? "Good experience" : "Waited too long", at: at(), by: "demo" }); }
  for (let i = 0; i < n(2, 4); i++) push("follow_ups", { _id: `demo-fu-${tag}-${i}`, patientId: pt(), kind: r.pick(["follow_up", "chronic_care", "recall", "missed_appointment"]), dueAt: new Date(d0.getTime() + r.int(3, 21) * DAY), status: age > 14 ? "done" : "open", createdBy: "demo" });

  // governance
  if (r.chance(0.25)) push("incidents", { _id: `demo-inc-${tag}`, title: r.pick(["Patient fall in corridor", "Medication labelling error", "Needle-stick injury", "Wrong appointment time given", "Fridge temperature excursion"]), severity: r.pick(["low", "low", "medium", "medium", "high"]), description: "Reported by staff.", status: age > 10 ? "closed" : r.pick(["open", "investigating"]), reportedBy: "demo", at: at(), actions: [] });

  // today's queue at the front desk
  if (isToday) {
    const now = Date.now();
    for (let i = 0; i < 28; i++) {
      const checkedInAt = new Date(Math.min(now - 60000, d0.getTime() + (8 * 60 + i * 20) * 60000));
      const status = i < 18 ? "done" : i < 21 ? "in_consult" : i < 23 ? "called" : "waiting";
      push("queue_tokens", { _id: `demo-q-${tag}-${i}`, appointmentId: "demo", patientId: pt(), doctorId: doc(), branchId: "main", day: ymd, number: 100 + i, priority: 0, status, checkedInAt });
    }
  }

  return out;
}

/** Beds follow the admissions that are still open. */
async function refreshPositions(orgId: string, _today: string) {
  const open = (await tenantCol(orgId, "admissions").find({ status: "admitted" } as never, { projection: { bedId: 1 }, limit: 500 })) as unknown as { bedId: string }[];
  const used = [...new Set(open.map((a) => a.bedId))];
  await tenantCol(orgId, "beds").updateMany({ _id: { $regex: "^demo-bed-" } } as never, { $set: { status: "free" } } as never);
  if (used.length) await tenantCol(orgId, "beds").updateMany({ _id: { $in: used } } as never, { $set: { status: "occupied" } } as never);
  await tenantCol(orgId, "beds").updateMany({ _id: { $in: ["demo-bed-23", "demo-bed-24"] }, status: "free" } as never, { $set: { status: "cleaning" } } as never);
}
