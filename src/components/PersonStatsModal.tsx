import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CalendarRange,
  Check,
  CheckCircle2,
  Copy,
  Moon,
  Palmtree,
  User,
  X,
  XCircle,
} from 'lucide-react';
import {
  HolidayMunicipality,
  ScheduleEntry,
  ShiftType,
  TeamMember,
  WeeklySchedule,
} from '../types';
import {
  applyShiftOverrides,
  computeShiftDurationHours,
  computeShiftNightHours,
  formatHoursLabel,
  getRoleBadgeStyle,
  getWeekDates,
  isAbsenceOrOffShift,
  MonthWeekRow,
  sortTeamMembers,
} from '../lib/weekUtils';
import {
  calculateMalagaVacationBalance,
  formatDaysEs,
  formatShortHolidayDate,
} from '../lib/malagaHolidays';

type StatsPeriod = 'semana' | 'mes' | 'anio' | 'todo';

interface PersonStatsModalProps {
  teamName: string;
  members: TeamMember[];
  initialMemberId: string;
  shiftTypes: ShiftType[];
  schedules: WeeklySchedule[];
  activeWeekId: string;
  activeWeekStart: string;
  activeWeekLabel: string;
  activeWeekEntries: ScheduleEntry[];
  monthLabel: string;
  monthRows: MonthWeekRow[];
  cachedEntriesByWeekId: Record<string, ScheduleEntry[]>;
  onLoadWeeks: (weekIds: string[]) => Promise<Record<string, ScheduleEntry[]>>;
  onOpenShiftsTab?: () => void;
  onAssignVacationRange?: (member: TeamMember) => void;
  onClose: () => void;
}

interface ShiftStatBucket {
  shift: ShiftType;
  isAbsence: boolean;
  count: number;
  totalHours: number;
  nightHours: number;
  dates: Array<{ iso: string; label: string; note?: string }>;
}

function formatShortEsDate(iso: string, dayShort: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return `${dayShort} ${iso}`;
  return `${dayShort} ${parts[2]}/${parts[1]}`;
}

export const PersonStatsModal: React.FC<PersonStatsModalProps> = ({
  teamName,
  members,
  initialMemberId,
  shiftTypes,
  schedules,
  activeWeekId,
  activeWeekStart,
  activeWeekLabel,
  activeWeekEntries,
  monthLabel,
  monthRows,
  cachedEntriesByWeekId,
  onLoadWeeks,
  onOpenShiftsTab,
  onAssignVacationRange,
  onClose,
}) => {
  const [selectedMemberId, setSelectedMemberId] = useState<string>(initialMemberId);
  const [period, setPeriod] = useState<StatsPeriod>('semana');
  const [loadingPeriod, setLoadingPeriod] = useState(false);
  const [localCache, setLocalCache] = useState<Record<string, ScheduleEntry[]>>(() => ({
    ...cachedEntriesByWeekId,
    [activeWeekId]: activeWeekEntries,
  }));
  const [copied, setCopied] = useState(false);
  const [municipalityOverride, setMunicipalityOverride] = useState<HolidayMunicipality | null>(
    null
  );

  const selectedYear = useMemo(() => {
    const firstIso = monthRows[0]?.dates.find((d) => d.inMonth)?.iso || activeWeekStart;
    return Number(firstIso.slice(0, 4)) || new Date().getFullYear();
  }, [monthRows, activeWeekStart]);

  useEffect(() => {
    setLocalCache((prev) => ({
      ...prev,
      ...cachedEntriesByWeekId,
      [activeWeekId]: activeWeekEntries,
    }));
  }, [cachedEntriesByWeekId, activeWeekId, activeWeekEntries]);

  const yearWeekIds = useMemo(() => {
    const yStr = String(selectedYear);
    const ids = schedules
      .filter((s) => {
        const dates = getWeekDates(s.weekStart);
        return dates.some((d) => d.iso.startsWith(yStr));
      })
      .map((s) => s.id);
    if (
      !ids.includes(activeWeekId) &&
      getWeekDates(activeWeekStart).some((d) => d.iso.startsWith(yStr))
    ) {
      ids.push(activeWeekId);
    }
    return ids;
  }, [schedules, activeWeekId, activeWeekStart, selectedYear]);

  const weekIdsForPeriod = useMemo(() => {
    if (period === 'semana') return [activeWeekId];
    if (period === 'mes') return monthRows.map((r) => r.weekId);
    if (period === 'anio') return yearWeekIds;
    const allIds = schedules.map((s) => s.id);
    if (!allIds.includes(activeWeekId)) allIds.push(activeWeekId);
    return allIds;
  }, [period, activeWeekId, monthRows, schedules, yearWeekIds]);

  useEffect(() => {
    const targetIds = Array.from(new Set([...yearWeekIds, ...weekIdsForPeriod]));
    const missing = targetIds.filter((wId) => localCache[wId] === undefined);
    if (missing.length === 0) return;

    let cancelled = false;
    setLoadingPeriod(true);
    void onLoadWeeks(missing)
      .then((fetched) => {
        if (cancelled) return;
        setLocalCache((prev) => ({ ...prev, ...fetched }));
      })
      .finally(() => {
        if (!cancelled) setLoadingPeriod(false);
      });
    return () => {
      cancelled = true;
    };
  }, [yearWeekIds, weekIdsForPeriod, localCache, onLoadWeeks]);

  const sortedMembers = useMemo(() => sortTeamMembers(members), [members]);

  const selectedMember = useMemo(
    () => sortedMembers.find((m) => m.id === selectedMemberId) ?? sortedMembers[0] ?? null,
    [sortedMembers, selectedMemberId]
  );

  const scheduleByWeekId = useMemo(
    () => new Map(schedules.map((s) => [s.id, s])),
    [schedules]
  );

  const monthRowByWeekId = useMemo(
    () => new Map(monthRows.map((r) => [r.weekId, r])),
    [monthRows]
  );

  const hasAnyShiftWithNightHours = useMemo(
    () => shiftTypes.some((s) => s.hasNightHours && !isAbsenceOrOffShift(s)),
    [shiftTypes]
  );

  const computed = useMemo(() => {
    const baseSortedShifts = [...shiftTypes].sort((a, b) => a.sortOrder - b.sortOrder);
    const buckets = new Map<string, ShiftStatBucket>();
    for (const s of baseSortedShifts) {
      buckets.set(s.id, {
        shift: s,
        isAbsence: isAbsenceOrOffShift(s),
        count: 0,
        totalHours: 0,
        nightHours: 0,
        dates: [],
      });
    }

    if (!selectedMember) {
      return {
        buckets: [] as ShiftStatBucket[],
        workCount: 0,
        workHours: 0,
        nightHours: 0,
        offAndHolidayCount: 0,
        leaveAndSickCount: 0,
        totalAssignedDays: 0,
      };
    }

    const seenWeekDateKeys = new Set<string>();

    for (const wId of weekIdsForPeriod) {
      const sched = scheduleByWeekId.get(wId);
      const wStart =
        wId === activeWeekId
          ? activeWeekStart
          : sched?.weekStart || monthRowByWeekId.get(wId)?.weekStart;
      if (!wStart) continue;

      const weekDates = getWeekDates(wStart);
      const monthRow = monthRowByWeekId.get(wId);
      const weekEntries =
        wId === activeWeekId ? activeWeekEntries : localCache[wId] ?? [];
      const effectiveShifts = applyShiftOverrides(shiftTypes, sched?.shiftOverrides);
      const effMap = new Map(effectiveShifts.map((s) => [s.id, s]));

      for (const entry of weekEntries) {
        if (entry.memberId !== selectedMember.id) continue;
        const dayInfo = weekDates[entry.dayIndex];
        if (!dayInfo) continue;

        if (period === 'mes' && monthRow && !monthRow.dates[entry.dayIndex]?.inMonth) {
          continue;
        }
        if (period === 'anio' && !dayInfo.iso.startsWith(String(selectedYear))) {
          continue;
        }

        const dedupKey = `${dayInfo.iso}::${entry.shiftTypeId}::${entry.id}`;
        if (seenWeekDateKeys.has(dedupKey)) continue;
        seenWeekDateKeys.add(dedupKey);

        const effShift = effMap.get(entry.shiftTypeId);
        const bucketShift: ShiftType =
          effShift ?? {
            id: entry.shiftTypeId,
            ownerId: entry.ownerId,
            name: entry.shiftTypeId,
            code: entry.shiftTypeId.slice(0, 4).toUpperCase(),
            startTime: '00:00',
            endTime: '00:00',
            color: '#64748B',
            minStaff: 0,
            maxStaff: 50,
            sortOrder: 99,
            active: true,
          };

        let bucket = buckets.get(bucketShift.id);
        if (!bucket) {
          bucket = {
            shift: bucketShift,
            isAbsence: isAbsenceOrOffShift(bucketShift),
            count: 0,
            totalHours: 0,
            nightHours: 0,
            dates: [],
          };
          buckets.set(bucketShift.id, bucket);
        }

        bucket.count += 1;
        if (!bucket.isAbsence) {
          bucket.totalHours += computeShiftDurationHours(
            bucketShift.startTime,
            bucketShift.endTime
          );
          bucket.nightHours += computeShiftNightHours(bucketShift);
        }
        bucket.dates.push({
          iso: dayInfo.iso,
          label: formatShortEsDate(dayInfo.iso, dayInfo.short),
          note: entry.note || undefined,
        });
      }
    }

    const list = Array.from(buckets.values()).map((b) => ({
      ...b,
      dates: [...b.dates].sort((a, x) => a.iso.localeCompare(x.iso)),
      totalHours: Math.round(b.totalHours * 100) / 100,
      nightHours: Math.round(b.nightHours * 100) / 100,
    }));

    // Order: work shifts first by sortOrder, then absence/off shifts by sortOrder
    list.sort((a, b) => {
      if (a.isAbsence !== b.isAbsence) return a.isAbsence ? 1 : -1;
      return a.shift.sortOrder - b.shift.sortOrder;
    });

    let workCount = 0;
    let workHours = 0;
    let nightHours = 0;
    let offAndHolidayCount = 0;
    let leaveAndSickCount = 0;

    for (const b of list) {
      if (!b.isAbsence) {
        workCount += b.count;
        workHours += b.totalHours;
        nightHours += b.nightHours;
      } else if (
        b.shift.id === 'estado_libre' ||
        b.shift.id === 'estado_festivo' ||
        b.shift.code === 'L' ||
        b.shift.code === 'F'
      ) {
        offAndHolidayCount += b.count;
      } else {
        leaveAndSickCount += b.count;
      }
    }

    return {
      buckets: list,
      workCount,
      workHours: Math.round(workHours * 100) / 100,
      nightHours: Math.round(nightHours * 100) / 100,
      offAndHolidayCount,
      leaveAndSickCount,
      totalAssignedDays: workCount + offAndHolidayCount + leaveAndSickCount,
    };
  }, [
    shiftTypes,
    selectedMember,
    weekIdsForPeriod,
    scheduleByWeekId,
    activeWeekId,
    activeWeekStart,
    monthRowByWeekId,
    activeWeekEntries,
    localCache,
    period,
    selectedYear,
  ]);

  const vacationBalance = useMemo(() => {
    if (!selectedMember) return null;
    const dayShiftsByIso = new Map<string, ShiftType[]>();
    const yStr = String(selectedYear);

    for (const wId of yearWeekIds) {
      const sched = scheduleByWeekId.get(wId);
      const wStart =
        wId === activeWeekId
          ? activeWeekStart
          : sched?.weekStart || monthRowByWeekId.get(wId)?.weekStart;
      if (!wStart) continue;

      const weekDates = getWeekDates(wStart);
      const weekEntries = wId === activeWeekId ? activeWeekEntries : localCache[wId] ?? [];
      const effShifts = applyShiftOverrides(shiftTypes, sched?.shiftOverrides);
      const effMap = new Map(effShifts.map((s) => [s.id, s]));

      for (const entry of weekEntries) {
        if (entry.memberId !== selectedMember.id) continue;
        const dayInfo = weekDates[entry.dayIndex];
        if (!dayInfo || !dayInfo.iso.startsWith(yStr)) continue;
        const sh = effMap.get(entry.shiftTypeId);
        if (!sh) continue;
        const list = dayShiftsByIso.get(dayInfo.iso) ?? [];
        list.push(sh);
        dayShiftsByIso.set(dayInfo.iso, list);
      }
    }

    return calculateMalagaVacationBalance({
      year: selectedYear,
      member: selectedMember,
      dayShiftsByIso,
      municipalityOverride: municipalityOverride ?? undefined,
    });
  }, [
    selectedMember,
    selectedYear,
    yearWeekIds,
    scheduleByWeekId,
    activeWeekId,
    activeWeekStart,
    monthRowByWeekId,
    activeWeekEntries,
    localCache,
    shiftTypes,
    municipalityOverride,
  ]);

  const effectiveMunicipality: HolidayMunicipality =
    municipalityOverride ?? selectedMember?.holidayMunicipality ?? 'marbella';

  const periodSubtitle =
    period === 'semana'
      ? `Semana ${activeWeekLabel}`
      : period === 'mes'
      ? `Mes ${monthLabel}`
      : period === 'anio'
      ? `Año ${selectedYear}`
      : `Historial completo (${schedules.length} semanas guardadas)`;

  const handleCopySummary = async () => {
    if (!selectedMember) return;
    const vacLines = vacationBalance
      ? vacationBalance.contractType === 'fijo_discontinuo'
        ? [
            '',
            `Vacaciones ${vacationBalance.year} · Contrato Fijo discontinuo (${vacationBalance.municipality === 'malaga' ? 'Málaga' : 'Marbella'}):`,
            `  · Vacaciones generadas (2/mes): ${formatDaysEs(vacationBalance.vacationBaseEarned)} (${formatDaysEs(vacationBalance.monthsAccrued)} meses trabajados)`,
            `  · Festivos en alta: ${vacationBalance.paidHolidaysCount} (pagados en nómina · 0 días en vacaciones)`,
            ...(vacationBalance.holidaysLostBySickLeave > 0
              ? [`  · Festivos en baja médica (IT): ${vacationBalance.holidaysLostBySickLeave} (descontados)`]
              : []),
            `  · Total correspondiente: ${formatDaysEs(vacationBalance.totalEntitledDays)} días`,
            `  · Disfrutados (V): ${vacationBalance.takenVacationDays}`,
            `  · SALDO RESTANTE: ${formatDaysEs(vacationBalance.remainingDays)} días`,
          ]
        : [
            '',
            `Vacaciones ${vacationBalance.year} · Contrato Fijo (${vacationBalance.municipality === 'malaga' ? 'Málaga' : 'Marbella'}):`,
            `  · Base devengada (2,5/mes): ${formatDaysEs(vacationBalance.vacationBaseEarned)}/${formatDaysEs(vacationBalance.vacationBaseConfig)}`,
            `  · Festivos activos: ${vacationBalance.holidaysEarned}/${vacationBalance.holidaysTotal} (${vacationBalance.holidaysLostBySickLeave} en baja IT)`,
            `  · Extra 0,4/festivo: ${formatDaysEs(vacationBalance.holidayRestEarned)}${
              vacationBalance.holidayRestRoundedToFull ? ` (${formatDaysEs(vacationBalance.holidayRestRaw)} redondeado a 6)` : ''
            }`,
            `  · Total correspondiente: ${formatDaysEs(vacationBalance.totalEntitledDays)} días`,
            `  · Disfrutados (V + F): ${vacationBalance.takenTotalDays} (V: ${vacationBalance.takenVacationDays}, F: ${vacationBalance.takenHolidayDays})`,
            `  · SALDO RESTANTE: ${formatDaysEs(vacationBalance.remainingDays)} días`,
          ]
      : [];
    const lines = [
      `${selectedMember.name} · ${teamName} (${periodSubtitle})`,
      `- Turnos trabajados: ${computed.workCount} (${formatHoursLabel(computed.workHours)})`,
      `- Horas nocturnas: ${formatHoursLabel(computed.nightHours)}`,
      `- Días libres y festivos: ${computed.offAndHolidayCount}`,
      `- Vacaciones / bajas / permisos: ${computed.leaveAndSickCount}`,
      ...vacLines,
      '',
      'Desglose:',
      ...computed.buckets
        .filter((b) => b.count > 0)
        .map((b) => {
          const extras: string[] = [];
          if (!b.isAbsence && b.totalHours > 0) extras.push(formatHoursLabel(b.totalHours));
          if (b.nightHours > 0) extras.push(`${formatHoursLabel(b.nightHours)} noct.`);
          return `  · ${b.shift.name} (${b.shift.code}): ${b.count}${extras.length ? ` [${extras.join(', ')}]` : ''}`;
        }),
    ];
    await navigator.clipboard.writeText(lines.join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 2200);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <BarChart3 className="w-4 h-4 text-indigo-600 shrink-0" />
            <div>
              <h2 className="text-base font-bold text-slate-900 font-display">
                Conteo de turnos y horas nocturnas
              </h2>
              <p className="text-xs text-slate-500">
                {teamName} · {periodSubtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {selectedMember && (
              <button
                type="button"
                onClick={() => void handleCopySummary()}
                className="px-3 py-1.5 text-xs font-medium border border-slate-200 bg-white text-slate-700 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copiado' : 'Copiar resumen'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-200/60 hover:text-slate-700"
              aria-label="Cerrar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Person & Period Selectors */}
        <div className="px-5 py-3.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <User className="w-4 h-4 text-indigo-600 shrink-0" />
              <span className="font-semibold">Persona:</span>
              <select
                value={selectedMember?.id || ''}
                onChange={(e) => setSelectedMemberId(e.target.value)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {sortedMembers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                    {m.role ? ` (${m.role})` : ''}
                  </option>
                ))}
              </select>
            </label>
            {selectedMember?.role?.trim() && (() => {
              const rs = getRoleBadgeStyle(selectedMember.role);
              return (
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium ${rs.bgClass} ${rs.textClass} ${rs.borderClass}`}
                >
                  {selectedMember.role.trim()}
                </span>
              );
            })()}
            {selectedMember && (
              <span
                className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                  selectedMember.contractType === 'fijo_discontinuo'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-indigo-50 text-indigo-800 border-indigo-200'
                }`}
              >
                {selectedMember.contractType === 'fijo_discontinuo'
                  ? 'Fijo discontinuo'
                  : 'Fijo'}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
            {(
              [
                { id: 'semana', label: 'Esta semana' },
                { id: 'mes', label: `Mes (${monthLabel})` },
                { id: 'anio', label: `Año ${selectedYear}` },
                { id: 'todo', label: 'Todo el historial' },
              ] as Array<{ id: StatsPeriod; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriod(opt.id)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                  period === opt.id
                    ? 'bg-white text-slate-900 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {!selectedMember ? (
            <div className="py-10 text-center text-xs text-slate-500">
              No hay personas creadas en este equipo todavía.
            </div>
          ) : loadingPeriod ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Calculando turnos y horas desde las semanas guardadas...
            </div>
          ) : (
            <>
              {/* Quick Worker Jump Strip */}
              {sortedMembers.length > 1 && sortedMembers.length <= 14 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {sortedMembers.map((m) => {
                    const active = m.id === selectedMember.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setSelectedMemberId(m.id)}
                        className={`px-2.5 py-1 rounded-md border text-xs font-medium transition-colors ${
                          active
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-900 font-semibold'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {m.name}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Málaga Hospitality Convention Vacation Balance */}
              {vacationBalance && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/45 p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-emerald-950">
                        <Palmtree className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>
                          Vacaciones reales {vacationBalance.year} · Convenio Hostelería Málaga
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${
                            vacationBalance.contractType === 'fijo_discontinuo'
                              ? 'bg-amber-100 border-amber-300 text-amber-900'
                              : 'bg-indigo-100 border-indigo-300 text-indigo-900'
                          }`}
                        >
                          {vacationBalance.contractType === 'fijo_discontinuo'
                            ? 'Fijo discontinuo'
                            : 'Fijo'}
                        </span>
                      </div>
                      <p className="text-[11px] text-emerald-900/80">
                        Periodo activo: {formatShortHolidayDate(vacationBalance.effectiveStart)} –{' '}
                        {formatShortHolidayDate(vacationBalance.effectiveEnd)} ·{' '}
                        {formatDaysEs(vacationBalance.monthsAccrued)} meses ({vacationBalance.accruedDays}/{vacationBalance.totalYearDays} d. devengo)
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex rounded-lg border border-emerald-200 bg-white p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setMunicipalityOverride('marbella')}
                          className={`px-2 py-0.5 rounded-md font-medium transition-colors ${
                            effectiveMunicipality === 'marbella'
                              ? 'bg-emerald-600 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Marbella
                        </button>
                        <button
                          type="button"
                          onClick={() => setMunicipalityOverride('malaga')}
                          className={`px-2 py-0.5 rounded-md font-medium transition-colors ${
                            effectiveMunicipality === 'malaga'
                              ? 'bg-emerald-600 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Málaga
                        </button>
                      </div>

                      {onAssignVacationRange && (
                        <button
                          type="button"
                          onClick={() => onAssignVacationRange(selectedMember)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700 flex items-center gap-1 whitespace-nowrap"
                        >
                          <CalendarRange className="w-3.5 h-3.5" />
                          <span>Marcar vacaciones de {selectedMember.name.split(' ')[0]}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-stretch">
                    <div className="md:col-span-3 rounded-lg bg-white border border-emerald-200 px-3.5 py-2.5 flex flex-col justify-center">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wide text-emerald-700">
                        Saldo restante
                      </span>
                      <div className="flex items-baseline gap-1.5 mt-0.5">
                        <span
                          className={`text-3xl font-bold font-mono-tabular ${
                            vacationBalance.remainingDays < 0 ? 'text-rose-600' : 'text-emerald-700'
                          }`}
                        >
                          {formatDaysEs(vacationBalance.remainingDays)}
                        </span>
                        <span className="text-xs text-slate-500">días</span>
                      </div>
                      <span className="text-[10.5px] text-slate-500 mt-0.5 font-mono-tabular">
                        {formatDaysEs(vacationBalance.totalEntitledDays)} corresp. − {formatDaysEs(vacationBalance.takenTotalDays)} disfr.
                      </span>
                    </div>

                    {vacationBalance.contractType === 'fijo_discontinuo' ? (
                      <div className="md:col-span-9 grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                          <div className="text-[10.5px] text-slate-500">Vacaciones (2/mes)</div>
                          <div className="text-base font-bold text-slate-900 font-mono-tabular mt-0.5">
                            {formatDaysEs(vacationBalance.vacationBaseEarned)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {formatDaysEs(vacationBalance.monthsAccrued)} meses × 2
                          </div>
                        </div>
                        <div className="rounded-lg bg-amber-50/70 border border-amber-200 px-3 py-2">
                          <div className="text-[10.5px] text-amber-900 font-medium">Festivos pagados</div>
                          <div className="text-base font-bold text-amber-900 font-mono-tabular mt-0.5">
                            {vacationBalance.paidHolidaysCount}
                            <span className="text-[10px] font-medium text-amber-700 ml-1">en nómina</span>
                          </div>
                          <div className="text-[10px] text-amber-800/80">Suman 0 d. aquí</div>
                        </div>
                        <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                          <div className="text-[10.5px] text-slate-500">Extra 0,4/festivo</div>
                          <div className="text-base font-bold text-slate-400 font-mono-tabular mt-0.5">
                            0
                          </div>
                          <div className="text-[10px] text-slate-400">No aplica</div>
                        </div>
                        <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                          <div className="text-[10.5px] text-slate-500">Disfrutados (V)</div>
                          <div className="text-base font-bold text-slate-900 font-mono-tabular mt-0.5">
                            {vacationBalance.takenVacationDays}
                          </div>
                          {vacationBalance.takenHolidayDays > 0 && (
                            <div className="text-[10px] text-slate-400">
                              +{vacationBalance.takenHolidayDays}F informativo
                            </div>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="md:col-span-9 grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                          <div className="text-[10.5px] text-slate-500">Base (2,5/mes)</div>
                          <div className="text-base font-bold text-slate-900 font-mono-tabular mt-0.5">
                            {formatDaysEs(vacationBalance.vacationBaseEarned)}
                            <span className="text-xs font-normal text-slate-400">
                              /{formatDaysEs(vacationBalance.vacationBaseConfig)}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {formatDaysEs(vacationBalance.monthsAccrued)} meses × 2,5
                          </div>
                        </div>
                        <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                          <div className="text-[10.5px] text-slate-500">Festivos en alta</div>
                          <div className="text-base font-bold text-slate-900 font-mono-tabular mt-0.5">
                            {vacationBalance.holidaysEarned}
                            <span className="text-xs font-normal text-slate-400">
                              /{vacationBalance.holidaysTotal}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400">
                            Total fest.: {formatDaysEs(vacationBalance.holidaysAndRestTotal)} d.
                          </div>
                        </div>
                        <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                          <div className="text-[10.5px] text-slate-500">Extra 0,4/festivo</div>
                          <div className="text-base font-bold text-slate-900 font-mono-tabular mt-0.5">
                            {formatDaysEs(vacationBalance.holidayRestEarned)}
                            <span className="text-xs font-normal text-slate-400">
                              /{vacationBalance.holidayRestConfig}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono-tabular">
                            {vacationBalance.holidayRestRoundedToFull
                              ? `${vacationBalance.holidaysEarned}×0,4 = ${formatDaysEs(vacationBalance.holidayRestRaw)} → 6`
                              : `${vacationBalance.holidaysEarned}×0,4 = ${formatDaysEs(vacationBalance.holidayRestRaw)}`}
                          </div>
                        </div>
                        <div className="rounded-lg bg-white border border-slate-200 px-3 py-2">
                          <div className="text-[10.5px] text-slate-500">Disfrutados (V+F)</div>
                          <div className="text-base font-bold text-slate-900 font-mono-tabular mt-0.5">
                            {vacationBalance.takenTotalDays}
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono-tabular">
                            {vacationBalance.takenVacationDays}V · {vacationBalance.takenHolidayDays}F
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {(vacationBalance.extraAdjustment !== 0 ||
                    vacationBalance.holidaysLost > 0 ||
                    vacationBalance.holidaysLostBySickLeave > 0 ||
                    vacationBalance.sickDaysCount > 0 ||
                    vacationBalance.companyLeaveDaysCount > 0 ||
                    vacationBalance.sfdDaysCount > 0) && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      {vacationBalance.extraAdjustment !== 0 && (
                        <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700 font-mono-tabular">
                          Ajuste manual: {vacationBalance.extraAdjustment > 0 ? '+' : ''}
                          {formatDaysEs(vacationBalance.extraAdjustment)}
                        </span>
                      )}
                      {vacationBalance.holidaysLostBySickLeave > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-100 border border-rose-300 text-rose-900 font-medium">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          {vacationBalance.holidaysLostBySickLeave}{' '}
                          {vacationBalance.holidaysLostBySickLeave === 1
                            ? 'festivo en baja médica (IT)'
                            : 'festivos en baja médica (IT)'}{' '}
                          — descontado{vacationBalance.contractType === 'fijo' ? ' (+0,4)' : ''}
                        </span>
                      )}
                      {vacationBalance.holidaysLost > vacationBalance.holidaysLostBySickLeave && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 border border-amber-300 text-amber-900 font-medium">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          {vacationBalance.holidaysLost - vacationBalance.holidaysLostBySickLeave} festivo(s) descontados por BE/SFD
                        </span>
                      )}
                      {vacationBalance.sickDaysCount > 0 && (
                        <span className="px-2 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-800">
                          IT: {vacationBalance.sickDaysCount} d. (mantiene devengo de vacaciones base)
                        </span>
                      )}
                      {vacationBalance.companyLeaveDaysCount > 0 && (
                        <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-300 text-slate-800">
                          BE: {vacationBalance.companyLeaveDaysCount} d.
                        </span>
                      )}
                      {vacationBalance.sfdDaysCount > 0 && (
                        <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900">
                          SFD: {vacationBalance.sfdDaysCount} d. (inactivo)
                        </span>
                      )}
                    </div>
                  )}

                  <details className="group">
                    <summary className="cursor-pointer text-[11px] font-semibold text-emerald-800 hover:underline select-none">
                      Ver detalle de los {vacationBalance.holidaysTotal} festivos oficiales de{' '}
                      {vacationBalance.year} ({effectiveMunicipality === 'malaga' ? 'Málaga capital' : 'Marbella'})
                    </summary>
                    <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px]">
                      {vacationBalance.holidayDetails.map((h) => {
                        const isPaid = h.statusKind === 'paid_payroll';
                        const isEarned = h.statusKind === 'earned_vac';
                        return (
                          <div
                            key={h.date}
                            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border ${
                              isEarned
                                ? 'bg-white border-emerald-200 text-slate-800'
                                : isPaid
                                ? 'bg-sky-50/70 border-sky-200 text-sky-950'
                                : 'bg-amber-50/70 border-amber-200 text-amber-950'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              {isEarned || isPaid ? (
                                <CheckCircle2
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    isPaid ? 'text-sky-600' : 'text-emerald-600'
                                  }`}
                                />
                              ) : (
                                <XCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              )}
                              <span className="font-mono-tabular font-semibold shrink-0">
                                {formatShortHolidayDate(h.date)}
                              </span>
                              <span className="truncate">{h.name}</span>
                            </div>
                            <span className="text-[10px] shrink-0 font-semibold opacity-85">
                              {isEarned
                                ? '+1 + 0,4'
                                : isPaid
                                ? 'Pagado (0 d.)'
                                : h.statusKind === 'lost_it'
                                ? 'Baja IT · 0 d.'
                                : h.statusKind === 'lost_be'
                                ? 'Baja BE · 0 d.'
                                : h.statusKind === 'lost_sfd'
                                ? 'SFD · 0 d.'
                                : 'Fuera alta · 0 d.'}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </details>
                </div>
              )}

              {/* 4 KPI Summary Cards */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/50">
                  <div className="text-[11px] font-medium text-slate-500">Turnos trabajados</div>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="text-2xl font-bold text-slate-900 font-mono-tabular">
                      {computed.workCount}
                    </span>
                    <span className="text-xs font-mono-tabular text-slate-500">
                      ({formatHoursLabel(computed.workHours)})
                    </span>
                  </div>
                </div>

                <div className="border border-indigo-200 rounded-xl p-3.5 bg-indigo-50/40">
                  <div className="text-[11px] font-medium text-indigo-700 flex items-center gap-1">
                    <Moon className="w-3 h-3" />
                    <span>Horas nocturnas</span>
                  </div>
                  <div className="mt-1 text-2xl font-bold text-indigo-900 font-mono-tabular">
                    {formatHoursLabel(computed.nightHours)}
                  </div>
                </div>

                <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/50">
                  <div className="text-[11px] font-medium text-slate-500">
                    Días libres y festivos
                  </div>
                  <div className="mt-1 text-2xl font-bold text-slate-900 font-mono-tabular">
                    {computed.offAndHolidayCount}
                  </div>
                </div>

                <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/50">
                  <div className="text-[11px] font-medium text-slate-500">
                    Vacaciones / bajas / AP
                  </div>
                  <div className="mt-1 text-2xl font-bold text-slate-900 font-mono-tabular">
                    {computed.leaveAndSickCount}
                  </div>
                </div>
              </div>

              {!hasAnyShiftWithNightHours && (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5 text-xs text-amber-900">
                  <span>
                    Ningún turno tiene marcada la nocturnidad todavía. Puedes indicar en{' '}
                    <strong>Turnos</strong> qué turno lleva horas nocturnas y cuál es la franja (ej. 22:00–06:00).
                  </span>
                  {onOpenShiftsTab && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenShiftsTab();
                      }}
                      className="px-2.5 py-1 rounded-md bg-white border border-amber-300 font-semibold text-amber-800 hover:bg-amber-100 whitespace-nowrap"
                    >
                      Configurar nocturnidad
                    </button>
                  )}
                </div>
              )}

              {/* Breakdown Table */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold text-slate-600">
                      <th className="px-4 py-2.5">Turno / Estado</th>
                      <th className="px-3 py-2.5 text-right tabular-nums">Veces / días</th>
                      <th className="px-3 py-2.5 text-right tabular-nums">Horas totales</th>
                      <th className="px-3 py-2.5 text-right tabular-nums">H. nocturnas</th>
                      <th className="px-4 py-2.5">Fechas en el periodo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {computed.buckets.map((b) => (
                      <tr
                        key={b.shift.id}
                        className={b.count === 0 ? 'opacity-50' : 'hover:bg-slate-50/70'}
                      >
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            <span
                              className="inline-flex items-center justify-center min-w-[30px] px-1.5 py-0.5 rounded text-[11px] font-mono-tabular font-bold text-white shrink-0"
                              style={{ backgroundColor: b.shift.color }}
                            >
                              {b.shift.code}
                            </span>
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900">{b.shift.name}</div>
                              <div className="text-[10px] text-slate-500 font-mono-tabular">
                                {b.isAbsence
                                  ? 'Libranza / ausencia'
                                  : `${b.shift.startTime}–${b.shift.endTime}`}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-tabular font-bold text-slate-900">
                          {b.count}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-tabular text-slate-600">
                          {b.isAbsence || b.totalHours === 0 ? '—' : formatHoursLabel(b.totalHours)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-tabular">
                          {b.nightHours > 0 ? (
                            <span className="font-semibold text-indigo-700">
                              {formatHoursLabel(b.nightHours)}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-[11px] text-slate-600">
                          {b.dates.length === 0 ? (
                            <span className="text-slate-400">—</span>
                          ) : (
                            <span>
                              {b.dates.slice(0, 12).map((d) => d.label).join(', ')}
                              {b.dates.length > 12 ? ` (+${b.dates.length - 12} más)` : ''}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
