/**
 * Elister Med "Healthcare Twin": the clinic drawn as one data core with every department around it, each staffed by its own AI agents.
 * Shared by the server (figures, answers) and the browser (layout, labels), so it holds no database code.
 */
export type DeptKey =
  | "access" | "outpatient" | "emergency" | "pharmacy" | "laboratory" | "radiology" | "revenue"
  | "insurance" | "finance" | "supply" | "workforce" | "experience" | "governance";

export type Agent = { id: string; name: string; does: string };
export type Dept = {
  key: DeptKey; name: string; perm: string; href: string; icon: string;
  agents: Agent[]; systems: string[]; prompts: string[];
  /** One line on what this department's agents look after, used in the panel header and the model's instructions. */
  scope: string;
};

export const DEPTS: Dept[] = [
  {
    key: "access", name: "Patient Access", perm: "appointments:view", href: "/appointments", icon: "CalendarDays",
    scope: "bookings, the waiting queue, no-shows and new registrations",
    agents: [
      { id: "booking", name: "Booking Concierge", does: "Fills gaps in the doctors' diaries and rebooks no-shows" },
      { id: "queue", name: "Queue Pilot", does: "Watches waiting times and calls the next token" },
      { id: "register", name: "Registration Guard", does: "Checks new patient files for missing Emirates ID and insurance" },
    ],
    systems: ["WhatsApp Business", "Kiosk"],
    prompts: ["How many appointments are booked today?", "How many patients are waiting right now?", "How many no-shows today?"],
  },
  {
    key: "outpatient", name: "Outpatient Clinics", perm: "emr:view", href: "/encounters", icon: "Stethoscope",
    scope: "consultations, open encounters and unsigned notes",
    agents: [
      { id: "notes", name: "Notes Scribe", does: "Drafts SOAP notes from dictation for the doctor to sign" },
      { id: "flow", name: "Clinic Flow", does: "Tracks patients from check-in to consultation" },
    ],
    systems: ["DHA NABIDH"],
    prompts: ["How many consultations are open?", "How many patients were seen today?", "Give me a summary"],
  },
  {
    key: "emergency", name: "Emergency & Inpatient", perm: "hospital:view", href: "/hospital", icon: "BedDouble",
    scope: "ER arrivals, admissions, bed occupancy and theatre lists",
    agents: [
      { id: "triage", name: "Triage Watch", does: "Flags ER patients waiting past their triage target" },
      { id: "beds", name: "Bed Manager", does: "Keeps bed status and discharges moving" },
      { id: "theatre", name: "Theatre Planner", does: "Sequences the surgery list" },
    ],
    systems: ["Bed board"],
    prompts: ["How many beds are free?", "How many patients are admitted?", "Who is waiting in the ER?"],
  },
  {
    key: "pharmacy", name: "Pharmacy", perm: "pharmacy:view", href: "/pharmacy", icon: "Pill",
    scope: "prescriptions waiting to be verified or dispensed, and refills",
    agents: [
      { id: "verify", name: "Rx Verifier", does: "Queues prescriptions for pharmacist verification and flags interactions" },
      { id: "refill", name: "Refill Assistant", does: "Handles refill requests from the patient portal" },
    ],
    systems: ["Shafafiya · eClaimLink"],
    prompts: ["How many prescriptions are waiting?", "How many were dispensed today?", "Any refill requests open?"],
  },
  {
    key: "laboratory", name: "Laboratory", perm: "laboratory:view", href: "/laboratory", icon: "FlaskConical",
    scope: "lab orders, samples in process, results to release and critical values",
    agents: [
      { id: "samples", name: "Sample Tracker", does: "Follows each sample from collection to result" },
      { id: "critical", name: "Critical Value Alert", does: "Escalates critical results until a doctor acknowledges them" },
    ],
    systems: ["Lab system (LIS)"],
    prompts: ["How many lab orders are pending?", "Any critical values open?", "How many results were released today?"],
  },
  {
    key: "radiology", name: "Radiology", perm: "radiology:view", href: "/radiology", icon: "ScanLine",
    scope: "imaging orders, scheduled studies and reports waiting",
    agents: [
      { id: "schedule", name: "Modality Scheduler", does: "Books scans on the right machine" },
      { id: "report", name: "Report Chaser", does: "Chases studies performed but not yet reported" },
    ],
    systems: ["PACS"],
    prompts: ["How many studies are waiting to be reported?", "How many scans are scheduled?", "Give me a summary"],
  },
  {
    key: "revenue", name: "Billing & Revenue Cycle", perm: "billing:view", href: "/billing", icon: "Receipt",
    scope: "invoices, unbilled charges and money to collect from patients",
    agents: [
      { id: "capture", name: "Charge Capture", does: "Finds services delivered but not billed" },
      { id: "collect", name: "Collections Agent", does: "Ranks unpaid invoices by age and amount" },
      { id: "cashier", name: "Cashier Assist", does: "Balances the day's tills" },
    ],
    systems: ["Tally", "Payment gateway"],
    prompts: ["How much revenue today?", "How many invoices are unpaid?", "Are there unbilled charges?"],
  },
  {
    key: "insurance", name: "Insurance & Claims", perm: "insurance:view", href: "/insurance", icon: "ShieldPlus",
    scope: "pre-authorisations, claims submitted, rejected and paid",
    agents: [
      { id: "preauth", name: "Pre-auth Agent", does: "Prepares and follows up insurer approvals" },
      { id: "denial", name: "Denial Fighter", does: "Groups rejected claims by reason so they can be resubmitted" },
    ],
    systems: ["Shafafiya · eClaimLink", "DHA eClaimLink"],
    prompts: ["How many claims were rejected?", "How many pre-auths are pending?", "Give me a summary"],
  },
  {
    key: "finance", name: "Finance & Accounts", perm: "ledger:view", href: "/accounts", icon: "Landmark",
    scope: "revenue, profit, cash, receivables and the books",
    agents: [
      { id: "cfo", name: "AI CFO", does: "Answers questions from the books and forecasts cash" },
      { id: "close", name: "Month-end Closer", does: "Checks the books are ready to close" },
      { id: "anomaly", name: "Anomaly Hunter", does: "Spots duplicate bills and unusual entries" },
    ],
    systems: ["Tally", "Bank feeds"],
    prompts: ["How much revenue this month?", "What is our cash balance?", "Who owes us the most?"],
  },
  {
    key: "supply", name: "Procurement & Inventory", perm: "inventory:view", href: "/inventory", icon: "Boxes",
    scope: "stock, items below reorder level, expiring batches and purchase orders",
    agents: [
      { id: "reorder", name: "Reorder Bot", does: "Raises purchase requests when stock drops below reorder level" },
      { id: "expiry", name: "Expiry Sentinel", does: "Flags batches expiring in the next 90 days" },
    ],
    systems: ["Supplier portal"],
    prompts: ["Which items are expiring soon?", "How many purchase orders are open?", "Give me a summary"],
  },
  {
    key: "workforce", name: "Workforce", perm: "hr:view", href: "/hr", icon: "UserCog",
    scope: "staff, leave requests, payroll runs and licence renewals",
    agents: [
      { id: "roster", name: "Roster Planner", does: "Balances shifts against expected patient demand" },
      { id: "licence", name: "Licence Keeper", does: "Warns before DHA / DOH licences expire" },
    ],
    systems: ["WPS payroll", "Workday"],
    prompts: ["How many staff are active?", "How many leave requests are pending?", "Any licences expiring?"],
  },
  {
    key: "experience", name: "Patient Experience", perm: "crm:view", href: "/crm", icon: "HeartHandshake",
    scope: "enquiries, follow-ups, complaints and feedback",
    agents: [
      { id: "leads", name: "Lead Converter", does: "Follows up enquiries until they book" },
      { id: "recall", name: "Recall Agent", does: "Reminds chronic-care patients when they are due" },
    ],
    systems: ["WhatsApp Business", "SMS"],
    prompts: ["How many new enquiries?", "How many complaints are open?", "How many follow-ups are due?"],
  },
  {
    key: "governance", name: "Clinical Governance", perm: "compliance:view", href: "/compliance", icon: "ClipboardCheck",
    scope: "incidents, the compliance checklist and audit readiness",
    agents: [
      { id: "incident", name: "Incident Desk", does: "Tracks incidents to closure" },
      { id: "audit", name: "Audit Readiness", does: "Keeps the DHA / JCI checklist up to date" },
    ],
    systems: ["DHA audit"],
    prompts: ["How many incidents are open?", "Are we audit ready?", "Give me a summary"],
  },
];

export const DEPT = Object.fromEntries(DEPTS.map((d) => [d.key, d])) as Record<DeptKey, Dept>;
export const isDept = (k: string): k is DeptKey => k in DEPT;
export const agentCount = DEPTS.reduce((s, d) => s + d.agents.length, 0);

/** The systems drawn on the lines into the core. */
export const CORE_SYSTEMS = ["Shafafiya · eClaimLink", "DHA NABIDH", "Tally", "WhatsApp Business", "PACS", "Lab system (LIS)", "Power BI", "Microsoft Teams", "WPS payroll"];

export type Metric = { key: string; label: string; value: number; tone?: "ok" | "warn" | "danger"; money?: boolean };
export type Snapshot = { key: DeptKey; at: string; metrics: Metric[]; headline: string; alerts: number };
export type TwinAnswer = { answer: string; source: "figures" | "books" | "model" | "none"; agent: string };
