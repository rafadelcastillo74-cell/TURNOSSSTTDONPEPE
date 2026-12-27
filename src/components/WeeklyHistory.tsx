import React, { useState } from 'react';
import { Calendar, Copy, Eye, Trash2, CheckCircle2, FileText } from 'lucide-react';
import { ScheduleEntry, ShiftType, WeeklySchedule } from '../types';
import { applyShiftOverrides, DAYS_META } from '../lib/weekUtils';

interface WeeklyHistoryProps {
  teamName?: string;
  schedules: WeeklySchedule[];
  shiftTypes: ShiftType[];
  activeWeekId: string;
  onOpenWeek: (weekStart: string) => void;
  onLoadWeekEntries: (weekId: string) => Promise<ScheduleEntry[]>;
  onToggleStatus: (weekId: string, nextStatus: 'draft' | 'published') => Promise<void>;
  onDeleteWeek: (weekId: string) => Promise<void>;
}

export const WeeklyHistory: React.FC<WeeklyHistoryProps> = ({
  teamName,
  schedules,
  shiftTypes,
  activeWeekId,
  onOpenWeek,
  onLoadWeekEntries,
  onToggleStatus,
  onDeleteWeek,
}) => {
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const [inspectedEntries, setInspectedEntries] = useState<ScheduleEntry[]>([]);
  const [shiftFilter, setShiftFilter] = useState<string>('all');
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const sortedShifts = [...shiftTypes].sort((a, b) => a.sortOrder - b.sortOrder);

  const handleInspect = async (weekId: string) => {
    if (inspectingId === weekId) {
      setInspectingId(null);
      return;
    }
    setInspectingId(weekId);
    setLoadingEntries(true);
    try {
      const list = await onLoadWeekEntries(weekId);
      setInspectedEntries(list);
    } finally {
      setLoadingEntries(false);
    }
  };

  const handleCopyText = async (sched: WeeklySchedule) => {
    const entries =
      inspectingId === sched.id ? inspectedEntries : await onLoadWeekEntries(sched.id);
    const effectiveShifts = applyShiftOverrides(sortedShifts, sched.shiftOverrides);
    const lines: string[] = [
      `${teamName ? `${teamName} — ` : ''}Cuadrante ${sched.label}`,
      '',
    ];
    for (const shift of effectiveShifts) {
      const shiftEntries = entries.filter((e) => e.shiftTypeId === shift.id);
      if (shiftEntries.length === 0) continue;
      lines.push(`${shift.name} (${shift.startTime}–${shift.endTime}):`);
      for (const day of DAYS_META) {
        const idx = DAYS_META.indexOf(day);
        const dayNames = shiftEntries
          .filter((e) => e.dayIndex === idx)
          .map((e) => e.memberName);
        if (dayNames.length > 0) {
          lines.push(`  ${day.full}: ${dayNames.join(', ')}`);
        }
      }
      lines.push('');
    }
    await navigator.clipboard.writeText(lines.join('\n'));
    setCopiedId(sched.id);
    setTimeout(() => setCopiedId(null), 2500);
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Historial y consulta de turnos semanales{teamName ? ` · ${teamName}` : ''}
          </h2>
          <p className="text-xs text-slate-500">
            Consulta los cuadrantes guardados en Firebase por semana y filtra por turnos de mañana, tarde o noche
          </p>
        </div>
        <span className="text-xs font-mono-tabular text-slate-500">
          {schedules.length} {schedules.length === 1 ? 'semana guardada' : 'semanas guardadas'}
        </span>
      </div>

      {schedules.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <Calendar className="w-8 h-8 text-slate-300 mx-auto" />
          <h3 className="text-sm font-semibold text-slate-900">Aún no hay semanas guardadas</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Genera o añade turnos en la pestaña Cuadrante para que queden almacenados y puedas consultarlos cuando quieras.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {schedules.map((sched) => {
            const isInspecting = inspectingId === sched.id;
            const effectiveShifts = applyShiftOverrides(sortedShifts, sched.shiftOverrides);
            const filteredShiftTypes =
              shiftFilter === 'all'
                ? effectiveShifts
                : effectiveShifts.filter((s) => s.id === shiftFilter);

            return (
              <div
                key={sched.id}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden"
              >
                <div className="px-5 py-4 flex flex-wrap items-center justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                      <span>{sched.label}</span>
                      <span className="text-xs font-normal text-slate-400">·</span>
                      <span className="text-xs font-medium text-slate-600">
                        {sched.status === 'published' ? 'Publicada' : 'Borrador'}
                      </span>
                      {sched.id === activeWeekId && (
                        <>
                          <span className="text-xs font-normal text-slate-400">·</span>
                          <span className="text-xs font-medium text-indigo-600">
                            Semana seleccionada
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-xs text-slate-500 truncate max-w-2xl">
                      {sched.summary || sched.instructions || `Inicio: ${sched.weekStart}`}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleInspect(sched.id)}
                      className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{isInspecting ? 'Ocultar detalle' : 'Consultar turnos'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenWeek(sched.weekStart)}
                      className="px-3 py-1.5 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 whitespace-nowrap shrink-0"
                    >
                      Abrir en cuadrante
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        void onToggleStatus(
                          sched.id,
                          sched.status === 'published' ? 'draft' : 'published'
                        )
                      }
                      className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      <span>{sched.status === 'published' ? 'Pasar a borrador' : 'Publicar'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCopyText(sched)}
                      className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                      title="Copiar resumen en texto"
                    >
                      {copiedId === sched.id ? (
                        <FileText className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>

                    {confirmDeleteId === sched.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            void onDeleteWeek(sched.id);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium hover:bg-rose-700"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(sched.id)}
                        className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:bg-rose-50 hover:text-rose-700"
                        title="Eliminar semana"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {isInspecting && (
                  <div className="border-t border-slate-200 bg-slate-50/50 px-5 py-4 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700">
                        Desglose por franja horaria
                      </span>
                      <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
                        <button
                          type="button"
                          onClick={() => setShiftFilter('all')}
                          className={`px-2.5 py-1 text-xs rounded-md ${
                            shiftFilter === 'all'
                              ? 'bg-indigo-600 text-white font-medium'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Todos
                        </button>
                        {sortedShifts.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => setShiftFilter(s.id)}
                            className={`px-2.5 py-1 text-xs rounded-md ${
                              shiftFilter === s.id
                                ? 'bg-indigo-600 text-white font-medium'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {s.name}
                          </button>
                        ))}
                      </div>
                    </div>

                    {loadingEntries ? (
                      <div className="h-24 bg-slate-100 rounded-lg animate-pulse" />
                    ) : (
                      <div className="overflow-x-auto bg-white border border-slate-200 rounded-lg">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                              <th className="px-3 py-2 font-semibold">Turno</th>
                              {DAYS_META.map((d) => (
                                <th key={d.key} className="px-3 py-2 font-semibold">
                                  {d.short}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {filteredShiftTypes.map((shift) => (
                              <tr key={shift.id}>
                                <td className="px-3 py-2.5 font-medium text-slate-900 whitespace-nowrap">
                                  {shift.name}{' '}
                                  <span className="font-mono-tabular text-slate-400">
                                    {shift.startTime}–{shift.endTime}
                                  </span>
                                </td>
                                {DAYS_META.map((d, idx) => {
                                  const names = inspectedEntries
                                    .filter((e) => e.shiftTypeId === shift.id && e.dayIndex === idx)
                                    .map((e) => e.memberName);
                                  return (
                                    <td key={d.key} className="px-3 py-2.5 text-slate-700">
                                      {names.length > 0 ? names.join(', ') : '—'}
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
