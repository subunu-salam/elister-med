import { BedDouble, Boxes, CalendarDays, ClipboardCheck, FlaskConical, HeartHandshake, Landmark, Pill, Receipt, ScanLine, ShieldPlus, Stethoscope, UserCog, type LucideIcon } from "lucide-react";

const MAP: Record<string, LucideIcon> = { BedDouble, Boxes, CalendarDays, ClipboardCheck, FlaskConical, HeartHandshake, Landmark, Pill, Receipt, ScanLine, ShieldPlus, Stethoscope, UserCog };
export function DeptIcon({ name, className }: { name: string; className?: string }) {
  const I = MAP[name] ?? Stethoscope;
  return <I className={className} aria-hidden />;
}
