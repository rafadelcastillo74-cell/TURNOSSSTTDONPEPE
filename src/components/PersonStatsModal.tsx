import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, Check, Copy, Moon, User, X } from 'lucide-react';
import { ScheduleEntry, ShiftType, TeamMember, WeeklySchedule } from '../types';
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

  const weekIdsForPeriod = useMemo(() => {
    if (period === 'semana') return [activeWeekId];
    if (period === 'mes') return monthRows.map((r) => r.weekId);
    if (period === 'anio') {
      const yStr = String(selectedYear);
      const ids = schedules
        .filter((s) => {
          const dates = getWeekDates(s.weekStart);
          return dates.some((d) => d.iso.startsWith(yStr));
        })
        .map((s) => s.id);
      if (!ids.includes(activeWeekId) && getWeekDates(activeWeekStart).some((d) => d.iso.startsWith(yStr))) {
        ids.push(activeWeekId);
      }
      return ids;
    }
    const allIds = schedules.map((s) => s.id);
    if (!allIds.includes(activeWeekId)) allIds.push(activeWeekId);
    return allIds;
  }, [period, activeWeekId, activeWeekStart, monthRows, schedules, selectedYear]);

  useEffect(() => {
    if (period === 'semana') return;
    const missing = weekIdsForPeriod.filter((wId) => localCache[wId] === undefined);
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
  }, [period, weekIdsForPeriod, localCache, onLoadWeeks]);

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
    const lines = [
      `${selectedMember.name} · ${teamName} (${periodSubtitle})`,
      `- Turnos trabajados: ${computed.workCount} (${formatHoursLabel(computed.workHours)})`,
      `- Horas nocturnas: ${formatHoursLabel(computed.nightHours)}`,
      `- Días libres y festivos: ${computed.offAndHolidayCount}`,
      `- Vacaciones / bajas / permisos: ${computed.leaveAndSickCount}`,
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
