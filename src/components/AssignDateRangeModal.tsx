import React, { useMemo, useState } from 'react';
import { CalendarRange, Check, Trash2, X, AlertTriangle, Palmtree } from 'lucide-react';
import { ShiftType, TeamMember } from '../types';
import { addDays, isAbsenceOrOffShift, sortTeamMembers } from '../lib/weekUtils';
import {
  expandIsoDateRange,
  formatShortHolidayDate,
  getOfficialHolidaysForYear,
  isCompanyLeaveShift,
  isDiscontinuoOffShift,
  isSickLeaveShift,
  isVacationShift,
} from '../lib/malagaHolidays';

interface AssignDateRangeModalProps {
  teamName: string;
  members: TeamMember[];
  shiftTypes: ShiftType[];
  initialMemberId?: string;
  defaultStartDate: string;
  onApply: (params: {
    member: TeamMember;
    shiftType: ShiftType;
    startDate: string;
    endDate: string;
    replaceExisting: boolean;
    note: string;
  }) => Promise<void>;
  onClear: (params: {
    member: TeamMember;
    startDate: string;
    endDate: string;
  }) => Promise<void>;
  onClose: () => void;
}

export const AssignDateRangeModal: React.FC<AssignDateRangeModalProps> = ({
  teamName,
  members,
  shiftTypes,
  initialMemberId,
  defaultStartDate,
  onApply,
  onClear,
  onClose,
}) => {
  const orderedMembers = useMemo(() => {
    const active = sortTeamMembers(members).filter((m) => m.active);
    return active.length > 0 ? active : sortTeamMembers(members);
  }, [members]);

  const orderedShifts = useMemo(() => {
    const active = shiftTypes.filter((s) => s.active);
    return [...active].sort((a, b) => {
      const aVac = isVacationShift(a) ? 0 : 1;
      const bVac = isVacationShift(b) ? 0 : 1;
      if (aVac !== bVac) return aVac - bVac;
      const aAbs = isAbsenceOrOffShift(a) ? 0 : 1;
      const bAbs = isAbsenceOrOffShift(b) ? 0 : 1;
      if (aAbs !== bAbs) return aAbs - bAbs;
      return a.sortOrder - b.sortOrder;
    });
  }, [shiftTypes]);

  const [selectedMemberId, setSelectedMemberId] = useState<string>(
    () =>
      (initialMemberId && orderedMembers.some((m) => m.id === initialMemberId)
        ? initialMemberId
        : orderedMembers[0]?.id) || ''
  );

  const [selectedShiftId, setSelectedShiftId] = useState<string>(() => {
    const vac = orderedShifts.find(isVacationShift);
    return vac?.id || orderedShifts[0]?.id || '';
  });

  const [startDate, setStartDate] = useState<string>(defaultStartDate);
  const [endDate, setEndDate] = useState<string>(() => addDays(defaultStartDate, 6));
  const [replaceExisting, setReplaceExisting] = useState<boolean>(true);
  const [note, setNote] = useState<string>('');
  const [busy, setBusy] = useState<'apply' | 'clear' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedMember = useMemo(
    () => orderedMembers.find((m) => m.id === selectedMemberId) ?? null,
    [orderedMembers, selectedMemberId]
  );

  const selectedShift = useMemo(
    () => orderedShifts.find((s) => s.id === selectedShiftId) ?? null,
    [orderedShifts, selectedShiftId]
  );

  const expandedDates = useMemo(() => expandIsoDateRange(startDate, endDate, 121), [startDate, endDate]);
  const exceedsMax = expandedDates.length > 120;
  const clampedCount = Math.min(expandedDates.length, 120);

  const holidaysInRange = useMemo(() => {
    if (expandedDates.length === 0 || !selectedMember) return [];
    const municipality = selectedMember.holidayMunicipality ?? 'marbella';
    const years = Array.from(new Set(expandedDates.slice(0, 120).map((d) => Number(d.slice(0, 4)))));
    const dateSet = new Set(expandedDates.slice(0, 120));
    const hits: Array<{ date: string; name: string }> = [];
    for (const y of years) {
      for (const h of getOfficialHolidaysForYear(y, municipality)) {
        if (dateSet.has(h.date)) {
          hits.push({ date: h.date, name: h.name });
        }
      }
    }
    return hits;
  }, [expandedDates, selectedMember]);

  const shiftExcludesHolidays =
    selectedShift !== null &&
    (isSickLeaveShift(selectedShift) ||
      isCompanyLeaveShift(selectedShift) ||
      isDiscontinuoOffShift(selectedShift));

  const setQuickDuration = (days: number) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return;
    setEndDate(addDays(startDate, days - 1));
    setErrorMsg(null);
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!selectedMember) {
      setErrorMsg('Selecciona una persona del equipo.');
      return;
    }
    if (!selectedShift) {
      setErrorMsg('Selecciona un tipo de marca (por ejemplo Vacaciones).');
      return;
    }
    if (expandedDates.length === 0) {
      setErrorMsg('La fecha "Hasta" debe ser igual o posterior a "Desde".');
      return;
    }
    if (exceedsMax) {
      setErrorMsg('Puedes marcar hasta 120 días seguidos de una sola vez.');
      return;
    }
    setBusy('apply');
    try {
      await onApply({
        member: selectedMember,
        shiftType: selectedShift,
        startDate,
        endDate,
        replaceExisting,
        note: note.trim(),
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo guardar el rango en el horario.');
    } finally {
      setBusy(null);
    }
  };

  const handleClear = async () => {
    setErrorMsg(null);
    if (!selectedMember) {
      setErrorMsg('Selecciona una persona del equipo.');
      return;
    }
    if (expandedDates.length === 0 || exceedsMax) {
      setErrorMsg('Elige un rango válido de hasta 120 días.');
      return;
    }
    setBusy('clear');
    try {
      await onClear({
        member: selectedMember,
        startDate,
        endDate,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudieron quitar las marcas.');
    } finally {
      setBusy(null);
    }
  };

  const municipalityLabel =
    (selectedMember?.holidayMunicipality ?? 'marbella') === 'malaga' ? 'Málaga capital' : 'Marbella';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleApply}
        onClick={(e) => e.stopPropagation()}
        className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-4 sm:p-6 space-y-4 shadow-xl max-h-[92vh] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CalendarRange className="w-5 h-5 text-emerald-600 shrink-0" />
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Marcar vacaciones / fechas en el horario
              </h3>
              <p className="text-xs text-slate-500">
                {teamName} · Se graba en todas las semanas del rango y actualiza el conteo automáticamente.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Persona */}
        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-slate-800">1. Persona</label>
          <select
            value={selectedMemberId}
            onChange={(e) => setSelectedMemberId(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            {orderedMembers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.role ? ` (${m.role})` : ''}
                {m.contractType === 'fijo_discontinuo' ? ' · Fijo discontinuo' : ''}
              </option>
            ))}
          </select>
        </div>

        {/* Tipo de marca */}
        <div className="space-y-1.5">
          <label className="block text-xs font-semibold text-slate-800">2. ¿Qué quieres marcar?</label>
          <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto pr-1">
            {orderedShifts.map((s) => {
              const checked = s.id === selectedShiftId;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSelectedShiftId(s.id)}
                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors flex items-center gap-1.5 ${
                    checked
                      ? 'bg-slate-900 border-slate-900 text-white'
                      : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-sm shrink-0"
                    style={{ backgroundColor: s.color }}
                  />
                  <span className="font-mono-tabular font-bold">{s.code}</span>
                  <span>{s.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Fechas */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800">3. Desde qué día hasta qué día</span>
            <div className="flex items-center gap-1">
              {[7, 15, 30].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setQuickDuration(d)}
                  className="px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-600 hover:bg-white hover:text-indigo-700"
                >
                  {d} días
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-[11px] text-slate-500">Desde (incluido)</label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => {
                  const val = e.target.value;
                  setStartDate(val);
                  if (val && endDate && endDate < val) {
                    setEndDate(val);
                  }
                }}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[11px] text-slate-500">Hasta (incluido)</label>
              <input
                type="date"
                required
                min={startDate}
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
          </div>
        </div>

        {/* Live Summary */}
        <div
          className={`rounded-lg border px-3.5 py-2.5 text-xs space-y-1.5 ${
            exceedsMax || expandedDates.length === 0
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : shiftExcludesHolidays && holidaysInRange.length > 0
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            {shiftExcludesHolidays && holidaysInRange.length > 0 ? (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            ) : (
              <Palmtree className="w-4 h-4 text-emerald-600 shrink-0" />
            )}
            <span>
              {expandedDates.length === 0
                ? 'Rango de fechas no válido'
                : exceedsMax
                ? 'Demasiados días (máximo 120 por operación)'
                : `${clampedCount} ${clampedCount === 1 ? 'día natural' : 'días naturales'} seleccionados`}
            </span>
          </div>
          {holidaysInRange.length > 0 && !exceedsMax && (
            <div className="text-[11px] leading-snug">
              <span className="font-semibold">
                {holidaysInRange.length}{' '}
                {holidaysInRange.length === 1 ? 'festivo oficial' : 'festivos oficiales'} ({municipalityLabel}):
              </span>{' '}
              {holidaysInRange
                .map((h) => `${formatShortHolidayDate(h.date)} (${h.name})`)
                .join(' · ')}
              {shiftExcludesHolidays && (
                <div className="mt-1 font-medium text-amber-900">
                  Al marcar {selectedShift?.code}, esos festivos NO contarán ni generarán descanso en el balance.
                </div>
              )}
            </div>
          )}
        </div>

        {/* Nota y opción reemplazar */}
        <div className="space-y-2.5">
          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-slate-600">
              Nota breve opcional (visible en el cuadrante)
            </label>
            <input
              type="text"
              maxLength={120}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ej.: Verano 1ª quincena, baja común..."
              className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={replaceExisting}
              onChange={(e) => setReplaceExisting(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>Reemplazar los turnos que ya tuviera asignados en esos días</span>
          </label>
        </div>

        {errorMsg && (
          <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
            {errorMsg}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            disabled={busy !== null || expandedDates.length === 0 || exceedsMax}
            onClick={() => void handleClear()}
            className="px-3 py-2 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100 disabled:opacity-50 flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{busy === 'clear' ? 'Quitando...' : 'Quitar marcas en este rango'}</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={busy !== null || expandedDates.length === 0 || exceedsMax}
              className="px-4 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1.5"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{busy === 'apply' ? 'Aplicando...' : 'Aplicar al horario'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
