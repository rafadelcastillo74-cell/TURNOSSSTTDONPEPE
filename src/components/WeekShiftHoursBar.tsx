import React, { useEffect, useState } from 'react';
import { Clock, Sun, RotateCcw, Check, Plus, X } from 'lucide-react';
import { ShiftTimeOverride, ShiftType } from '../types';
import { applyShiftOverrides, isAbsenceOrOffShift, shiftHourString } from '../lib/weekUtils';

interface WeekShiftHoursBarProps {
  teamName: string;
  weekLabel: string;
  baseShiftTypes: ShiftType[];
  weekOverrides?: Record<string, ShiftTimeOverride>;
  onSaveWeekOverrides: (overrides: Record<string, ShiftTimeOverride>) => Promise<void>;
  onApplyBaseShiftTimes: (times: Record<string, ShiftTimeOverride>) => Promise<void>;
  onOpenShiftsTab: () => void;
}

export const WeekShiftHoursBar: React.FC<WeekShiftHoursBarProps> = ({
  teamName,
  weekLabel,
  baseShiftTypes,
  weekOverrides,
  onSaveWeekOverrides,
  onApplyBaseShiftTimes,
  onOpenShiftsTab,
}) => {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const activeBaseShifts = [...baseShiftTypes]
    .filter((s) => s.active && !isAbsenceOrOffShift(s))
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const effectiveShifts = applyShiftOverrides(activeBaseShifts, weekOverrides);
  const hasOverrides = Boolean(weekOverrides && Object.keys(weekOverrides).length > 0);

  const [draftTimes, setDraftTimes] = useState<Record<string, ShiftTimeOverride>>({});

  useEffect(() => {
    const map: Record<string, ShiftTimeOverride> = {};
    for (const s of effectiveShifts) {
      map[s.id] = { startTime: s.startTime, endTime: s.endTime };
    }
    setDraftTimes(map);
  }, [baseShiftTypes, weekOverrides, open]);

  if (activeBaseShifts.length === 0) return null;

  const handleOffsetDraft = (deltaHours: number) => {
    setDraftTimes((prev) => {
      const next: Record<string, ShiftTimeOverride> = {};
      for (const s of activeBaseShifts) {
        const cur = prev[s.id] ?? { startTime: s.startTime, endTime: s.endTime };
        next[s.id] = {
          startTime: shiftHourString(cur.startTime, deltaHours),
          endTime: shiftHourString(cur.endTime, deltaHours),
        };
      }
      return next;
    });
  };

  const buildCleanedOverrides = (): Record<string, ShiftTimeOverride> => {
    const out: Record<string, ShiftTimeOverride> = {};
    for (const s of activeBaseShifts) {
      const d = draftTimes[s.id];
      if (!d) continue;
      if (d.startTime !== s.startTime || d.endTime !== s.endTime) {
        out[s.id] = { startTime: d.startTime, endTime: d.endTime };
      }
    }
    return out;
  };

  const handleSaveWeekOnly = async () => {
    setSaving(true);
    try {
      await onSaveWeekOverrides(buildCleanedOverrides());
      setOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleSavePermanent = async () => {
    setSaving(true);
    try {
      await onApplyBaseShiftTimes(draftTimes);
      setOpen(false);
    } finally {
      setSaving(false);
    }
  };

  const handleResetToBase = async () => {
    setSaving(true);
    try {
      await onSaveWeekOverrides({});
      setOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
            <Clock className="w-3.5 h-3.5 text-indigo-600" />
            <span>Horarios ({weekLabel}):</span>
          </span>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-slate-600">
            {effectiveShifts.map((s, idx) => (
              <span key={s.id} className="inline-flex items-center gap-1.5">
                {idx > 0 && <span className="text-slate-300">·</span>}
                <span
                  className="w-2 h-2 rounded-xs shrink-0"
                  style={{ backgroundColor: s.color }}
                />
                <span className="font-medium text-slate-800">{s.name}</span>
                <span className="font-mono-tabular">
                  {s.startTime}–{s.endTime}
                </span>
              </span>
            ))}
          </div>
          {hasOverrides && (
            <span className="text-[11px] font-medium text-amber-700">
              · Horario ajustado para esta semana
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="px-3 py-1.5 text-xs font-medium border border-slate-200 bg-slate-50 text-slate-800 rounded-lg hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            {open ? 'Cerrar horarios' : 'Ajustar horarios de esta semana'}
          </button>
          <button
            type="button"
            onClick={onOpenShiftsTab}
            className="px-3 py-1.5 text-xs font-medium text-indigo-600 hover:text-indigo-700 flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Crear / editar turnos</span>
          </button>
        </div>
      </div>

      {open && (
        <div className="border-t border-slate-100 pt-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-600">
              Cambia a qué hora entra y sale cada turno de <strong>{teamName}</strong> en la semana{' '}
              <strong>{weekLabel}</strong> (ej. de 08:00–16:00 a 07:00–15:00 por temas de sol).
            </p>
            <div className="flex items-center gap-1 border border-slate-200 rounded-lg p-1 bg-slate-50">
              <Sun className="w-3.5 h-3.5 text-amber-600 ml-1" />
              <button
                type="button"
                onClick={() => handleOffsetDraft(-1)}
                className="px-2 py-1 text-[11px] font-medium rounded hover:bg-white text-slate-700 hover:text-indigo-700"
              >
                -1h todos
              </button>
              <button
                type="button"
                onClick={() => handleOffsetDraft(1)}
                className="px-2 py-1 text-[11px] font-medium rounded hover:bg-white text-slate-700 hover:text-indigo-700"
              >
                +1h todos
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {activeBaseShifts.map((s) => {
              const cur = draftTimes[s.id] ?? { startTime: s.startTime, endTime: s.endTime };
              return (
                <div
                  key={s.id}
                  className="border border-slate-200 rounded-lg p-3 bg-slate-50/50 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-900">
                    <span className="flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: s.color }}
                      />
                      <span>{s.name}</span>
                    </span>
                    <span className="text-[11px] font-normal text-slate-400 font-mono-tabular">
                      Base: {s.startTime}–{s.endTime}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-500">Entrada</span>
                      <input
                        type="time"
                        value={cur.startTime}
                        onChange={(e) =>
                          setDraftTimes((prev) => ({
                            ...prev,
                            [s.id]: { ...cur, startTime: e.target.value },
                          }))
                        }
                        className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-slate-500">Salida</span>
                      <input
                        type="time"
                        value={cur.endTime}
                        onChange={(e) =>
                          setDraftTimes((prev) => ({
                            ...prev,
                            [s.id]: { ...cur, endTime: e.target.value },
                          }))
                        }
                        className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </label>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              {hasOverrides && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleResetToBase()}
                  className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Volver al horario base</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 flex items-center gap-1"
              >
                <X className="w-3.5 h-3.5" />
                <span>Cancelar</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSavePermanent()}
                className="px-3.5 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 disabled:opacity-50"
              >
                Aplicar fijo al equipo
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveWeekOnly()}
                className="px-3.5 py-1.5 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{saving ? 'Guardando...' : 'Guardar solo para esta semana'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
