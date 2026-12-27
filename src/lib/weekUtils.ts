import { DayKey, RotationOptions, ShiftTimeOverride, ShiftType, TeamMember } from '../types';

export const DAYS_META: Array<{ key: DayKey; short: string; full: string }> = [
  { key: 'lun', short: 'Lun', full: 'Lunes' },
  { key: 'mar', short: 'Mar', full: 'Martes' },
  { key: 'mie', short: 'Mié', full: 'Miércoles' },
  { key: 'jue', short: 'Jue', full: 'Jueves' },
  { key: 'vie', short: 'Vie', full: 'Viernes' },
  { key: 'sab', short: 'Sáb', full: 'Sábado' },
  { key: 'dom', short: 'Dom', full: 'Domingo' },
];

export function getMondayOfDate(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

export function formatIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(isoDate: string, days: number): string {
  const d = parseIsoDate(isoDate);
  d.setDate(d.getDate() + days);
  return formatIsoDate(d);
}

export function getWeekIdFromMonday(mondayIso: string): string {
  // Valid ID matching ^[a-zA-Z0-9_\-]+$
  return `sem_${mondayIso.replace(/-/g, '_')}`;
}

export function getWeekDates(mondayIso: string): Array<{
  dayIndex: number;
  key: DayKey;
  short: string;
  full: string;
  dayNumber: string;
  iso: string;
}> {
  const base = parseIsoDate(mondayIso);
  return DAYS_META.map((meta, idx) => {
    const cur = new Date(base.getFullYear(), base.getMonth(), base.getDate() + idx);
    return {
      dayIndex: idx,
      key: meta.key,
      short: meta.short,
      full: meta.full,
      dayNumber: String(cur.getDate()).padStart(2, '0'),
      iso: formatIsoDate(cur),
    };
  });
}

const MONTHS_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export function formatWeekLabel(mondayIso: string): string {
  const start = parseIsoDate(mondayIso);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
  const sDay = start.getDate();
  const eDay = end.getDate();
  const sMon = MONTHS_ES[start.getMonth()];
  const eMon = MONTHS_ES[end.getMonth()];
  const year = end.getFullYear();
  if (start.getMonth() === end.getMonth()) {
    return `${sDay}–${eDay} ${eMon} ${year}`;
  }
  return `${sDay} ${sMon} – ${eDay} ${eMon} ${year}`;
}

export function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || 'item';
}

export function shiftHourString(hhmm: string, deltaHours: number): string {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const totalMinutes = (((h * 60 + m + deltaHours * 60) % 1440) + 1440) % 1440;
  const nextH = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const nextM = String(totalMinutes % 60).padStart(2, '0');
  return `${nextH}:${nextM}`;
}

export function applyShiftOverrides(
  shiftTypes: ShiftType[],
  overrides?: Record<string, ShiftTimeOverride>
): ShiftType[] {
  if (!overrides || Object.keys(overrides).length === 0) return shiftTypes;
  return shiftTypes.map((s) => {
    const ov = overrides[s.id];
    if (!ov) return s;
    return {
      ...s,
      startTime: /^\d{2}:\d{2}$/.test(ov.startTime) ? ov.startTime : s.startTime,
      endTime: /^\d{2}:\d{2}$/.test(ov.endTime) ? ov.endTime : s.endTime,
    };
  });
}

export const NON_WORK_SHIFT_IDS = new Set([
  'estado_libre',
  'estado_vacaciones',
  'estado_enfermo',
  'estado_asuntos',
  'estado_festivo',
]);

export function isAbsenceOrOffShift(
  shift: Pick<ShiftType, 'id' | 'startTime' | 'endTime' | 'minStaff'>
): boolean {
  return (
    NON_WORK_SHIFT_IDS.has(shift.id) ||
    (shift.startTime === '00:00' && shift.endTime === '00:00' && shift.minStaff === 0)
  );
}

export function parseTimeMinutes(hhmm: string): number | null {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm)) return null;
  const [hStr, mStr] = hhmm.split(':');
  return Number(hStr) * 60 + Number(mStr);
}

export function computeShiftDurationHours(startTime: string, endTime: string): number {
  if (startTime === '00:00' && endTime === '00:00') return 0;
  const s = parseTimeMinutes(startTime);
  const eRaw = parseTimeMinutes(endTime);
  if (s === null || eRaw === null) return 0;
  const e = eRaw <= s ? eRaw + 1440 : eRaw;
  return Math.round(((e - s) / 60) * 100) / 100;
}

export function computeNightOverlapHours(
  shiftStart: string,
  shiftEnd: string,
  nightStart = '22:00',
  nightEnd = '06:00'
): number {
  if (shiftStart === '00:00' && shiftEnd === '00:00') return 0;
  const s = parseTimeMinutes(shiftStart);
  const eRaw = parseTimeMinutes(shiftEnd);
  const ns = parseTimeMinutes(nightStart);
  const ne = parseTimeMinutes(nightEnd);
  if (s === null || eRaw === null || ns === null || ne === null) return 0;
  if (ns === ne) return 0;

  const e = eRaw <= s ? eRaw + 1440 : eRaw;
  const nLen = ne > ns ? ne - ns : 1440 - ns + ne;

  let overlapMinutes = 0;
  for (let k = -1; k <= 1; k++) {
    const winStart = k * 1440 + ns;
    const winEnd = winStart + nLen;
    const lo = Math.max(s, winStart);
    const hi = Math.min(e, winEnd);
    if (hi > lo) {
      overlapMinutes += hi - lo;
    }
  }
  return Math.round((overlapMinutes / 60) * 100) / 100;
}

export function computeShiftNightHours(shift: ShiftType): number {
  if (!shift.hasNightHours || isAbsenceOrOffShift(shift)) return 0;
  const ns = shift.nightStartTime;
  const ne = shift.nightEndTime;
  // Fixed manual mode stores nightStartTime === '00:00' && nightEndTime === '00:00'
  if (ns === '00:00' && ne === '00:00' && typeof shift.nightHours === 'number') {
    return Math.max(0, Math.min(24, Math.round(shift.nightHours * 100) / 100));
  }
  if (ns && ne && /^([01]\d|2[0-3]):[0-5]\d$/.test(ns) && /^([01]\d|2[0-3]):[0-5]\d$/.test(ne)) {
    return computeNightOverlapHours(shift.startTime, shift.endTime, ns, ne);
  }
  if (typeof shift.nightHours === 'number') {
    return Math.max(0, Math.min(24, Math.round(shift.nightHours * 100) / 100));
  }
  return computeNightOverlapHours(shift.startTime, shift.endTime, '22:00', '06:00');
}

export function formatHoursLabel(hours: number): string {
  const rounded = Math.round(hours * 100) / 100;
  if (rounded <= 0) return '0 h';
  const text = Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(2).replace(/0+$/, '').replace(/\.$/, '').replace('.', ',');
  return `${text} h`;
}

const FULL_MONTHS_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

export function formatMonthLabel(year: number, monthIndex0: number): string {
  const safeMonth = ((monthIndex0 % 12) + 12) % 12;
  return `${FULL_MONTHS_ES[safeMonth]} ${year}`;
}

export function shiftMonth(
  year: number,
  monthIndex0: number,
  deltaMonths: number
): { year: number; month: number } {
  const dt = new Date(year, monthIndex0 + deltaMonths, 1);
  return { year: dt.getFullYear(), month: dt.getMonth() };
}

export interface MonthWeekRow {
  weekStart: string;
  weekId: string;
  label: string;
  shortRange: string;
  dates: Array<{
    dayIndex: number;
    iso: string;
    dayNumber: number;
    inMonth: boolean;
  }>;
}

export function getWeeksInMonth(year: number, monthIndex0: number): MonthWeekRow[] {
  const firstOfMonth = new Date(year, monthIndex0, 1);
  const nextMonthStart = new Date(year, monthIndex0 + 1, 1);
  let curMonday = getMondayOfDate(firstOfMonth);
  const rows: MonthWeekRow[] = [];

  while (curMonday < nextMonthStart) {
    const weekStart = formatIsoDate(curMonday);
    const weekEnd = new Date(curMonday.getFullYear(), curMonday.getMonth(), curMonday.getDate() + 6);
    const sMon = MONTHS_ES[curMonday.getMonth()];
    const eMon = MONTHS_ES[weekEnd.getMonth()];
    const shortRange =
      curMonday.getMonth() === weekEnd.getMonth()
        ? `${curMonday.getDate()}–${weekEnd.getDate()} ${eMon}`
        : `${curMonday.getDate()} ${sMon}–${weekEnd.getDate()} ${eMon}`;

    const dates = DAYS_META.map((_, idx) => {
      const d = new Date(curMonday.getFullYear(), curMonday.getMonth(), curMonday.getDate() + idx);
      return {
        dayIndex: idx,
        iso: formatIsoDate(d),
        dayNumber: d.getDate(),
        inMonth: d.getMonth() === monthIndex0 && d.getFullYear() === year,
      };
    });

    rows.push({
      weekStart,
      weekId: getWeekIdFromMonday(weekStart),
      label: formatWeekLabel(weekStart),
      shortRange,
      dates,
    });

    curMonday = new Date(curMonday.getFullYear(), curMonday.getMonth(), curMonday.getDate() + 7);
  }

  return rows;
}

export interface YearDayMeta {
  iso: string;
  year: number;
  monthIndex0: number;
  dayNumber: number;
  monthShort: string;
  monthFull: string;
  dayIndex: number;
  shortDay: string;
  dayLetter: string;
  fullDay: string;
  weekStart: string;
  weekId: string;
  weekLabel: string;
  isWeekend: boolean;
  isWeekStartBoundary: boolean;
  isMonthStart: boolean;
}

export interface YearMonthSpan {
  monthIndex0: number;
  label: string;
  shortLabel: string;
  startIndex: number;
  dayCount: number;
}

export interface YearCalendarData {
  year: number;
  days: YearDayMeta[];
  months: YearMonthSpan[];
}

const DAY_LETTERS_ES = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

export function getYearDays(year: number): YearCalendarData {
  const days: YearDayMeta[] = [];
  const months: YearMonthSpan[] = [];

  for (let m = 0; m < 12; m++) {
    const startIndex = days.length;
    const daysInMonth = new Date(year, m + 1, 0).getDate();
    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(year, m, d);
      const jsDay = dt.getDay();
      const dayIndex = jsDay === 0 ? 6 : jsDay - 1; // 0=Mon..6=Sun
      const iso = formatIsoDate(dt);
      const weekStart = formatIsoDate(getMondayOfDate(dt));
      const meta = DAYS_META[dayIndex];
      days.push({
        iso,
        year,
        monthIndex0: m,
        dayNumber: d,
        monthShort: MONTHS_ES[m],
        monthFull: FULL_MONTHS_ES[m],
        dayIndex,
        shortDay: meta.short,
        dayLetter: DAY_LETTERS_ES[dayIndex],
        fullDay: meta.full,
        weekStart,
        weekId: getWeekIdFromMonday(weekStart),
        weekLabel: formatWeekLabel(weekStart),
        isWeekend: dayIndex === 5 || dayIndex === 6,
        isWeekStartBoundary: dayIndex === 0 && days.length > 0,
        isMonthStart: d === 1 && days.length > 0,
      });
    }
    months.push({
      monthIndex0: m,
      label: FULL_MONTHS_ES[m],
      shortLabel: MONTHS_ES[m].charAt(0).toUpperCase() + MONTHS_ES[m].slice(1),
      startIndex,
      dayCount: daysInMonth,
    });
  }

  return { year, days, months };
}

export const DEFAULT_ROTATION_OPTIONS: RotationOptions = {
  rotationMode: 'auto',
  balanceTardes: true,
  balanceMorningNight: true,
  balanceWeekends: false,
  respectConstraints: true,
  avoidNightToMorning: true,
  consecutiveRestDays: false,
  markRestWithFreeCode: true,
  cargoCoverageRule: '',
  excludeFromTardesMemberIds: [],
};

export function sortTeamMembers<T extends Pick<TeamMember, 'name' | 'sortOrder'>>(members: T[]): T[] {
  return [...members].sort((a, b) => {
    const oa =
      typeof a.sortOrder === 'number' && Number.isFinite(a.sortOrder)
        ? a.sortOrder
        : Number.MAX_SAFE_INTEGER;
    const ob =
      typeof b.sortOrder === 'number' && Number.isFinite(b.sortOrder)
        ? b.sortOrder
        : Number.MAX_SAFE_INTEGER;
    if (oa !== ob) return oa - ob;
    return a.name.localeCompare(b.name, 'es');
  });
}

const ROLE_PALETTES = [
  {
    bgClass: 'bg-indigo-50',
    textClass: 'text-indigo-700',
    borderClass: 'border-indigo-200',
  },
  {
    bgClass: 'bg-sky-50',
    textClass: 'text-sky-700',
    borderClass: 'border-sky-200',
  },
  {
    bgClass: 'bg-emerald-50',
    textClass: 'text-emerald-700',
    borderClass: 'border-emerald-200',
  },
  {
    bgClass: 'bg-amber-50',
    textClass: 'text-amber-700',
    borderClass: 'border-amber-200',
  },
  {
    bgClass: 'bg-violet-50',
    textClass: 'text-violet-700',
    borderClass: 'border-violet-200',
  },
  {
    bgClass: 'bg-teal-50',
    textClass: 'text-teal-700',
    borderClass: 'border-teal-200',
  },
];

export const COMMON_ROLE_SUGGESTIONS = [
  'Encargado/a',
  'Responsable',
  'Oficial',
  'Técnico/a',
  'Operario/a',
  'Auxiliar',
  'Conductor/a',
  'Atención al cliente',
];

export function getRoleBadgeStyle(role?: string | null): {
  bgClass: string;
  textClass: string;
  borderClass: string;
} {
  const norm = String(role || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (!norm) return ROLE_PALETTES[0];
  if (/(encarg|jefe|resp|coord|superv|direc)/.test(norm)) return ROLE_PALETTES[0];
  if (/(tecnic|oficial|espec|maestr)/.test(norm)) return ROLE_PALETTES[1];
  if (/(aux|ayud|oper|peon|apoyo)/.test(norm)) return ROLE_PALETTES[2];
  if (/(cond|chofer|repart|logist|carret)/.test(norm)) return ROLE_PALETTES[3];
  if (/(caj|atencion|recep|vent|mostr|depend)/.test(norm)) return ROLE_PALETTES[4];
  if (/(almacen|limp|manten|segur)/.test(norm)) return ROLE_PALETTES[5];

  let hash = 0;
  for (let i = 0; i < norm.length; i++) {
    hash = (hash * 31 + norm.charCodeAt(i)) >>> 0;
  }
  return ROLE_PALETTES[hash % ROLE_PALETTES.length];
}

export type ShiftPeriod = 'absence' | 'manana' | 'tarde' | 'noche' | 'otro';

export function classifyShiftPeriod(
  shift: Pick<ShiftType, 'id' | 'name' | 'code' | 'startTime' | 'endTime' | 'minStaff' | 'hasNightHours'>
): ShiftPeriod {
  if (isAbsenceOrOffShift(shift)) return 'absence';
  const normName = String(shift.name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  const normCode = String(shift.code || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

  if (shift.hasNightHours || normName.includes('noche') || normCode === 'n' || normCode === 'noc') {
    return 'noche';
  }
  if (normName.includes('tarde') || normCode === 't' || normCode === 'tar') {
    return 'tarde';
  }
  if (normName.includes('manana') || normCode === 'm' || normCode === 'man') {
    return 'manana';
  }

  const startMins = parseTimeMinutes(shift.startTime);
  if (startMins !== null) {
    if (startMins >= 21 * 60 || startMins < 5 * 60) return 'noche';
    if (startMins >= 13 * 60 && startMins < 21 * 60) return 'tarde';
    if (startMins >= 5 * 60 && startMins < 13 * 60) return 'manana';
  }
  return 'otro';
}

export function isAfternoonShift(
  shift: Pick<ShiftType, 'id' | 'name' | 'code' | 'startTime' | 'endTime' | 'minStaff' | 'hasNightHours'>
): boolean {
  return classifyShiftPeriod(shift) === 'tarde';
}

export function isMorningShift(
  shift: Pick<ShiftType, 'id' | 'name' | 'code' | 'startTime' | 'endTime' | 'minStaff' | 'hasNightHours'>
): boolean {
  return classifyShiftPeriod(shift) === 'manana';
}

export function isNightShift(
  shift: Pick<ShiftType, 'id' | 'name' | 'code' | 'startTime' | 'endTime' | 'minStaff' | 'hasNightHours'>
): boolean {
  return classifyShiftPeriod(shift) === 'noche';
}

