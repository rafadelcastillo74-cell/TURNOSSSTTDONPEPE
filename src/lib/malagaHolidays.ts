import { HolidayMunicipality, ShiftType, TeamMember } from '../types';

export interface PublicHoliday {
  date: string; // YYYY-MM-DD
  name: string;
  scope: 'nacional' | 'autonomico' | 'local';
}

export type HolidayStatusKind =
  | 'earned_vac'
  | 'paid_payroll'
  | 'lost_it'
  | 'lost_be'
  | 'lost_sfd'
  | 'out_of_contract';

export interface HolidayEvaluation extends PublicHoliday {
  earned: boolean;
  paidInPayroll?: boolean;
  statusKind: HolidayStatusKind;
  extraRestDays: number; // 0.4 for active Fijo, 0 otherwise
  reason: string;
  statusCode?: string;
}

export interface MalagaVacationBalance {
  year: number;
  municipality: HolidayMunicipality;
  contractType: 'fijo' | 'fijo_discontinuo';
  effectiveStart: string;
  effectiveEnd: string;
  totalYearDays: number;
  windowDays: number;
  accruedDays: number; // active contract days minus SFD/BE (IT still accrues base vacation days!)
  monthsAccrued: number; // exact calendar-month sum (e.g. 12 for full year, 7 for Apr-Oct)
  monthlyAccrualRate: number; // 2.5 for Fijo (default 30/12), 2.0 for Fijo discontinuo
  vacationBaseConfig: number; // default 30 (Fijo) or 24 (Fijo discontinuo)
  holidaysTotal: number; // 14
  holidayRestConfig: number; // default 6 (Fijo) or 0 (Fijo discontinuo)
  extraAdjustment: number;

  // Earned entitlements
  vacationBaseEarned: number;
  holidaysEarned: number; // Fijo: active holidays adding to vac/rest counter; Fijo disc.: always 0
  paidHolidaysCount: number; // Fijo disc.: active holidays paid in payroll (0 days in vac counter)
  holidaysLost: number; // Holidays inside contract window lost to IT / BE / SFD
  holidaysLostBySickLeave: number; // Holidays inside contract window lost specifically to IT
  holidaysOutOfContract: number; // Holidays outside [effectiveStart, effectiveEnd]
  holidayRestRaw: number; // Exact holidaysEarned * 0.4 (tenths, no float drift)
  holidayRestEarned: number; // Fijo: 6 when full 14/14 (default config 6), else exact N * 0.4; Fijo disc.: 0
  holidayRestRoundedToFull: boolean; // True when 14 * 0.4 = 5.6 is rounded to 6 (20 total / 50 year)
  holidaysAndRestTotal: number; // holidaysEarned + holidayRestEarned
  totalEntitledDays: number;

  // Consumed from schedule entries
  takenVacationDays: number; // V
  takenHolidayDays: number; // F
  takenTotalDays: number; // Fijo: V + F; Fijo disc.: V only

  // Real remaining days
  remainingDays: number;

  // Diagnostics / counts found in schedule for this year
  sickDaysCount: number; // IT
  companyLeaveDaysCount: number; // BE
  sfdDaysCount: number; // SFD
  holidayDetails: HolidayEvaluation[];
}

const FIXED_NATIONAL_REGIONAL_HOLIDAYS: Array<{
  mmdd: string;
  name: string;
  scope: 'nacional' | 'autonomico';
}> = [
  { mmdd: '01-01', name: 'Año Nuevo', scope: 'nacional' },
  { mmdd: '01-06', name: 'Epifanía del Señor (Reyes)', scope: 'nacional' },
  { mmdd: '02-28', name: 'Día de Andalucía', scope: 'autonomico' },
  { mmdd: '05-01', name: 'Fiesta del Trabajo', scope: 'nacional' },
  { mmdd: '08-15', name: 'Asunción de la Virgen', scope: 'nacional' },
  { mmdd: '10-12', name: 'Fiesta Nacional de España', scope: 'nacional' },
  { mmdd: '11-01', name: 'Todos los Santos', scope: 'nacional' },
  { mmdd: '12-06', name: 'Día de la Constitución', scope: 'nacional' },
  { mmdd: '12-08', name: 'Inmaculada Concepción', scope: 'nacional' },
  { mmdd: '12-25', name: 'Natividad del Señor (Navidad)', scope: 'nacional' },
];

// Official BOJA 2026 Andalucía + Spain (12 holidays)
const BOJA_2026: PublicHoliday[] = [
  { date: '2026-01-01', name: 'Año Nuevo', scope: 'nacional' },
  { date: '2026-01-06', name: 'Epifanía del Señor (Reyes)', scope: 'nacional' },
  { date: '2026-02-28', name: 'Día de Andalucía', scope: 'autonomico' },
  { date: '2026-04-02', name: 'Jueves Santo', scope: 'autonomico' },
  { date: '2026-04-03', name: 'Viernes Santo', scope: 'nacional' },
  { date: '2026-05-01', name: 'Fiesta del Trabajo', scope: 'nacional' },
  { date: '2026-08-15', name: 'Asunción de la Virgen', scope: 'nacional' },
  { date: '2026-10-12', name: 'Fiesta Nacional de España', scope: 'nacional' },
  { date: '2026-11-02', name: 'Todos los Santos (traslado)', scope: 'autonomico' },
  { date: '2026-12-07', name: 'Constitución (traslado)', scope: 'autonomico' },
  { date: '2026-12-08', name: 'Inmaculada Concepción', scope: 'nacional' },
  { date: '2026-12-25', name: 'Navidad', scope: 'nacional' },
];

// Official BOJA 2027 Andalucía + Spain (12 holidays)
const BOJA_2027: PublicHoliday[] = [
  { date: '2027-01-01', name: 'Año Nuevo', scope: 'nacional' },
  { date: '2027-01-06', name: 'Epifanía del Señor (Reyes)', scope: 'nacional' },
  { date: '2027-03-01', name: 'Día de Andalucía (traslado)', scope: 'autonomico' },
  { date: '2027-03-25', name: 'Jueves Santo', scope: 'autonomico' },
  { date: '2027-03-26', name: 'Viernes Santo', scope: 'nacional' },
  { date: '2027-05-01', name: 'Fiesta del Trabajo', scope: 'nacional' },
  { date: '2027-08-16', name: 'Asunción de la Virgen (traslado)', scope: 'autonomico' },
  { date: '2027-10-12', name: 'Fiesta Nacional de España', scope: 'nacional' },
  { date: '2027-11-01', name: 'Todos los Santos', scope: 'nacional' },
  { date: '2027-12-06', name: 'Día de la Constitución', scope: 'nacional' },
  { date: '2027-12-08', name: 'Inmaculada Concepción', scope: 'nacional' },
  { date: '2027-12-25', name: 'Navidad', scope: 'nacional' },
];

function computeEasterSunday(year: number): Date {
  // Anonymous Gregorian algorithm
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function formatUtcIso(d: Date): string {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getLocalHolidaysForYear(
  year: number,
  municipality: HolidayMunicipality
): PublicHoliday[] {
  if (municipality === 'malaga') {
    return [
      { date: `${year}-08-19`, name: 'Toma de Málaga (local)', scope: 'local' },
      { date: `${year}-09-08`, name: 'Virgen de la Victoria (local)', scope: 'local' },
    ];
  }
  // Marbella (Hotel Gran Meliá Don Pepe)
  return [
    { date: `${year}-06-11`, name: 'San Bernabé (local Marbella)', scope: 'local' },
    { date: `${year}-10-19`, name: 'San Pedro de Alcántara (local Marbella)', scope: 'local' },
  ];
}

export function getOfficialHolidaysForYear(
  year: number,
  municipality: HolidayMunicipality = 'marbella'
): PublicHoliday[] {
  let base: PublicHoliday[];
  if (year === 2026) {
    base = [...BOJA_2026];
  } else if (year === 2027) {
    base = [...BOJA_2027];
  } else {
    const easter = computeEasterSunday(year);
    const thu = new Date(easter.getTime() - 3 * 86400000);
    const fri = new Date(easter.getTime() - 2 * 86400000);
    base = [
      ...FIXED_NATIONAL_REGIONAL_HOLIDAYS.map((h) => ({
        date: `${year}-${h.mmdd}`,
        name: h.name,
        scope: h.scope,
      })),
      { date: formatUtcIso(thu), name: 'Jueves Santo', scope: 'autonomico' },
      { date: formatUtcIso(fri), name: 'Viernes Santo', scope: 'nacional' },
    ];
  }

  return [...base, ...getLocalHolidaysForYear(year, municipality)].sort((a, b) =>
    a.date.localeCompare(b.date)
  );
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function listDatesInYear(year: number): string[] {
  const dates: string[] = [];
  const start = new Date(Date.UTC(year, 0, 1));
  const end = new Date(Date.UTC(year, 11, 31));
  for (let t = start.getTime(); t <= end.getTime(); t += 86400000) {
    dates.push(formatUtcIso(new Date(t)));
  }
  return dates;
}

export function expandIsoDateRange(startIso: string, endIso: string, maxDays = 120): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startIso) || !/^\d{4}-\d{2}-\d{2}$/.test(endIso)) {
    return [];
  }
  const [sy, sm, sd] = startIso.split('-').map(Number);
  const [ey, em, ed] = endIso.split('-').map(Number);
  const start = new Date(Date.UTC(sy, sm - 1, sd));
  const end = new Date(Date.UTC(ey, em - 1, ed));
  if (end.getTime() < start.getTime()) return [];

  const result: string[] = [];
  for (let t = start.getTime(); t <= end.getTime() && result.length < maxDays; t += 86400000) {
    result.push(formatUtcIso(new Date(t)));
  }
  return result;
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function isVacationShift(shift: ShiftType): boolean {
  const code = shift.code.trim().toUpperCase();
  const name = normalizeText(shift.name);
  return (
    shift.id === 'estado_vacaciones' ||
    code === 'V' ||
    code === 'VAC' ||
    name.includes('vacacion')
  );
}

export function isSickLeaveShift(shift: ShiftType): boolean {
  const code = shift.code.trim().toUpperCase();
  const name = normalizeText(shift.name);
  return (
    shift.id === 'estado_baja_medica' ||
    shift.id === 'estado_enfermo' ||
    code === 'IT' ||
    code === 'ENF' ||
    code === 'BM' ||
    code === 'BAJA' ||
    name.includes('baja medic') ||
    name.includes('baja it') ||
    name.includes('enfermedad') ||
    name.includes('incapacidad')
  );
}

export function isCompanyLeaveShift(shift: ShiftType): boolean {
  const code = shift.code.trim().toUpperCase();
  const name = normalizeText(shift.name);
  return (
    shift.id === 'estado_baja_empresa' ||
    code === 'BE' ||
    name.includes('baja empresa')
  );
}

export function isDiscontinuoOffShift(shift: ShiftType): boolean {
  const code = shift.code.trim().toUpperCase();
  const name = normalizeText(shift.name);
  return (
    shift.id === 'estado_sfd' ||
    code === 'SFD' ||
    name.includes('discontinuo')
  );
}

export function isHolidayRestShift(shift: ShiftType): boolean {
  const code = shift.code.trim().toUpperCase();
  const name = normalizeText(shift.name);
  return (
    shift.id === 'estado_festivo' ||
    code === 'F' ||
    code === 'FEST' ||
    name.includes('festivo')
  );
}

function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

function daysInCalendarMonth(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

export function formatDaysEs(val: number): string {
  const clean = Math.abs(val) < 0.005 ? 0 : round2(val);
  return Number.isInteger(clean)
    ? String(clean)
    : clean.toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
}

export function calculateMalagaVacationBalance(params: {
  year: number;
  member: TeamMember;
  dayShiftsByIso: Map<string, ShiftType[]>;
  municipalityOverride?: HolidayMunicipality;
}): MalagaVacationBalance {
  const { year, member, dayShiftsByIso, municipalityOverride } = params;
  const municipality: HolidayMunicipality =
    municipalityOverride ?? member.holidayMunicipality ?? 'marbella';
  const contractType: 'fijo' | 'fijo_discontinuo' =
    member.contractType === 'fijo_discontinuo' ? 'fijo_discontinuo' : 'fijo';
  const isFijoDiscontinuo = contractType === 'fijo_discontinuo';

  // Fijo defaults: 30 días/año (2,5/mes) + 14 festivos + 0,4 extra/festivo (14×0,4 = 5,6 → 6 → 50 total)
  // Fijo discontinuo rule: EXACTLY 2 días/mes trabajado (24/año max), festivos pagados en nómina (0 días en vacaciones)
  const vacationBaseConfig = isFijoDiscontinuo
    ? 24
    : typeof member.vacationBaseDays === 'number' && Number.isFinite(member.vacationBaseDays)
    ? Math.max(0, member.vacationBaseDays)
    : 30;
  const monthlyAccrualRate = isFijoDiscontinuo ? 2 : round2(vacationBaseConfig / 12);
  const holidayRestConfig = isFijoDiscontinuo
    ? 0
    : typeof member.holidayRestDays === 'number' && Number.isFinite(member.holidayRestDays)
    ? Math.max(0, member.holidayRestDays)
    : 6;
  const extraAdjustment =
    typeof member.extraVacationDays === 'number' && Number.isFinite(member.extraVacationDays)
      ? round2(member.extraVacationDays)
      : 0;

  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const rawStart =
    member.contractStartDate && /^\d{4}-\d{2}-\d{2}$/.test(member.contractStartDate)
      ? member.contractStartDate
      : yearStart;
  const rawEnd =
    member.contractEndDate && /^\d{4}-\d{2}-\d{2}$/.test(member.contractEndDate)
      ? member.contractEndDate
      : yearEnd;

  const effectiveStart = rawStart < yearStart ? yearStart : rawStart > yearEnd ? yearEnd : rawStart;
  const effectiveEnd = rawEnd > yearEnd ? yearEnd : rawEnd < yearStart ? yearStart : rawEnd;

  const allDates = listDatesInYear(year);
  const totalYearDays = allDates.length;
  const holidays = getOfficialHolidaysForYear(year, municipality);
  const holidayMap = new Map(holidays.map((h) => [h.date, h]));

  let windowDays = 0;
  let accruedDays = 0;
  let takenVacationDays = 0;
  let takenHolidayDays = 0;
  let sickDaysCount = 0;
  let companyLeaveDaysCount = 0;
  let sfdDaysCount = 0;
  const accruedDaysByMonth = new Array<number>(12).fill(0);

  for (const iso of allDates) {
    const monthIdx = Number(iso.slice(5, 7)) - 1;
    const shiftsOnDay = dayShiftsByIso.get(iso) ?? [];
    const hasVac = shiftsOnDay.some(isVacationShift);
    const hasFest = shiftsOnDay.some(isHolidayRestShift);
    const hasIT = shiftsOnDay.some(isSickLeaveShift);
    const hasBE = shiftsOnDay.some(isCompanyLeaveShift);
    const hasSFD = shiftsOnDay.some(isDiscontinuoOffShift);

    if (hasVac) takenVacationDays += 1;
    if (hasFest) takenHolidayDays += 1;
    if (hasIT) sickDaysCount += 1;
    if (hasBE) companyLeaveDaysCount += 1;
    if (hasSFD) sfdDaysCount += 1;

    const inContract = iso >= effectiveStart && iso <= effectiveEnd && effectiveStart <= effectiveEnd;
    if (inContract) {
      windowDays += 1;
      // IT (baja médica) still accrues base vacation days under Spanish law (ET art. 38).
      // Only SFD (inactividad fijo discontinuo) and BE (baja empresa) stop accrual.
      if (!hasSFD && !hasBE) {
        accruedDays += 1;
        if (monthIdx >= 0 && monthIdx < 12) {
          accruedDaysByMonth[monthIdx] += 1;
        }
      }
    }
  }

  // Exact calendar-month proration so e.g. Apr 1–Oct 31 = 7.00 exact months (no 28/30/31-day drift!)
  let monthsAccruedRaw = 0;
  for (let m = 0; m < 12; m++) {
    const dim = daysInCalendarMonth(year, m);
    monthsAccruedRaw += accruedDaysByMonth[m] / dim;
  }
  const monthsAccrued = round2(monthsAccruedRaw);

  // Evaluate each official Marbella/Málaga public holiday individually against existing app statuses
  const holidayDetails: HolidayEvaluation[] = holidays.map((h) => {
    const inContract =
      h.date >= effectiveStart && h.date <= effectiveEnd && effectiveStart <= effectiveEnd;
    const shiftsOnDay = dayShiftsByIso.get(h.date) ?? [];
    const hasIT = shiftsOnDay.some(isSickLeaveShift);
    const hasBE = shiftsOnDay.some(isCompanyLeaveShift);
    const hasSFD = shiftsOnDay.some(isDiscontinuoOffShift);
    const activeShiftCode = holidayMap.has(h.date) ? shiftsOnDay[0]?.code : undefined;

    if (!inContract) {
      return {
        ...h,
        earned: false,
        paidInPayroll: false,
        statusKind: 'out_of_contract',
        extraRestDays: 0,
        reason: 'Fuera de fecha de alta',
      };
    }
    if (hasSFD) {
      return {
        ...h,
        earned: false,
        paidInPayroll: false,
        statusKind: 'lost_sfd',
        extraRestDays: 0,
        reason: 'Inactividad fijo discontinuo (SFD)',
        statusCode: 'SFD',
      };
    }
    if (hasBE) {
      return {
        ...h,
        earned: false,
        paidInPayroll: false,
        statusKind: 'lost_be',
        extraRestDays: 0,
        reason: 'Baja empresa (BE)',
        statusCode: 'BE',
      };
    }
    if (hasIT) {
      return {
        ...h,
        earned: false,
        paidInPayroll: false,
        statusKind: 'lost_it',
        extraRestDays: 0,
        reason: isFijoDiscontinuo
          ? 'Baja médica (IT) — no genera festivo pagado'
          : 'Baja médica (IT) — no suma festivo ni 0,4 de descanso',
        statusCode: 'IT',
      };
    }

    if (isFijoDiscontinuo) {
      return {
        ...h,
        earned: false,
        paidInPayroll: true,
        statusKind: 'paid_payroll',
        extraRestDays: 0,
        reason: 'Fijo discontinuo — festivo pagado en nómina (0 días en vacaciones)',
        statusCode: activeShiftCode,
      };
    }

    return {
      ...h,
      earned: true,
      paidInPayroll: false,
      statusKind: 'earned_vac',
      extraRestDays: 0.4,
      reason: 'Alta activa en festivo (+1 festivo y +0,4 descanso)',
      statusCode: activeShiftCode,
    };
  });

  const holidaysTotal = holidays.length; // 14
  const holidaysEarned = isFijoDiscontinuo
    ? 0
    : holidayDetails.filter((h) => h.statusKind === 'earned_vac').length;
  const paidHolidaysCount = isFijoDiscontinuo
    ? holidayDetails.filter((h) => h.statusKind === 'paid_payroll').length
    : 0;
  const holidaysLostBySickLeave = holidayDetails.filter((h) => h.statusKind === 'lost_it').length;
  const holidaysLost = holidayDetails.filter(
    (h) => h.statusKind === 'lost_it' || h.statusKind === 'lost_be' || h.statusKind === 'lost_sfd'
  ).length;
  const holidaysOutOfContract = holidayDetails.filter(
    (h) => h.statusKind === 'out_of_contract'
  ).length;

  // Integer-scaled calculation prevents float drift (e.g. 14 * 0.4 = 5.6 exact)
  const holidayRestRaw = isFijoDiscontinuo ? 0 : Math.round(holidaysEarned * 4) / 10;

  let holidayRestEarned = 0;
  let holidayRestRoundedToFull = false;
  if (!isFijoDiscontinuo) {
    if (holidayRestConfig === 6) {
      if (holidaysEarned === holidaysTotal && holidaysTotal === 14) {
        // Standard full-year Málaga/Marbella convention: 14 × 0,4 = 5,6 → rounded to 6 (14 + 6 = 20 → 50 total)
        holidayRestEarned = 6;
        holidayRestRoundedToFull = true;
      } else {
        holidayRestEarned = holidayRestRaw;
      }
    } else {
      holidayRestEarned = round2(
        holidaysTotal > 0 ? holidaysEarned * (holidayRestConfig / holidaysTotal) : 0
      );
    }
  }

  const vacationBaseEarned = isFijoDiscontinuo
    ? round2(monthsAccruedRaw * 2)
    : round2(monthsAccruedRaw * (vacationBaseConfig / 12));

  const holidaysAndRestTotal = round2(holidaysEarned + holidayRestEarned);
  const totalEntitledDays = isFijoDiscontinuo
    ? round2(vacationBaseEarned + extraAdjustment)
    : round2(vacationBaseEarned + holidaysEarned + holidayRestEarned + extraAdjustment);

  // Fijo consumes V + F; Fijo discontinuo only consumes V (holidays are paid in payroll)
  const takenTotalDays = isFijoDiscontinuo
    ? takenVacationDays
    : takenVacationDays + takenHolidayDays;
  const remainingDays = round2(totalEntitledDays - takenTotalDays);

  return {
    year,
    municipality,
    contractType,
    effectiveStart,
    effectiveEnd,
    totalYearDays,
    windowDays,
    accruedDays,
    monthsAccrued,
    monthlyAccrualRate,
    vacationBaseConfig,
    holidaysTotal,
    holidayRestConfig,
    extraAdjustment,
    vacationBaseEarned,
    holidaysEarned,
    paidHolidaysCount,
    holidaysLost,
    holidaysLostBySickLeave,
    holidaysOutOfContract,
    holidayRestRaw,
    holidayRestEarned,
    holidayRestRoundedToFull,
    holidaysAndRestTotal,
    totalEntitledDays,
    takenVacationDays,
    takenHolidayDays,
    takenTotalDays,
    remainingDays,
    sickDaysCount,
    companyLeaveDaysCount,
    sfdDaysCount,
    holidayDetails,
  };
}

export function formatShortHolidayDate(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  const m = Math.max(0, Math.min(11, Number(parts[1]) - 1));
  return `${Number(parts[2])} ${months[m]}`;
}
