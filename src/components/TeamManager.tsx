import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Check,
  GripVertical,
  Palmtree,
  Pencil,
  Plus,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { ContractType, DayKey, HolidayMunicipality, ShiftType, TeamMember } from '../types';
import {
  COMMON_ROLE_SUGGESTIONS,
  DAYS_META,
  getRoleBadgeStyle,
  isAbsenceOrOffShift,
  sortTeamMembers,
} from '../lib/weekUtils';

interface TeamManagerProps {
  teamName?: string;
  members: TeamMember[];
  shiftTypes: ShiftType[];
  onRenameTeam?: (newName: string) => Promise<void>;
  onSaveMember: (member: Omit<TeamMember, 'ownerId'>, isNew: boolean) => Promise<void>;
  onReorderMembers?: (orderedIds: string[]) => Promise<void>;
  onDeleteMember: (memberId: string) => Promise<void>;
  onInspectMember?: (member: TeamMember) => void;
  onAssignVacations?: (member: TeamMember) => void;
}

const EMPTY_FORM: Omit<TeamMember, 'ownerId'> = {
  id: '',
  name: '',
  role: '',
  allowedShiftIds: [],
  preferredShiftIds: [],
  unavailableDays: [],
  maxWeeklyShifts: 5,
  notes: '',
  active: true,
};

export const TeamManager: React.FC<TeamManagerProps> = ({
  teamName,
  members,
  shiftTypes,
  onRenameTeam,
  onSaveMember,
  onReorderMembers,
  onDeleteMember,
  onInspectMember,
  onAssignVacations,
}) => {
  const [editing, setEditing] = useState<Omit<TeamMember, 'ownerId'> | null>(null);
  const [isNew, setIsNew] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingTeamTitle, setEditingTeamTitle] = useState(false);
  const [teamTitleDraft, setTeamTitleDraft] = useState(teamName || '');
  const [savingTeamTitle, setSavingTeamTitle] = useState(false);
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [draggedMemberId, setDraggedMemberId] = useState<string | null>(null);
  const [dragOverMemberId, setDragOverMemberId] = useState<string | null>(null);

  const orderedMembers = useMemo(() => sortTeamMembers(members), [members]);

  const distinctRoles = useMemo(() => {
    const set = new Set<string>();
    for (const m of orderedMembers) {
      const r = m.role.trim();
      if (r) set.add(r);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [orderedMembers]);

  const roleSuggestions = useMemo(() => {
    const merged = new Set<string>([...distinctRoles, ...COMMON_ROLE_SUGGESTIONS]);
    return Array.from(merged);
  }, [distinctRoles]);

  const filteredMembers = useMemo(() => {
    if (roleFilter === 'all') return orderedMembers;
    if (roleFilter === '__none__') return orderedMembers.filter((m) => !m.role.trim());
    return orderedMembers.filter((m) => m.role.trim() === roleFilter);
  }, [orderedMembers, roleFilter]);

  const sortedShifts = [...shiftTypes].sort((a, b) => a.sortOrder - b.sortOrder);
  const workShifts = sortedShifts.filter((s) => !isAbsenceOrOffShift(s));

  const startCreate = () => {
    setIsNew(true);
    const maxSort = orderedMembers.reduce(
      (mx, m, i) => Math.max(mx, typeof m.sortOrder === 'number' ? m.sortOrder : i),
      -1
    );
    setEditing({
      ...EMPTY_FORM,
      id: `persona_${Date.now()}`,
      allowedShiftIds: workShifts.filter((s) => s.active).map((s) => s.id),
      sortOrder: Math.min(10000, maxSort + 1),
      contractType: 'fijo',
      holidayMunicipality: 'marbella',
      vacationBaseDays: 30,
      holidayRestDays: 6,
      extraVacationDays: 0,
    });
  };

  const startEdit = (member: TeamMember) => {
    setIsNew(false);
    setEditing({
      id: member.id,
      name: member.name,
      role: member.role,
      allowedShiftIds: [...member.allowedShiftIds],
      preferredShiftIds: [...member.preferredShiftIds],
      unavailableDays: [...member.unavailableDays],
      maxWeeklyShifts: member.maxWeeklyShifts,
      notes: member.notes,
      ...(typeof member.sortOrder === 'number' ? { sortOrder: member.sortOrder } : {}),
      contractType: member.contractType ?? 'fijo',
      contractStartDate: member.contractStartDate ?? '',
      contractEndDate: member.contractEndDate ?? '',
      holidayMunicipality: member.holidayMunicipality ?? 'marbella',
      vacationBaseDays: typeof member.vacationBaseDays === 'number' ? member.vacationBaseDays : 30,
      holidayRestDays: typeof member.holidayRestDays === 'number' ? member.holidayRestDays : 6,
      extraVacationDays: typeof member.extraVacationDays === 'number' ? member.extraVacationDays : 0,
      active: member.active,
    });
  };

  const toggleShiftInList = (field: 'allowedShiftIds' | 'preferredShiftIds', shiftId: string) => {
    if (!editing) return;
    const current = editing[field];
    const next = current.includes(shiftId)
      ? current.filter((id) => id !== shiftId)
      : [...current, shiftId];
    setEditing({ ...editing, [field]: next });
  };

  const toggleUnavailableDay = (day: DayKey) => {
    if (!editing) return;
    const exists = editing.unavailableDays.includes(day);
    setEditing({
      ...editing,
      unavailableDays: exists
        ? editing.unavailableDays.filter((d) => d !== day)
        : [...editing.unavailableDays, day],
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editing.name.trim()) return;
    setSaving(true);
    try {
      await onSaveMember(editing, isNew);
      setEditing(null);
    } finally {
      setSaving(false);
    }
  };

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

  const moveMemberByIndex = async (fromIdx: number, toIdx: number) => {
    if (!onReorderMembers) return;
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= orderedMembers.length || toIdx >= orderedMembers.length) {
      return;
    }
    if (fromIdx === toIdx) return;
    const next = [...orderedMembers];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    await onReorderMembers(next.map((m) => m.id));
  };

  const canReorder = Boolean(onReorderMembers) && roleFilter === 'all' && orderedMembers.length > 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-xl px-5 py-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              Equipo y disponibilidad{teamName && !editingTeamTitle ? ` · ${teamName}` : ''}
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
            Define los cargos, turnos permitidos, libranzas y el orden visual en que aparecen en el cuadrante sin perder sus turnos asignados.
          </p>
        </div>
        <button
          type="button"
          onClick={startCreate}
          className="px-4 py-2 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors flex items-center gap-2 whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Añadir persona</span>
        </button>
      </div>

      {/* Editor Panel */}
      {editing && (
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-indigo-200 rounded-xl p-5 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="text-sm font-semibold text-slate-900">
              {isNew ? 'Nueva persona en el equipo' : `Editar a ${editing.name}`}
            </h3>
            <button
              type="button"
              onClick={() => setEditing(null)}
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Nombre completo *</label>
              <input
                type="text"
                required
                maxLength={80}
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                placeholder="Ej.: Laura Gómez"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">Cargo / puesto</label>
              <input
                type="text"
                maxLength={60}
                value={editing.role}
                onChange={(e) => setEditing({ ...editing, role: e.target.value })}
                placeholder="Ej.: Encargado/a, Oficial, Auxiliar..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <div className="flex flex-wrap gap-1 pt-0.5">
                {roleSuggestions.slice(0, 8).map((sug) => (
                  <button
                    key={sug}
                    type="button"
                    onClick={() => setEditing({ ...editing, role: sug })}
                    className={`px-2 py-0.5 rounded border text-[10px] font-medium transition-colors ${
                      editing.role.trim() === sug
                        ? 'bg-indigo-600 border-indigo-600 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-indigo-50 hover:text-indigo-700'
                    }`}
                  >
                    {sug}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">
                Máximo turnos por semana
              </label>
              <select
                value={editing.maxWeeklyShifts}
                onChange={(e) =>
                  setEditing({ ...editing, maxWeeklyShifts: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? 'turno' : 'turnos'} / semana
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Allowed Shifts */}
            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-700">
                Turnos permitidos (si marcas solo Mañana, nunca irá a Tarde o Noche)
              </div>
              <div className="flex flex-wrap gap-2">
                {workShifts.map((shift) => {
                  const checked = editing.allowedShiftIds.includes(shift.id);
                  return (
                    <button
                      key={shift.id}
                      type="button"
                      onClick={() => toggleShiftInList('allowedShiftIds', shift.id)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors flex items-center gap-1.5 ${
                        checked
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <span>{shift.name}</span>
                      <span className="font-mono-tabular opacity-80">
                        {shift.startTime}–{shift.endTime}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Preferred Shifts */}
            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-700">
                Turnos preferidos (prioridad al generar)
              </div>
              <div className="flex flex-wrap gap-2">
                {workShifts.map((shift) => {
                  const checked = editing.preferredShiftIds.includes(shift.id);
                  return (
                    <button
                      key={shift.id}
                      type="button"
                      onClick={() => toggleShiftInList('preferredShiftIds', shift.id)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                        checked
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      {shift.name}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Unavailable Days */}
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-700">
              Días que NO puede trabajar (libranzas fijas)
            </div>
            <div className="flex flex-wrap gap-2">
              {DAYS_META.map((day) => {
                const blocked = editing.unavailableDays.includes(day.key);
                return (
                  <button
                    key={day.key}
                    type="button"
                    onClick={() => toggleUnavailableDay(day.key)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                      blocked
                        ? 'bg-rose-600 border-rose-600 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    {day.full}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Notes & Active toggle */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
            <div className="md:col-span-2 space-y-1.5">
              <label className="block text-xs font-medium text-slate-700">
                Comentarios sobre esta persona (para tener en cuenta al generar)
              </label>
              <input
                type="text"
                maxLength={400}
                value={editing.notes}
                onChange={(e) => setEditing({ ...editing, notes: e.target.value })}
                placeholder="Ej.: Solo puede trabajar por la mañana por estudios, o prefiere librar fines de semana alternos..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>

            <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 py-2 cursor-pointer">
              <input
                type="checkbox"
                checked={editing.active}
                onChange={(e) => setEditing({ ...editing, active: e.target.checked })}
                className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>Incluir en cuadrantes activos</span>
            </label>
          </div>

          {/* Convenio Hostelería Málaga / Vacaciones */}
          <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-950">
                <Palmtree className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  {editing.contractType === 'fijo_discontinuo'
                    ? 'Convenio y vacaciones (Fijo discontinuo · 2 días/mes · festivos pagados)'
                    : 'Convenio y vacaciones (Fijo · 2,5/mes + festivos + 0,4 descanso)'}
                </span>
              </div>
              <span className="text-[11px] text-emerald-800/80">
                Solo visible para administración
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-slate-700">Tipo de contrato</label>
                <select
                  value={editing.contractType ?? 'fijo'}
                  onChange={(e) =>
                    setEditing({ ...editing, contractType: e.target.value as ContractType })
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="fijo">Fijo</option>
                  <option value="fijo_discontinuo">Fijo discontinuo</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-slate-700">Festivos locales</label>
                <select
                  value={editing.holidayMunicipality ?? 'marbella'}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      holidayMunicipality: e.target.value as HolidayMunicipality,
                    })
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="marbella">Marbella (11 jun · 19 oct)</option>
                  <option value="malaga">Málaga (19 ago · 8 sep)</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-slate-700">Alta desde (opcional)</label>
                <input
                  type="date"
                  value={editing.contractStartDate ?? ''}
                  onChange={(e) => setEditing({ ...editing, contractStartDate: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-medium text-slate-700">Baja hasta (opcional)</label>
                <input
                  type="date"
                  value={editing.contractEndDate ?? ''}
                  onChange={(e) => setEditing({ ...editing, contractEndDate: e.target.value })}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>

            {editing.contractType === 'fijo_discontinuo' ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-950">
                <span>
                  <strong>Fijo discontinuo:</strong> genera exactamente <strong>2 días de vacaciones por mes trabajado</strong>. Los festivos en alta se pagan en nómina (<strong>0 días</strong> al contador de vacaciones y sin 0,4 de descanso).
                </span>
                <label className="flex items-center gap-2 shrink-0">
                  <span className="font-medium text-slate-700">Ajuste (+/-)</span>
                  <input
                    type="number"
                    step={0.5}
                    min={-60}
                    max={60}
                    value={editing.extraVacationDays ?? 0}
                    onChange={(e) =>
                      setEditing({ ...editing, extraVacationDays: Number(e.target.value) })
                    }
                    className="w-20 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </label>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-3 max-w-lg">
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-700">
                    Días base (2,5/mes)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={editing.vacationBaseDays ?? 30}
                    onChange={(e) =>
                      setEditing({ ...editing, vacationBaseDays: Number(e.target.value) })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-700">
                    Extra festivos (0,4→6)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={editing.holidayRestDays ?? 6}
                    onChange={(e) =>
                      setEditing({ ...editing, holidayRestDays: Number(e.target.value) })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[11px] font-medium text-slate-700">Ajuste (+/-)</label>
                  <input
                    type="number"
                    step={0.5}
                    min={-60}
                    max={60}
                    value={editing.extraVacationDays ?? 0}
                    onChange={(e) =>
                      setEditing({ ...editing, extraVacationDays: Number(e.target.value) })
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-tabular text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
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
              <span>{saving ? 'Guardando...' : 'Guardar en Firebase'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Team Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {orderedMembers.length > 0 && (
          <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-slate-500 font-medium mr-1">Filtrar por cargo:</span>
              <button
                type="button"
                onClick={() => setRoleFilter('all')}
                className={`px-2.5 py-1 rounded-md border font-medium transition-colors ${
                  roleFilter === 'all'
                    ? 'border-indigo-500 bg-indigo-50 text-indigo-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                }`}
              >
                Todos ({orderedMembers.length})
              </button>
              {distinctRoles.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRoleFilter(r)}
                  className={`px-2.5 py-1 rounded-md border font-medium transition-colors ${
                    roleFilter === r
                      ? 'border-indigo-500 bg-indigo-50 text-indigo-800'
                      : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {r} ({orderedMembers.filter((m) => m.role.trim() === r).length})
                </button>
              ))}
              {orderedMembers.some((m) => !m.role.trim()) && distinctRoles.length > 0 && (
                <button
                  type="button"
                  onClick={() => setRoleFilter('__none__')}
                  className={`px-2.5 py-1 rounded-md border font-medium transition-colors ${
                    roleFilter === '__none__'
                      ? 'border-indigo-500 bg-indigo-50 text-indigo-800'
                      : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sin cargo ({orderedMembers.filter((m) => !m.role.trim()).length})
                </button>
              )}
            </div>
            {onReorderMembers && (
              <span className="text-[11px] text-slate-500">
                {roleFilter !== 'all'
                  ? 'Quita el filtro para reordenar filas'
                  : 'Usa las flechas o arrastra filas para ordenar en el cuadrante (mantiene los turnos)'}
              </span>
            )}
          </div>
        )}

        {orderedMembers.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <Users className="w-8 h-8 text-slate-300 mx-auto" />
            <h3 className="text-sm font-semibold text-slate-900">Tu equipo está vacío</h3>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Añade los nombres de tu equipo, sus cargos, turnos permitidos (mañana, tarde o noche) y sus libranzas. Todo quedará guardado en tu cuenta de Firebase.
            </p>
            <button
              type="button"
              onClick={startCreate}
              className="px-4 py-2 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700"
            >
              Añadir primera persona
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                  {canReorder && <th className="px-3 py-3 w-24">Orden</th>}
                  <th className="px-4 py-3">Nombre</th>
                  <th className="px-4 py-3">Cargo</th>
                  <th className="px-4 py-3">Turnos permitidos</th>
                  <th className="px-4 py-3">No disponible</th>
                  <th className="px-4 py-3 text-right tabular-nums">Máx/sem</th>
                  <th className="px-4 py-3">Comentarios</th>
                  <th className="px-4 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredMembers.map((m, visibleIdx) => {
                  const fullIdx = orderedMembers.findIndex((item) => item.id === m.id);
                  const allowedText =
                    m.allowedShiftIds.length === 0
                      ? 'Todos los turnos'
                      : workShifts
                          .filter((s) => m.allowedShiftIds.includes(s.id))
                          .map((s) => s.name)
                          .join(' · ') || 'Todos los turnos';
                  const unavailText =
                    m.unavailableDays.length === 0
                      ? 'Todos los días'
                      : m.unavailableDays
                          .map((k) => DAYS_META.find((d) => d.key === k)?.short || k)
                          .join(', ');
                  const roleStyle = m.role.trim() ? getRoleBadgeStyle(m.role) : null;
                  const isDropTarget = dragOverMemberId === m.id && draggedMemberId !== m.id;

                  return (
                    <tr
                      key={m.id}
                      draggable={canReorder}
                      onDragStart={() => {
                        if (!canReorder) return;
                        setDraggedMemberId(m.id);
                      }}
                      onDragOver={(e) => {
                        if (!canReorder || !draggedMemberId) return;
                        e.preventDefault();
                        if (dragOverMemberId !== m.id) setDragOverMemberId(m.id);
                      }}
                      onDragLeave={() => {
                        if (dragOverMemberId === m.id) setDragOverMemberId(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (!canReorder || !draggedMemberId) return;
                        const fromIdx = orderedMembers.findIndex((item) => item.id === draggedMemberId);
                        const toIdx = orderedMembers.findIndex((item) => item.id === m.id);
                        setDraggedMemberId(null);
                        setDragOverMemberId(null);
                        if (fromIdx !== -1 && toIdx !== -1 && fromIdx !== toIdx) {
                          void moveMemberByIndex(fromIdx, toIdx);
                        }
                      }}
                      onDragEnd={() => {
                        setDraggedMemberId(null);
                        setDragOverMemberId(null);
                      }}
                      className={`hover:bg-slate-50/70 ${!m.active ? 'opacity-55' : ''} ${
                        isDropTarget ? 'bg-indigo-50/60 ring-2 ring-inset ring-indigo-400' : ''
                      }`}
                    >
                      {canReorder && (
                        <td className="px-3 py-3 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <span
                              className="cursor-grab text-slate-400 hover:text-slate-600 p-0.5"
                              title="Arrastrar fila"
                            >
                              <GripVertical className="w-3.5 h-3.5" />
                            </span>
                            <span className="font-mono-tabular text-[11px] text-slate-400 w-4 text-center">
                              {visibleIdx + 1}
                            </span>
                            <button
                              type="button"
                              disabled={fullIdx <= 0}
                              onClick={() => void moveMemberByIndex(fullIdx, fullIdx - 1)}
                              className="p-1 rounded border border-slate-200 text-slate-600 hover:bg-white hover:text-indigo-700 disabled:opacity-30"
                              title="Subir en el listado"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={fullIdx >= orderedMembers.length - 1}
                              onClick={() => void moveMemberByIndex(fullIdx, fullIdx + 1)}
                              className="p-1 rounded border border-slate-200 text-slate-600 hover:bg-white hover:text-indigo-700 disabled:opacity-30"
                              title="Bajar en el listado"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{m.name}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${
                              m.contractType === 'fijo_discontinuo'
                                ? 'bg-amber-50 border-amber-200 text-amber-800'
                                : 'bg-indigo-50 border-indigo-200 text-indigo-800'
                            }`}
                          >
                            {m.contractType === 'fijo_discontinuo' ? 'Fijo discontinuo' : 'Fijo'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {m.active ? 'Activo' : 'Inactivo'}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {roleStyle ? (
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium ${roleStyle.bgClass} ${roleStyle.textClass} ${roleStyle.borderClass}`}
                          >
                            {m.role.trim()}
                          </span>
                        ) : (
                          <span className="text-slate-400">Sin cargo</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-700">{allowedText}</td>
                      <td className="px-4 py-3 text-slate-600">{unavailText}</td>
                      <td className="px-4 py-3 text-right font-mono-tabular text-slate-800">
                        {m.maxWeeklyShifts}
                      </td>
                      <td className="px-4 py-3 text-slate-600 max-w-xs truncate" title={m.notes}>
                        {m.notes || '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {onAssignVacations && (
                            <button
                              type="button"
                              onClick={() => onAssignVacations(m)}
                              className="px-2 py-1 rounded-lg text-emerald-700 bg-emerald-50 hover:bg-emerald-100 text-[11px] font-medium flex items-center gap-1"
                              title="Marcar vacaciones o ausencias por fechas"
                            >
                              <Palmtree className="w-3 h-3" />
                              <span>Vacaciones</span>
                            </button>
                          )}
                          {onInspectMember && (
                            <button
                              type="button"
                              onClick={() => onInspectMember(m)}
                              className="px-2 py-1 rounded-lg text-indigo-700 bg-indigo-50 hover:bg-indigo-100 text-[11px] font-medium flex items-center gap-1 mr-1"
                              title="Ver conteo de turnos, horas nocturnas y vacaciones restantes"
                            >
                              <BarChart3 className="w-3 h-3" />
                              <span>Conteo</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => startEdit(m)}
                            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-indigo-600"
                            title="Editar"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteMember(m.id)}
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
