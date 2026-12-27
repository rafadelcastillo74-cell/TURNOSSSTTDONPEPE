import React, { useState } from 'react';
import { Clock, Moon, Pencil, Plus, RotateCcw, Trash2, Check, X, Sun } from 'lucide-react';
import { ShiftType } from '../types';
import {
  computeNightOverlapHours,
  computeShiftNightHours,
  formatHoursLabel,
  isAbsenceOrOffShift,
} from '../lib/weekUtils';

interface ShiftTypesManagerProps {
  teamName?: string;
  shiftTypes: ShiftType[];
  onRenameTeam?: (newName: string) => Promise<void>;
  onSaveShift: (shift: Omit<ShiftType, 'ownerId'>, isNew: boolean) => Promise<void>;
  onDeleteShift: (shiftId: string) => Promise<void>;
  onRestoreDefaults: () => Promise<void>;
}

const COLOR_SWATCHES = ['#D97706', '#0284C7', '#4338CA', '#059669', '#E11D48', '#7C3AED', '#0D9488'];

const TIME_PRESETS = [
  { label: '07:00 – 15:00', start: '07:00', end: '15:00' },
  { label: '08:00 – 16:00', start: '08:00', end: '16:00' },
  { label: '15:00 – 23:00', start: '15:00', end: '23:00' },
  { label: '16:00 – 00:00', start: '16:00', end: '00:00' },
  { label: '23:00 – 07:00', start: '23:00', end: '07:00' },
  { label: '00:00 – 08:00', start: '00:00', end: '08:00' },
];

function shiftHourString(hhmm: string, deltaHours: number): string {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const totalMinutes = (((h * 60 + m + deltaHours * 60) % 1440) + 1440) % 1440;
  const nextH = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const nextM = String(totalMinutes % 60).padStart(2, '0');
  return `${nextH}:${nextM}`;
}

export const ShiftTypesManager: React.FC<ShiftTypesManagerProps> = ({
  teamName,
  shiftTypes,
  onRenameTeam,
  onSaveShift,
  onDeleteShift,
  onRestoreDefaults,
}) => {
  const [editing, setEditing] = useState<Omit<ShiftType, 'ownerId'> | null>(null);
  const [editingIsAbsence, setEditingIsAbsence] = useState(false);
  const [nightMode, setNightMode] = useState<'window' | 'fixed'>('window');
  const [isNew, setIsNew] = useState(true);
  const [saving, setSaving] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [editingTeamTitle, setEditingTeamTitle] = useState(false);
  const [teamTitleDraft, setTeamTitleDraft] = useState(teamName || '');
  const [savingTeamTitle, setSavingTeamTitle] = useState(false);

  const handleSaveTeamTitle = async () => {
    if (!onRenameTeam) return;
    const clean = teamTitleDraft.trim();
    if (!clean || savingTeamTitle) {
      setEditingTeamTitle(false);
      return;
    }
    setSavingTeamTitle(true);
    try {
      await onRenameTeam(clean);
      setEditingTeamTitle(false);
    } finally {
      setSavingTeamTitle(false);
    }
  };

  const sorted = [...shiftTypes].sort((a, b) => a.sortOrder - b.sortOrder);
  const workSorted = sorted.filter((s) => !isAbsenceOrOffShift(s));

  const startCreate = (asAbsence = false) => {
    setIsNew(true);
    setEditingIsAbsence(asAbsence);
    setNightMode('window');
    setEditing({
      id: asAbsence ? `estado_${Date.now()}` : `turno_${Date.now()}`,
      name: '',
      code: '',
      startTime: asAbsence ? '00:00' : '07:00',
      endTime: asAbsence ? '00:00' : '15:00',
      color: asAbsence ? '#E11D48' : '#059669',
      minStaff: asAbsence ? 0 : 1,
      maxStaff: asAbsence ? 50 : 3,
      sortOrder: sorted.length + 1,
      active: true,
      hasNightHours: false,
      nightStartTime: '22:00',
      nightEndTime: '06:00',
      nightHours: 0,
    });
  };

  const startEdit = (shift: ShiftType) => {
    setIsNew(false);
    setEditingIsAbsence(isAbsenceOrOffShift(shift));
    const isFixedMode =
      Boolean(shift.hasNightHours) &&
      shift.nightStartTime === '00:00' &&
      shift.nightEndTime === '00:00';
    setNightMode(isFixedMode ? 'fixed' : 'window');
    setEditing({
      id: shift.id,
      name: shift.name,
      code: shift.code,
      startTime: shift.startTime,
      endTime: shift.endTime,
      color: shift.color,
      minStaff: shift.minStaff,
      maxStaff: shift.maxStaff,
      sortOrder: shift.sortOrder,
      active: shift.active,
      hasNightHours: Boolean(shift.hasNightHours),
      nightStartTime: isFixedMode ? '22:00' : shift.nightStartTime || '22:00',
      nightEndTime: isFixedMode ? '06:00' : shift.nightEndTime || '06:00',
      nightHours:
        typeof shift.nightHours === 'number'
          ? shift.nightHours
          : computeShiftNightHours(shift),
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editing.name.trim()) return;
    setSaving(true);
    try {
      let payload: Omit<ShiftType, 'ownerId'>;
      if (editingIsAbsence) {
        payload = {
          ...editing,
          startTime: '00:00',
          endTime: '00:00',
          minStaff: 0,
          maxStaff: 50,
          hasNightHours: false,
          nightStartTime: '00:00',
          nightEndTime: '00:00',
          nightHours: 0,
        };
      } else if (!editing.hasNightHours) {
        payload = {
          ...editing,
          hasNightHours: false,
          nightStartTime: '00:00',
          nightEndTime: '00:00',
          nightHours: 0,
        };
      } else if (nightMode === 'fixed') {
        payload = {
          ...editing,
          hasNightHours: true,
          nightStartTime: '00:00',
          nightEndTime: '00:00',
          nightHours: Number(editing.nightHours ?? 0),
        };
      } else {
        const ns = editing.nightStartTime || '22:00';
        const ne = editing.nightEndTime || '06:00';
        payload = {
          ...editing,
          hasNightHours: true,
          nightStartTime: ns,
          nightEndTime: ne,
          nightHours: computeNightOverlapHours(editing.startTime, editing.endTime, ns, ne),
        };
      }
      await onSaveShift(payload, isNew);
      setEditing(null);
    } finally {
      setSaving(false);
    }
  };

  const handleOffsetAllShifts = async (deltaHours: number) => {
    if (workSorted.length === 0 || batchBusy) return;
    setBatchBusy(true);
    try {
      for (const s of workSorted) {
        const nextStart = shiftHourString(s.startTime, deltaHours);
        const nextEnd = shiftHourString(s.endTime, deltaHours);
        const isFixed = s.hasNightHours && s.nightStartTime === '00:00' && s.nightEndTime === '00:00';
        const nextNightHours = !s.hasNightHours
          ? 0
          : isFixed
          ? s.nightHours ?? 0
          : computeNightOverlapHours(
              nextStart,
              nextEnd,
              s.nightStartTime || '22:00',
              s.nightEndTime || '06:00'
            );
        await onSaveShift(
          {
            id: s.id,
            name: s.name,
            code: s.code,
            startTime: nextStart,
            endTime: nextEnd,
            color: s.color,
            minStaff: s.minStaff,
            maxStaff: s.maxStaff,
            sortOrder: s.sortOrder,
            active: s.active,
            hasNightHours: Boolean(s.hasNightHours),
            nightStartTime: s.nightStartTime || (s.hasNightHours ? '22:00' : '00:00'),
            nightEndTime: s.nightEndTime || (s.hasNightHours ? '06:00' : '00:00'),
            nightHours: nextNightHours,
          },
          false
        );
      }
    } finally {
      setBatchBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-xl px-5 py-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              Turnos y horarios{teamName && !editingTeamTitle ? ` · ${teamName}` : ''}
            </h2>
            {onRenameTeam && !editingTeamTitle && (
              <button
                type="button"
                onClick={() => {
                  setTeamTitleDraft(teamName || '');
                  setEditingTeamTitle(true);
                }}
                className="p-1 rounded-md text-slate-400 hover:bg-slate-100 hover:text-indigo-700"
                title="Editar nombre del equipo"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            )}
            {editingTeamTitle && (
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  maxLength={80}
                  value={teamTitleDraft}
                  onChange={(e) => setTeamTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSaveTeamTitle();
                    if (e.key === 'Escape') setEditingTeamTitle(false);
                  }}
                  className="rounded-md border border-indigo-300 px-2.5 py-1 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  autoFocus
                />
                <button
                  type="button"
                  disabled={savingTeamTitle}
                  onClick={() => void handleSaveTeamTitle()}
                  className="p-1.5 rounded bg-indigo-600 text-white hover:bg-indigo-700"
                  title="Guardar nombre"
                >
                  <Check className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setEditingTeamTitle(false)}
                  className="p-1.5 rounded text-slate-500 hover:bg-slate-100"
                  title="Cancelar"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Crea turnos nuevos o cambia las horas cuando cambie la temporada o el sol (ej. de 08:00–16:00 a 07:00–15:00) sin perder las asignaciones.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {sorted.length > 0 && (
            <div className="flex items-center gap-1 border border-slate-200 rounded-lg p-1 bg-slate-50">
              <Sun className="w-3.5 h-3.5 text-amber-600 ml-1.5" />
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => void handleOffsetAllShifts(-1)}
                title="Adelantar todos los turnos 1 hora (ej. 08–16 pasa a 07–15 y 16–00 pasa a 15–23)"
                className="px-2.5 py-1 text-xs font-medium rounded-md text-slate-700 hover:bg-white hover:text-indigo-700 disabled:opacity-50 whitespace-nowrap"
              >
                -1h todos
              </button>
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => void handleOffsetAllShifts(1)}
                title="Retrasar todos los turnos 1 hora (ej. 07–15 pasa a 08–16 y 15–23 pasa a 16–00)"
                className="px-2.5 py-1 text-xs font-medium rounded-md text-slate-700 hover:bg-white hover:text-indigo-700 disabled:opacity-50 whitespace-nowrap"
              >
                +1h todos
              </button>
            </div>
          )}
          <button
            type="button"
            onClick={() => void onRestoreDefaults()}
            className="px-3.5 py-2 text-xs font-medium border border-slate-200 bg-white text-slate-700 rounded-lg hover:bg-slate-50 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Restaurar turnos y ausencias</span>
          </button>
          <button
            type="button"
            onClick={() => startCreate(true)}
            className="px-3.5 py-2 text-xs font-medium border border-indigo-200 bg-indigo-50 text-indigo-800 rounded-lg hover:bg-indigo-100 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Nuevo estado / ausencia</span>
          </button>
          <button
            type="button"
            onClick={() => startCreate(false)}
            className="px-4 py-2 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Nuevo turno</span>
          </button>
        </div>
      </div>

      {editing && (
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-indigo-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h3 className="text-sm font-semibold text-slate-900">
              {isNew
                ? editingIsAbsence
                  ? 'Crear estado / ausencia con diminutivo'
                  : 'Crear nuevo tipo de turno'
                : `Editar: ${editing.name}`}
            </h3>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setEditingIsAbsence(false);
                    if (editing.startTime === '00:00' && editing.endTime === '00:00') {
                      setEditing({ ...editing, startTime: '08:00', endTime: '16:00', minStaff: 1, maxStaff: 4 });
                    }
                  }}
                  className={`px-2.5 py-1 rounded-md font-medium ${!editingIsAbsence ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
                >
                  Turno con horario
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingIsAbsence(true);
                    setEditing({ ...editing, startTime: '00:00', endTime: '00:00', minStaff: 0, maxStaff: 50 });
                  }}
                  className={`px-2.5 py-1 rounded-md font-medium ${editingIsAbsence ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
                >
                  Estado / ausencia (sin horas)
                </button>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">
                {editingIsAbsence ? 'Nombre del estado *' : 'Nombre del turno *'}
              </label>
              <input
                type="text"
                required
                maxLength={60}
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                placeholder={editingIsAbsence ? 'Ej.: Curso, Baja, Permiso...' : 'Ej.: Refuerzo mañana'}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Diminutivo (en casillas) *</label>
              <input
                type="text"
                required
                maxLength={8}
                value={editing.code}
                onChange={(e) => setEditing({ ...editing, code: e.target.value.toUpperCase() })}
                placeholder={editingIsAbsence ? 'Ej.: CUR, BAJ, PRM' : 'Ej.: M, T, N, R1'}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            {!editingIsAbsence && (
              <>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700">Hora inicio</label>
                  <input
                    type="time"
                    required
                    value={editing.startTime}
                    onChange={(e) => setEditing({ ...editing, startTime: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700">Hora fin</label>
                  <input
                    type="time"
                    required
                    value={editing.endTime}
                    onChange={(e) => setEditing({ ...editing, endTime: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </>
            )}
          </div>

          {!editingIsAbsence && (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 mr-1">Atajos horarios:</span>
                {TIME_PRESETS.map((p) => {
                  const selected = editing.startTime === p.start && editing.endTime === p.end;
                  return (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() =>
                        setEditing({ ...editing, startTime: p.start, endTime: p.end })
                      }
                      className={`px-2.5 py-1 rounded-md border text-[11px] font-mono-tabular transition-colors ${
                        selected
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-indigo-300'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>

              {/* Nocturnal Hours Configuration */}
              <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/70 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(editing.hasNightHours)}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        const ns = editing.nightStartTime || '22:00';
                        const ne = editing.nightEndTime || '06:00';
                        setEditing({
                          ...editing,
                          hasNightHours: enabled,
                          nightStartTime: ns,
                          nightEndTime: ne,
                          nightHours: enabled
                            ? computeNightOverlapHours(editing.startTime, editing.endTime, ns, ne)
                            : 0,
                        });
                      }}
                      className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <Moon className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Este turno lleva horas nocturnas</span>
                  </label>

                  {editing.hasNightHours && (
                    <div className="flex items-center gap-1 p-0.5 bg-white border border-slate-200 rounded-md text-[11px]">
                      <button
                        type="button"
                        onClick={() => setNightMode('window')}
                        className={`px-2 py-1 rounded font-medium ${
                          nightMode === 'window'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Según franja horaria
                      </button>
                      <button
                        type="button"
                        onClick={() => setNightMode('fixed')}
                        className={`px-2 py-1 rounded font-medium ${
                          nightMode === 'fixed'
                            ? 'bg-indigo-600 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Horas fijas
                      </button>
                    </div>
                  )}
                </div>

                {editing.hasNightHours && (
                  nightMode === 'window' ? (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-600">
                          Inicio horario nocturno
                        </label>
                        <input
                          type="time"
                          value={editing.nightStartTime || '22:00'}
                          onChange={(e) =>
                            setEditing({ ...editing, nightStartTime: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-600">
                          Fin horario nocturno
                        </label>
                        <input
                          type="time"
                          value={editing.nightEndTime || '06:00'}
                          onChange={(e) =>
                            setEditing({ ...editing, nightEndTime: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>
                      <div className="text-xs text-slate-700 bg-white border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between">
                        <span className="text-slate-500">Cómputo por turno:</span>
                        <span className="font-mono-tabular font-bold text-indigo-700">
                          {formatHoursLabel(
                            computeNightOverlapHours(
                              editing.startTime,
                              editing.endTime,
                              editing.nightStartTime || '22:00',
                              editing.nightEndTime || '06:00'
                            )
                          )}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-600">
                          Horas nocturnas exactas por cada turno (0 – 24 h)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={24}
                          step={0.5}
                          value={editing.nightHours ?? 0}
                          onChange={(e) =>
                            setEditing({ ...editing, nightHours: Number(e.target.value) })
                          }
                          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Se sumará esta cantidad exacta al conteo de horas nocturnas cada vez que alguien haga este turno.
                      </p>
                    </div>
                  )
                )}
              </div>
            </>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Mínimo personas</label>
              <input
                type="number"
                min={0}
                max={50}
                value={editing.minStaff}
                onChange={(e) => setEditing({ ...editing, minStaff: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Máximo personas</label>
              <input
                type="number"
                min={1}
                max={50}
                value={editing.maxStaff}
                onChange={(e) => setEditing({ ...editing, maxStaff: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Orden en tabla</label>
              <input
                type="number"
                min={0}
                max={100}
                value={editing.sortOrder}
                onChange={(e) => setEditing({ ...editing, sortOrder: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Color indicador</label>
              <div className="flex items-center gap-2 py-1.5">
                {COLOR_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setEditing({ ...editing, color: hex })}
                    className={`w-6 h-6 rounded-md transition-transform ${
                      editing.color === hex ? 'ring-2 ring-offset-2 ring-slate-900 scale-110' : ''
                    }`}
                    style={{ backgroundColor: hex }}
                    aria-label={`Color ${hex}`}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-100">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={editing.active}
                onChange={(e) => setEditing({ ...editing, active: e.target.checked })}
                className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>Turno activo en el cuadrante</span>
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{saving ? 'Guardando...' : 'Guardar turno'}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Shifts Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {sorted.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <Clock className="w-8 h-8 text-slate-300 mx-auto" />
            <h3 className="text-sm font-semibold text-slate-900">Sin turnos configurados</h3>
            <p className="text-xs text-slate-500">
              Pulsa «Restaurar M / T / N» para cargar Mañana (08–16), Tarde (16–00) y Noche (00–08).
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <th className="px-4 py-3">Turno / Estado</th>
                  <th className="px-4 py-3">Diminutivo</th>
                  <th className="px-4 py-3">Horario</th>
                  <th className="px-4 py-3">Nocturnidad</th>
                  <th className="px-4 py-3 text-right tabular-nums">Cobertura mín / máx</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {sorted.map((s) => {
                  const isAbs = isAbsenceOrOffShift(s);
                  const nightHrs = computeShiftNightHours(s);
                  const isFixedNight =
                    s.hasNightHours && s.nightStartTime === '00:00' && s.nightEndTime === '00:00';
                  return (
                  <tr key={s.id} className={`hover:bg-slate-50/70 ${!s.active ? 'opacity-55' : ''}`}>
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: s.color }}
                        />
                        <span>{s.name}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono-tabular font-bold text-slate-800">{s.code}</td>
                    <td className="px-4 py-3 font-mono-tabular text-slate-600">
                      {isAbs ? 'Sin horario (todo el día)' : `${s.startTime} – ${s.endTime}`}
                    </td>
                    <td className="px-4 py-3 font-mono-tabular text-slate-700">
                      {isAbs ? (
                        <span className="text-slate-400">—</span>
                      ) : s.hasNightHours ? (
                        <span className="inline-flex items-center gap-1 text-indigo-700 font-semibold">
                          <Moon className="w-3 h-3 shrink-0" />
                          <span>
                            {formatHoursLabel(nightHrs)}
                            {!isFixedNight && s.nightStartTime && s.nightEndTime
                              ? ` (${s.nightStartTime}–${s.nightEndTime})`
                              : ' fijas'}
                          </span>
                        </span>
                      ) : (
                        <span className="text-slate-400">No</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-tabular text-slate-700">
                      {isAbs ? 'Ausencia / libranza' : `${s.minStaff} / ${s.maxStaff} personas`}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {s.active ? 'Activo' : 'Desactivado'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => startEdit(s)}
                          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-indigo-600"
                          title="Editar"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteShift(s.id)}
                          className="p-1.5 rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700"
                          title="Eliminar"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
