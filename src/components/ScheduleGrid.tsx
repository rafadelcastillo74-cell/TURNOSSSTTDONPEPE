import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  GripVertical,
  Plus,
  Trash2,
  AlertTriangle,
  Check,
  X,
  Move,
  Tag,
  UserPlus,
  Eraser,
  BarChart3,
  Moon,
} from 'lucide-react';
import { ScheduleEntry, ShiftType, TeamMember } from '../types';
import {
  COMMON_ROLE_SUGGESTIONS,
  computeShiftNightHours,
  DAYS_META,
  formatHoursLabel,
  getRoleBadgeStyle,
  getWeekDates,
  isAbsenceOrOffShift,
  sortTeamMembers,
} from '../lib/weekUtils';
import { PinchZoomContainer } from './PinchZoomContainer';

interface ScheduleGridProps {
  teamId?: string;
  weekStart: string;
  shiftTypes: ShiftType[];
  teamMembers: TeamMember[];
  entries: ScheduleEntry[];
  loading: boolean;
  onSetMemberDayShift: (dayIndex: number, shiftTypeId: string, member: TeamMember) => Promise<void>;
  onMoveEntry: (
    entryId: string,
    targetDayIndex: number,
    targetShiftId: string,
    targetMember?: TeamMember
  ) => Promise<void>;
  onDeleteEntry: (entryId: string) => Promise<void>;
  onQuickAddMember?: (name: string, role?: string) => Promise<TeamMember>;
  onReorderMembers?: (orderedIds: string[]) => Promise<void>;
  onQuickAddShift?: (params: {
    name: string;
    code: string;
    color: string;
    isAbsence: boolean;
    startTime: string;
    endTime: string;
    hasNightHours?: boolean;
  }) => Promise<ShiftType>;
  onSelectMemberStats?: (member: TeamMember) => void;
  selectedMemberId?: string;
  onSelectedMemberIdChange?: (memberId: string) => void;
  readOnly?: boolean;
}

const QUICK_COLORS = ['#E11D48', '#059669', '#7C3AED', '#0D9488', '#D97706', '#0284C7', '#4338CA'];

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(79, 70, 229, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return `rgba(79, 70, 229, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

type DragState =
  | {
      mode: 'move';
      entry: ScheduleEntry;
      shiftCode: string;
      shiftColor: string;
      startX: number;
      startY: number;
      currentX: number;
      currentY: number;
      active: boolean;
      hoverCell: string | null; // "teamId::dayIndex::memberId"
    }
  | {
      mode: 'stamp';
      shift: ShiftType;
      startX: number;
      startY: number;
      currentX: number;
      currentY: number;
      active: boolean;
      hoverCell: string | null; // "teamId::dayIndex::memberId"
    };

export const ScheduleGrid: React.FC<ScheduleGridProps> = ({
  teamId = 'default',
  weekStart,
  shiftTypes,
  teamMembers,
  entries,
  loading,
  onSetMemberDayShift,
  onMoveEntry,
  onDeleteEntry,
  onQuickAddMember,
  onReorderMembers,
  onQuickAddShift,
  onSelectMemberStats,
  selectedMemberId,
  onSelectedMemberIdChange,
  readOnly = false,
}) => {
  const [shiftFilter, setShiftFilter] = useState<string>('all');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [memberHighlight, setMemberHighlight] = useState<string>('all');
  const [isZoomed, setIsZoomed] = useState(false);
  const [reorderMode, setReorderMode] = useState(false);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [selectedShiftId, setSelectedShiftId] = useState<string | null>(null);
  const [eraseMode, setEraseMode] = useState(false);
  const [pickingCell, setPickingCell] = useState<{ dayIndex: number; member: TeamMember } | null>(
    null
  );
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const [quickMemberName, setQuickMemberName] = useState('');
  const [quickMemberRole, setQuickMemberRole] = useState('');
  const [addingMember, setAddingMember] = useState(false);

  const [showNewCodeForm, setShowNewCodeForm] = useState(false);
  const [newCodeName, setNewCodeName] = useState('');
  const [newCodeShort, setNewCodeShort] = useState('');
  const [newCodeColor, setNewCodeColor] = useState('#E11D48');
  const [newCodeIsAbsence, setNewCodeIsAbsence] = useState(true);
  const [newCodeStart, setNewCodeStart] = useState('08:00');
  const [newCodeEnd, setNewCodeEnd] = useState('16:00');
  const [newCodeNight, setNewCodeNight] = useState(false);
  const [addingShift, setAddingShift] = useState(false);

  const dragRef = useRef<DragState | null>(null);

  const weekDates = useMemo(() => getWeekDates(weekStart), [weekStart]);

  const activeShifts = useMemo(
    () => shiftTypes.filter((s) => s.active).sort((a, b) => a.sortOrder - b.sortOrder),
    [shiftTypes]
  );

  const workShifts = useMemo(
    () => activeShifts.filter((s) => !isAbsenceOrOffShift(s)),
    [activeShifts]
  );
  const absenceShifts = useMemo(
    () => activeShifts.filter((s) => isAbsenceOrOffShift(s)),
    [activeShifts]
  );

  const shiftMap = useMemo(() => new Map(shiftTypes.map((s) => [s.id, s])), [shiftTypes]);
  const selectedShift = useMemo(
    () => (selectedShiftId ? shiftMap.get(selectedShiftId) ?? null : null),
    [selectedShiftId, shiftMap]
  );

  const orderedTeamMembers = useMemo(() => sortTeamMembers(teamMembers), [teamMembers]);
  const activeMembers = useMemo(
    () => orderedTeamMembers.filter((m) => m.active),
    [orderedTeamMembers]
  );
  const memberMap = useMemo(
    () => new Map(orderedTeamMembers.map((m) => [m.id, m])),
    [orderedTeamMembers]
  );

  // Include active members plus any non-active member who still has entries in this week
  const displayMembers = useMemo(() => {
    const activeIds = new Set(activeMembers.map((m) => m.id));
    const extras: TeamMember[] = [];
    const seenExtra = new Set<string>();
    for (const e of entries) {
      if (!activeIds.has(e.memberId) && !seenExtra.has(e.memberId)) {
        seenExtra.add(e.memberId);
        const found = memberMap.get(e.memberId);
        if (found) {
          extras.push(found);
        } else {
          extras.push({
            id: e.memberId,
            ownerId: e.ownerId,
            name: e.memberName,
            role: '',
            allowedShiftIds: [],
            preferredShiftIds: [],
            unavailableDays: [],
            maxWeeklyShifts: 5,
            notes: '',
            active: false,
          });
        }
      }
    }
    return [...activeMembers, ...extras];
  }, [activeMembers, entries, memberMap]);

  const distinctRoles = useMemo(() => {
    const set = new Set<string>();
    for (const m of displayMembers) {
      const r = m.role.trim();
      if (r) set.add(r);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [displayMembers]);

  const roleDatalistOptions = useMemo(
    () => Array.from(new Set([...distinctRoles, ...COMMON_ROLE_SUGGESTIONS])),
    [distinctRoles]
  );

  const activePersonFilter = selectedMemberId ?? memberHighlight;

  const setActivePersonFilter = (nextId: string) => {
    if (onSelectedMemberIdChange) {
      onSelectedMemberIdChange(nextId);
    } else {
      setMemberHighlight(nextId);
    }
  };

  const visibleMembers = useMemo(() => {
    let base = displayMembers;
    if (roleFilter === '__none__') base = base.filter((m) => !m.role.trim());
    else if (roleFilter !== 'all') base = base.filter((m) => m.role.trim() === roleFilter);
    if (readOnly && activePersonFilter !== 'all') {
      return base.filter((m) => m.id === activePersonFilter);
    }
    return base;
  }, [displayMembers, roleFilter, readOnly, activePersonFilter]);

  const focusedSingleMember = useMemo(() => {
    if (activePersonFilter === 'all') return null;
    return displayMembers.find((m) => m.id === activePersonFilter) ?? null;
  }, [activePersonFilter, displayMembers]);

  const moveVisibleMember = async (memberId: string, delta: -1 | 1) => {
    if (!onReorderMembers) return;
    const realVisibleIds = visibleMembers.filter((m) => memberMap.has(m.id)).map((m) => m.id);
    const pos = realVisibleIds.indexOf(memberId);
    const targetPos = pos + delta;
    if (pos < 0 || targetPos < 0 || targetPos >= realVisibleIds.length) return;
    const targetId = realVisibleIds[targetPos];
    const fullIds = orderedTeamMembers.map((m) => m.id);
    const fullA = fullIds.indexOf(memberId);
    const fullB = fullIds.indexOf(targetId);
    if (fullA < 0 || fullB < 0) return;
    [fullIds[fullA], fullIds[fullB]] = [fullIds[fullB], fullIds[fullA]];
    await onReorderMembers(fullIds);
  };

  const entriesByMemberDay = useMemo(() => {
    const map = new Map<string, ScheduleEntry[]>();
    for (const entry of entries) {
      const key = `${entry.memberId}::${entry.dayIndex}`;
      const list = map.get(key) ?? [];
      list.push(entry);
      map.set(key, list);
    }
    return map;
  }, [entries]);

  const dailyWorkCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of entries) {
      const key = `${entry.dayIndex}::${entry.shiftTypeId}`;
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [entries]);

  const memberStats = useMemo(() => {
    const counts = new Map<
      string,
      { workTotal: number; nightHours: number; byShift: Record<string, number> }
    >();
    for (const m of displayMembers) {
      counts.set(m.id, { workTotal: 0, nightHours: 0, byShift: {} });
    }
    for (const e of entries) {
      const st = counts.get(e.memberId) ?? { workTotal: 0, nightHours: 0, byShift: {} };
      const sh = shiftMap.get(e.shiftTypeId);
      if (!sh || !isAbsenceOrOffShift(sh)) {
        st.workTotal += 1;
      }
      if (sh) {
        st.nightHours += computeShiftNightHours(sh);
      }
      st.byShift[e.shiftTypeId] = (st.byShift[e.shiftTypeId] ?? 0) + 1;
      counts.set(e.memberId, st);
    }
    return counts;
  }, [displayMembers, entries, shiftMap]);

  const showNightColumn = useMemo(
    () =>
      activeShifts.some((s) => s.hasNightHours && !isAbsenceOrOffShift(s)) ||
      Array.from(memberStats.values()).some((st) => st.nightHours > 0),
    [activeShifts, memberStats]
  );

  const showTempFeedback = (msg: string) => {
    setFeedbackMsg(msg);
    setTimeout(() => {
      setFeedbackMsg((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const checkCompatibilityWarning = (
    memberId: string,
    dayIndex: number,
    shiftId: string
  ): string | null => {
    const member = memberMap.get(memberId);
    const shift = shiftMap.get(shiftId);
    if (!member || !shift) return null;
    if (isAbsenceOrOffShift(shift)) return null;
    const dayKey = DAYS_META[dayIndex]?.key;
    if (dayKey && member.unavailableDays.includes(dayKey)) {
      return `${member.name} tiene marcado ${DAYS_META[dayIndex].full} como no disponible.`;
    }
    const allowedWorkIds = member.allowedShiftIds.filter((id) => {
      const s = shiftMap.get(id);
      return s ? !isAbsenceOrOffShift(s) : false;
    });
    if (allowedWorkIds.length > 0 && !allowedWorkIds.includes(shiftId)) {
      return `${member.name} no tiene ${shift.name} en sus turnos permitidos.`;
    }
    return null;
  };

  const stampShiftInCell = async (member: TeamMember, dayIndex: number, shift: ShiftType) => {
    const warn = checkCompatibilityWarning(member.id, dayIndex, shift.id);
    if (warn) showTempFeedback(warn);
    await onSetMemberDayShift(dayIndex, shift.id, member);
  };

  const startPointerTracking = (initial: DragState, onTap: () => void) => {
    dragRef.current = initial;

    const handleMove = (moveEvt: PointerEvent) => {
      const cur = dragRef.current;
      if (!cur) return;
      const dx = moveEvt.clientX - cur.startX;
      const dy = moveEvt.clientY - cur.startY;
      const distance = Math.hypot(dx, dy);

      if (!cur.active && distance < 6) return;

      const elements = document.elementsFromPoint(moveEvt.clientX, moveEvt.clientY);
      let foundCell: string | null = null;
      const scopePrefix = `${teamId}::`;
      for (const el of elements) {
        const attr = el.getAttribute('data-drop-cell');
        if (attr && attr.startsWith(scopePrefix)) {
          foundCell = attr;
          break;
        }
      }

      const next: DragState = {
        ...cur,
        active: true,
        currentX: moveEvt.clientX,
        currentY: moveEvt.clientY,
        hoverCell: foundCell,
      };
      dragRef.current = next;
      setDragState(next);
    };

    const handleUp = async () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);

      const final = dragRef.current;
      dragRef.current = null;
      setDragState(null);

      if (!final) return;

      if (!final.active) {
        onTap();
        return;
      }

      if (final.hoverCell) {
        const [cellTeamId, dayStr, targetMemberId] = final.hoverCell.split('::');
        const targetDay = Number(dayStr);
        const targetMember = memberMap.get(targetMemberId);
        if (cellTeamId === teamId && Number.isInteger(targetDay) && targetMember) {
          if (final.mode === 'move') {
            if (targetDay !== final.entry.dayIndex || targetMember.id !== final.entry.memberId) {
              const warn = checkCompatibilityWarning(
                targetMember.id,
                targetDay,
                final.entry.shiftTypeId
              );
              if (warn) showTempFeedback(warn);
              await onMoveEntry(
                final.entry.id,
                targetDay,
                final.entry.shiftTypeId,
                targetMember
              );
              setSelectedEntryId(null);
            }
          } else {
            await stampShiftInCell(targetMember, targetDay, final.shift);
          }
        }
      }
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  const handleEntryPointerDown = (e: React.PointerEvent, entry: ScheduleEntry, shift?: ShiftType) => {
    if (readOnly) return;
    if (!e.isPrimary) return;
    if ((e.target as HTMLElement).closest('button[data-delete-btn="true"]')) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (e.pointerType !== 'mouse' && !(e.target as HTMLElement).closest('[data-drag-handle="true"]')) {
      return;
    }

    startPointerTracking(
      {
        mode: 'move',
        entry,
        shiftCode: shift?.code || '?',
        shiftColor: shift?.color || '#4F46E5',
        startX: e.clientX,
        startY: e.clientY,
        currentX: e.clientX,
        currentY: e.clientY,
        active: false,
        hoverCell: null,
      },
      () => {
        if (eraseMode) {
          void onDeleteEntry(entry.id);
          return;
        }
        if (selectedShift) {
          const member = memberMap.get(entry.memberId);
          if (member) {
            void stampShiftInCell(member, entry.dayIndex, selectedShift);
            return;
          }
        }
        setSelectedShiftId(null);
        setSelectedEntryId((prev) => (prev === entry.id ? null : entry.id));
      }
    );
  };

  const handleShiftPalettePointerDown = (e: React.PointerEvent, shift: ShiftType) => {
    if (!e.isPrimary) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (e.pointerType !== 'mouse' && !(e.target as HTMLElement).closest('[data-drag-handle="true"]')) {
      return;
    }

    startPointerTracking(
      {
        mode: 'stamp',
        shift,
        startX: e.clientX,
        startY: e.clientY,
        currentX: e.clientX,
        currentY: e.clientY,
        active: false,
        hoverCell: null,
      },
      () => {
        setSelectedEntryId(null);
        setEraseMode(false);
        setSelectedShiftId((prev) => (prev === shift.id ? null : shift.id));
      }
    );
  };

  const handleCellClick = async (member: TeamMember, dayIndex: number) => {
    if (readOnly) return;
    const cellEntries = entriesByMemberDay.get(`${member.id}::${dayIndex}`) ?? [];

    if (eraseMode) {
      for (const e of cellEntries) {
        await onDeleteEntry(e.id);
      }
      return;
    }

    if (selectedEntryId) {
      const entry = entries.find((e) => e.id === selectedEntryId);
      if (!entry) {
        setSelectedEntryId(null);
        return;
      }
      if (entry.dayIndex === dayIndex && entry.memberId === member.id) {
        setSelectedEntryId(null);
        return;
      }
      const warn = checkCompatibilityWarning(member.id, dayIndex, entry.shiftTypeId);
      if (warn) showTempFeedback(warn);
      await onMoveEntry(entry.id, dayIndex, entry.shiftTypeId, member);
      setSelectedEntryId(null);
      return;
    }

    if (selectedShift) {
      await stampShiftInCell(member, dayIndex, selectedShift);
      return;
    }

    setPickingCell({ dayIndex, member });
  };

  const handleQuickMemberSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onQuickAddMember || !quickMemberName.trim() || addingMember) return;
    setAddingMember(true);
    try {
      await onQuickAddMember(quickMemberName.trim(), quickMemberRole.trim());
      setQuickMemberName('');
      setQuickMemberRole('');
    } finally {
      setAddingMember(false);
    }
  };

  const handleQuickShiftSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onQuickAddShift || !newCodeName.trim() || addingShift) return;
    const cleanName = newCodeName.trim();
    const cleanCode = (newCodeShort.trim() || cleanName.slice(0, 3)).toUpperCase().slice(0, 8);
    setAddingShift(true);
    try {
      const created = await onQuickAddShift({
        name: cleanName,
        code: cleanCode,
        color: newCodeColor,
        isAbsence: newCodeIsAbsence,
        startTime: newCodeIsAbsence ? '00:00' : newCodeStart,
        endTime: newCodeIsAbsence ? '00:00' : newCodeEnd,
        hasNightHours: !newCodeIsAbsence && newCodeNight,
      });
      setNewCodeName('');
      setNewCodeShort('');
      setNewCodeNight(false);
      setShowNewCodeForm(false);
      setEraseMode(false);
      setSelectedEntryId(null);
      setSelectedShiftId(created.id);
    } finally {
      setAddingShift(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="h-5 w-48 bg-slate-100 rounded animate-pulse" />
        <div className="grid grid-cols-7 gap-3">
          {Array.from({ length: 21 }).map((_, idx) => (
            <div key={idx} className="h-16 bg-slate-100 rounded-lg animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (activeShifts.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
        <h3 className="text-base font-semibold text-slate-900">No hay turnos activos configurados</h3>
        <p className="text-sm text-slate-600 max-w-md mx-auto">
          Ve a la pestaña <strong>Turnos</strong> para activar o crear tus turnos y diminutivos (M, T, N, Vacaciones, Enfermo...).
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Filter & Quick Add Person Strip */}
      <div
        className={`${
          readOnly ? 'hidden sm:flex' : 'flex'
        } flex-wrap items-center justify-between gap-4 bg-white border border-slate-200 rounded-xl px-4 py-3`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500 mr-1">Filtrar diminutivo:</span>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setShiftFilter('all')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                shiftFilter === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Todos
            </button>
            {activeShifts.map((shift) => (
              <button
                key={shift.id}
                type="button"
                onClick={() => setShiftFilter(shift.id)}
                title={shift.name}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                  shiftFilter === shift.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span
                  className="inline-block w-2 h-2 rounded-xs shrink-0"
                  style={{ backgroundColor: shift.color }}
                />
                <span className="font-mono-tabular font-semibold">{shift.code}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {!readOnly && onQuickAddMember && (
            <form onSubmit={handleQuickMemberSubmit} className="flex flex-wrap items-center gap-1.5">
              <input
                type="text"
                maxLength={80}
                value={quickMemberName}
                onChange={(e) => setQuickMemberName(e.target.value)}
                placeholder="+ Añadir persona..."
                className="w-40 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <input
                type="text"
                maxLength={60}
                list={`roles-list-${teamId}`}
                value={quickMemberRole}
                onChange={(e) => setQuickMemberRole(e.target.value)}
                placeholder="Cargo (opc.)"
                className="w-32 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <datalist id={`roles-list-${teamId}`}>
                {roleDatalistOptions.map((r) => (
                  <option key={r} value={r} />
                ))}
              </datalist>
              <button
                type="submit"
                disabled={addingMember || !quickMemberName.trim()}
                title="Añadir persona"
                className="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-40 shrink-0 flex items-center gap-1"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Añadir</span>
              </button>
            </form>
          )}

          {distinctRoles.length > 0 && (
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <span>Cargo:</span>
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="all">Todos ({displayMembers.length})</option>
                {distinctRoles.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
                {displayMembers.some((m) => !m.role.trim()) && (
                  <option value="__none__">Sin cargo</option>
                )}
              </select>
            </label>
          )}

          <label className="flex items-center gap-2 text-xs text-slate-600">
            <span>{readOnly ? 'Persona:' : 'Resaltar:'}</span>
            <select
              value={activePersonFilter}
              onChange={(e) => setActivePersonFilter(e.target.value)}
              className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="all">Todas las personas</option>
              {displayMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                  {m.role ? ` (${m.role})` : ''}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* Active Mode Banners */}
      {selectedEntryId && (
        <div className="flex items-center justify-between gap-4 bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-2.5 text-xs text-indigo-900">
          <div className="flex items-center gap-2">
            <Move className="w-4 h-4 text-indigo-600 shrink-0" />
            <span>
              <strong>Modo mover activo:</strong> pulsa en cualquier día o persona para mover{' '}
              <strong>
                {shiftMap.get(entries.find((e) => e.id === selectedEntryId)?.shiftTypeId || '')?.code ||
                  'turno'}
              </strong>{' '}
              ahí.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSelectedEntryId(null)}
            className="px-2.5 py-1 bg-white border border-indigo-200 rounded-md font-medium text-indigo-700 hover:bg-indigo-100 whitespace-nowrap shrink-0"
          >
            Cancelar
          </button>
        </div>
      )}

      {selectedShift && (
        <div className="flex items-center justify-between gap-4 bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-2.5 text-xs text-indigo-900">
          <div className="flex items-center gap-2">
            <span
              className="inline-flex items-center justify-center px-2 py-0.5 rounded text-white font-mono-tabular font-bold text-xs shrink-0"
              style={{ backgroundColor: selectedShift.color }}
            >
              {selectedShift.code}
            </span>
            <span>
              <strong>Pegando «{selectedShift.name}»:</strong> pulsa cualquier casilla de persona y día para colocar este diminutivo.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSelectedShiftId(null)}
            className="px-2.5 py-1 bg-white border border-indigo-200 rounded-md font-medium text-indigo-700 hover:bg-indigo-100 whitespace-nowrap shrink-0"
          >
            Soltar
          </button>
        </div>
      )}

      {eraseMode && (
        <div className="flex items-center justify-between gap-4 bg-rose-50 border border-rose-200 rounded-xl px-4 py-2.5 text-xs text-rose-900">
          <div className="flex items-center gap-2">
            <Eraser className="w-4 h-4 text-rose-600 shrink-0" />
            <span>
              <strong>Modo borrar activo:</strong> pulsa cualquier casilla con turno para dejarla vacía.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setEraseMode(false)}
            className="px-2.5 py-1 bg-white border border-rose-200 rounded-md font-medium text-rose-700 hover:bg-rose-100 whitespace-nowrap shrink-0"
          >
            Terminar
          </button>
        </div>
      )}

      {feedbackMsg && (
        <div className="flex items-center gap-2 bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>{feedbackMsg}</span>
        </div>
      )}

      {/* Side Shift Diminutivo Palette (Admin) or Compact Legend (Read-Only) + Inverted Matrix */}
      {readOnly && (
        <>
          <div className="hidden sm:flex bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-slate-700">
            <span className="font-semibold text-slate-900 mr-1">Leyenda:</span>
            {activeShifts.map((shift) => (
              <span
                key={shift.id}
                title={
                  isAbsenceOrOffShift(shift)
                    ? shift.name
                    : `${shift.name} (${shift.startTime}–${shift.endTime})`
                }
                className="inline-flex items-center gap-1 whitespace-nowrap"
              >
                <span
                  className="inline-flex items-center justify-center min-w-[20px] px-1 py-0.5 rounded text-[9.5px] font-mono-tabular font-bold text-white"
                  style={{ backgroundColor: shift.color }}
                >
                  {shift.code}
                </span>
                <span className="text-slate-600">{shift.name}</span>
              </span>
            ))}
          </div>
          <details className="sm:hidden bg-white border border-slate-200 rounded-xl px-3 py-2 text-[11px] text-slate-700">
            <summary className="font-semibold text-slate-800 cursor-pointer select-none">
              Ver leyenda de claves ({activeShifts.length})
            </summary>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 pt-2 mt-1.5 border-t border-slate-100">
              {activeShifts.map((shift) => (
                <span key={shift.id} className="inline-flex items-center gap-1 whitespace-nowrap">
                  <span
                    className="inline-flex items-center justify-center min-w-[18px] px-1 py-0.5 rounded text-[9px] font-mono-tabular font-bold text-white"
                    style={{ backgroundColor: shift.color }}
                  >
                    {shift.code}
                  </span>
                  <span className="text-slate-600">{shift.name}</span>
                </span>
              ))}
            </div>
          </details>
        </>
      )}

      <div
        className={`grid grid-cols-1 gap-4 items-start ${
          readOnly ? '' : 'lg:grid-cols-[248px_minmax(0,1fr)]'
        }`}
      >
        {/* Left Shift Diminutivo Stamp Palette */}
        {!readOnly && (
        <aside className="bg-white border border-slate-200 rounded-xl p-4 space-y-3.5 lg:sticky lg:top-20">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Tag className="w-4 h-4 text-indigo-600 shrink-0" />
              <h3 className="text-xs font-semibold text-slate-900">
                Turnos y diminutivos
              </h3>
            </div>
            {(selectedShift || eraseMode) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedShiftId(null);
                  setEraseMode(false);
                }}
                className="text-[11px] font-medium text-indigo-600 hover:underline"
              >
                Soltar
              </button>
            )}
          </div>

          <p className="text-[11px] text-slate-500 leading-snug">
            Selecciona un diminutivo para pegarlo en el día de cada persona, o arrástralo a cualquier casilla.
          </p>

          {/* Work Shifts */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-500">Turnos de trabajo</div>
            <div className="flex flex-wrap lg:flex-nowrap lg:flex-col gap-1.5">
              {workShifts.map((shift) => {
                const isSelected = selectedShiftId === shift.id;
                const isDraggingThis =
                  dragState?.active &&
                  dragState.mode === 'stamp' &&
                  dragState.shift.id === shift.id;

                return (
                  <div
                    key={shift.id}
                    onPointerDown={(e) => handleShiftPalettePointerDown(e, shift)}
                    onClick={() => {
                      setSelectedEntryId(null);
                      setEraseMode(false);
                      setSelectedShiftId((prev) => (prev === shift.id ? null : shift.id));
                    }}
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-xs font-medium cursor-pointer lg:cursor-grab active:cursor-grabbing transition-all shrink-0 lg:shrink select-none ${
                      isDraggingThis
                        ? 'opacity-40 border-dashed border-indigo-400 bg-indigo-50'
                        : isSelected
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-950 ring-2 ring-indigo-500/25'
                        : 'border-slate-200 bg-slate-50/70 text-slate-800 hover:border-slate-300 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        data-drag-handle="true"
                        className="touch-draggable inline-flex items-center text-slate-400"
                      >
                        <GripVertical className="w-3.5 h-3.5 shrink-0" />
                      </span>
                      <span
                        className="inline-flex items-center justify-center min-w-[28px] px-1.5 py-0.5 rounded text-[11px] font-mono-tabular font-bold text-white shrink-0"
                        style={{ backgroundColor: shift.color }}
                      >
                        {shift.code}
                      </span>
                      <span className="truncate">{shift.name}</span>
                    </div>
                    <span className="font-mono-tabular text-[10px] text-slate-400 shrink-0">
                      {shift.startTime.slice(0, 2)}–{shift.endTime.slice(0, 2)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Absence / Off-day Diminutivos */}
          {absenceShifts.length > 0 && (
            <div className="space-y-1.5 pt-1 border-t border-slate-100">
              <div className="text-[11px] font-semibold text-slate-500">
                Libranzas, bajas y festivos
              </div>
              <div className="flex flex-wrap gap-1.5">
                {absenceShifts.map((shift) => {
                  const isSelected = selectedShiftId === shift.id;
                  const isDraggingThis =
                    dragState?.active &&
                    dragState.mode === 'stamp' &&
                    dragState.shift.id === shift.id;

                  return (
                    <div
                      key={shift.id}
                      onPointerDown={(e) => handleShiftPalettePointerDown(e, shift)}
                      onClick={() => {
                        setSelectedEntryId(null);
                        setEraseMode(false);
                        setSelectedShiftId((prev) => (prev === shift.id ? null : shift.id));
                      }}
                      title={`${shift.name} (${shift.code})`}
                      className={`inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg border text-xs font-medium cursor-pointer lg:cursor-grab active:cursor-grabbing transition-all select-none ${
                        isDraggingThis
                          ? 'opacity-40 border-dashed border-indigo-400 bg-indigo-50'
                          : isSelected
                          ? 'border-indigo-600 bg-indigo-50 text-indigo-950 ring-2 ring-indigo-500/25'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300'
                      }`}
                    >
                      <span
                        data-drag-handle="true"
                        className="touch-draggable text-slate-400 hidden sm:inline-flex"
                      >
                        <GripVertical className="w-3 h-3" />
                      </span>
                      <span
                        className="inline-flex items-center justify-center px-1.5 py-0.5 rounded text-[10px] font-mono-tabular font-bold text-white shrink-0"
                        style={{ backgroundColor: shift.color }}
                      >
                        {shift.code}
                      </span>
                      <span className="text-[11px] truncate max-w-[100px]">{shift.name}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Eraser & Quick Create Diminutivo */}
          <div className="pt-1 border-t border-slate-100 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedShiftId(null);
                setSelectedEntryId(null);
                setEraseMode((v) => !v);
              }}
              className={`flex-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                eraseMode
                  ? 'border-rose-600 bg-rose-50 text-rose-800'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-white'
              }`}
            >
              <Eraser className="w-3.5 h-3.5" />
              <span>Quitar</span>
            </button>

            {onQuickAddShift && (
              <button
                type="button"
                onClick={() => setShowNewCodeForm((v) => !v)}
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-dashed border-indigo-300 text-indigo-700 hover:bg-indigo-50 text-xs font-medium flex items-center justify-center gap-1 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nuevo código</span>
              </button>
            )}
          </div>

          {showNewCodeForm && onQuickAddShift && (
            <form
              onSubmit={handleQuickShiftSubmit}
              className="border border-indigo-200 rounded-lg bg-indigo-50/40 p-3 space-y-2.5 text-xs"
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">Crear diminutivo</span>
                <button
                  type="button"
                  onClick={() => setShowNewCodeForm(false)}
                  className="text-slate-400 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <input
                type="text"
                required
                maxLength={60}
                value={newCodeName}
                onChange={(e) => setNewCodeName(e.target.value)}
                placeholder="Nombre (ej. Curso, Baja, Refuerzo)"
                className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  required
                  maxLength={8}
                  value={newCodeShort}
                  onChange={(e) => setNewCodeShort(e.target.value.toUpperCase())}
                  placeholder="Diminutivo (ej. CUR)"
                  className="w-28 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono-tabular focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newCodeIsAbsence}
                    onChange={(e) => setNewCodeIsAbsence(e.target.checked)}
                    className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-600"
                  />
                  <span>Sin horario</span>
                </label>
              </div>

              {!newCodeIsAbsence && (
                <div className="space-y-1.5">
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="time"
                      value={newCodeStart}
                      onChange={(e) => setNewCodeStart(e.target.value)}
                      className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-mono-tabular"
                    />
                    <input
                      type="time"
                      value={newCodeEnd}
                      onChange={(e) => setNewCodeEnd(e.target.value)}
                      className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-mono-tabular"
                    />
                  </div>
                  <label className="flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newCodeNight}
                      onChange={(e) => setNewCodeNight(e.target.checked)}
                      className="w-3.5 h-3.5 rounded border-slate-300 text-indigo-600"
                    />
                    <span>Con horas nocturnas (22:00–06:00)</span>
                  </label>
                </div>
              )}

              <div className="flex items-center gap-1.5">
                {QUICK_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setNewCodeColor(hex)}
                    className={`w-5 h-5 rounded ${
                      newCodeColor === hex ? 'ring-2 ring-offset-1 ring-slate-900 scale-110' : ''
                    }`}
                    style={{ backgroundColor: hex }}
                    aria-label={`Color ${hex}`}
                  />
                ))}
              </div>

              <button
                type="submit"
                disabled={addingShift || !newCodeName.trim()}
                className="w-full py-1.5 rounded-md bg-indigo-600 text-white font-medium hover:bg-indigo-700 disabled:opacity-50"
              >
                {addingShift ? 'Guardando...' : 'Guardar y usar'}
              </button>
            </form>
          )}
        </aside>
        )}

        {/* Inverted Matrix: People Rows on Left, Days on Top, Shift Diminutivos in Cells */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden min-w-0">
          {displayMembers.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Añade personas a este equipo para empezar
              </h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Escribe un nombre arriba (en «+ Añadir persona al equipo...») o ve a la pestaña{' '}
                <strong>Equipo</strong>. Sus nombres aparecerán aquí a la izquierda para que pongas su turno en cada día.
              </p>
            </div>
          ) : (
            <>
              {/* Dedicated Mobile Single-Person Shift View (zero scroll, zero overlap) */}
              {readOnly && focusedSingleMember && (
                <div className="md:hidden divide-y divide-slate-100">
                  <div className="px-3.5 py-2.5 bg-slate-50 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-slate-900 truncate">
                        {focusedSingleMember.name}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {memberStats.get(focusedSingleMember.id)?.workTotal ?? 0} turnos esta semana
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActivePersonFilter('all')}
                      className="px-2.5 py-1 rounded-md border border-slate-200 bg-white text-[11px] font-medium text-slate-700 shrink-0"
                    >
                      Ver todos
                    </button>
                  </div>
                  {weekDates.map((day) => {
                    const cellEntries = entriesByMemberDay.get(
                      `${focusedSingleMember.id}::${day.dayIndex}`
                    ) ?? [];
                    const isWeekend = day.dayIndex === 5 || day.dayIndex === 6;
                    return (
                      <div
                        key={`mobile-day-${day.key}`}
                        className={`px-3.5 py-2.5 flex items-center justify-between gap-3 ${
                          isWeekend ? 'bg-slate-50/70' : 'bg-white'
                        }`}
                      >
                        <div className="flex items-baseline gap-1.5 min-w-[76px] shrink-0">
                          <span className="text-xs font-bold text-slate-900">{day.short}</span>
                          <span className="text-xs font-mono-tabular text-slate-500">
                            {day.dayNumber}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-1.5 flex-1">
                          {cellEntries.length === 0 ? (
                            <span className="text-xs text-slate-300 font-medium">Sin turno</span>
                          ) : (
                            cellEntries.map((entry) => {
                              const shift = shiftMap.get(entry.shiftTypeId);
                              if (!shift) return null;
                              const isAbs = isAbsenceOrOffShift(shift);
                              return (
                                <div
                                  key={entry.id}
                                  className="inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5"
                                  style={{
                                    borderColor: hexToRgba(shift.color, 0.35),
                                    backgroundColor: hexToRgba(shift.color, 0.12),
                                    color: shift.color,
                                  }}
                                >
                                  <span
                                    className="px-1.5 py-0.5 rounded text-[11px] font-mono-tabular font-extrabold text-white"
                                    style={{ backgroundColor: shift.color }}
                                  >
                                    {shift.code}
                                  </span>
                                  <div className="text-left leading-tight">
                                    <div className="text-xs font-semibold text-slate-900">
                                      {shift.name}
                                    </div>
                                    {!isAbs && (
                                      <div className="text-[10.5px] font-mono-tabular text-slate-600">
                                        {shift.startTime}–{shift.endTime}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className={readOnly && focusedSingleMember ? 'hidden md:block' : ''}>
            <PinchZoomContainer
              minWidth={readOnly ? 680 : 820}
              compactHint={readOnly}
              onScaleChange={(s) => setIsZoomed(s !== 1)}
            >
              <table className={`w-full border-collapse ${readOnly ? 'min-w-[680px]' : 'min-w-[820px]'}`}>
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50">
                    <th
                      className={`w-[96px] sm:w-44 lg:w-52 bg-slate-50 text-left px-2 sm:px-3 py-2.5 sm:py-3 text-[11px] sm:text-xs font-semibold text-slate-700 border-r border-slate-200 ${
                        isZoomed ? '' : 'sticky left-0 z-10'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate">Persona ({visibleMembers.length})</span>
                        {!readOnly && onReorderMembers && visibleMembers.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setReorderMode((v) => !v)}
                            title="Cambiar el orden visual del listado conservando los turnos"
                            className={`px-2 py-0.5 rounded border text-[10px] font-medium flex items-center gap-1 transition-colors ${
                              reorderMode
                                ? 'bg-indigo-600 border-indigo-600 text-white'
                                : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300 hover:text-indigo-700'
                            }`}
                          >
                            <ArrowUpDown className="w-3 h-3" />
                            <span>{reorderMode ? 'Listo' : 'Ordenar'}</span>
                          </button>
                        )}
                      </div>
                    </th>
                    {weekDates.map((d) => (
                      <th
                        key={d.key}
                        className="px-2.5 py-3 text-center text-xs font-semibold text-slate-700 border-r border-slate-200"
                      >
                        <div className="flex items-baseline justify-center gap-1.5">
                          <span>{d.short}</span>
                          <span className="font-mono-tabular text-slate-400 font-normal">
                            {d.dayNumber}
                          </span>
                        </div>
                      </th>
                    ))}
                    <th className="w-24 px-3 py-3 text-right text-xs font-semibold text-slate-600 tabular-nums">
                      Turnos
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {visibleMembers.map((member) => {
                    const stats = memberStats.get(member.id) ?? {
                      workTotal: 0,
                      nightHours: 0,
                      byShift: {},
                    };
                    const overMax = stats.workTotal > member.maxWeeklyShifts;
                    const isRowDimmed =
                      !readOnly && activePersonFilter !== 'all' && activePersonFilter !== member.id;
                    const realVisibleIds = visibleMembers
                      .filter((m) => memberMap.has(m.id))
                      .map((m) => m.id);
                    const reorderIdx = realVisibleIds.indexOf(member.id);
                    const roleStyle = member.role.trim() ? getRoleBadgeStyle(member.role) : null;

                    return (
                      <tr
                        key={member.id}
                        className={`transition-opacity hover:bg-slate-50/40 ${
                          isRowDimmed ? 'opacity-35' : ''
                        }`}
                      >
                        {/* Left Worker Column (Opaque & non-sticky while zoomed to avoid overlapping shifts) */}
                        <td
                          className={`px-2 sm:px-3 py-2 sm:py-2.5 bg-slate-50 border-r border-slate-200 align-middle ${
                            isZoomed ? '' : 'sticky left-0 z-10'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 min-w-0">
                            {reorderMode && reorderIdx >= 0 && (
                              <div className="flex flex-col gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={reorderIdx <= 0}
                                  onClick={() => void moveVisibleMember(member.id, -1)}
                                  title="Subir trabajador"
                                  className="p-0.5 rounded border border-slate-200 bg-white text-slate-600 hover:text-indigo-700 disabled:opacity-30"
                                >
                                  <ArrowUp className="w-2.5 h-2.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={reorderIdx >= realVisibleIds.length - 1}
                                  onClick={() => void moveVisibleMember(member.id, 1)}
                                  title="Bajar trabajador"
                                  className="p-0.5 rounded border border-slate-200 bg-white text-slate-600 hover:text-indigo-700 disabled:opacity-30"
                                >
                                  <ArrowDown className="w-2.5 h-2.5" />
                                </button>
                              </div>
                            )}
                            <div className="min-w-0 flex-1">
                              {onSelectMemberStats ? (
                                <button
                                  type="button"
                                  onClick={() => onSelectMemberStats(member)}
                                  title="Ver conteo completo y horas nocturnas de esta persona"
                                  className="text-[11px] sm:text-xs font-semibold text-slate-900 hover:text-indigo-700 hover:underline truncate block text-left w-full max-w-[82px] sm:max-w-[140px]"
                                >
                                  {member.name}
                                </button>
                              ) : (
                                <div className="text-[11px] sm:text-xs font-semibold text-slate-900 truncate max-w-[82px] sm:max-w-[140px]">
                                  {member.name}
                                </div>
                              )}
                              <div className={`${readOnly ? 'hidden sm:flex' : 'flex'} flex-wrap items-center gap-1 mt-0.5`}>
                                {roleStyle && (
                                  <span
                                    className={`inline-flex items-center px-1.5 py-0.25 rounded border text-[9px] font-medium leading-tight ${roleStyle.bgClass} ${roleStyle.textClass} ${roleStyle.borderClass}`}
                                  >
                                    {member.role.trim()}
                                  </span>
                                )}
                                {!readOnly && member.unavailableDays.length > 0 && (
                                  <span className="text-[10px] text-slate-500 truncate">
                                    No:{' '}
                                    {member.unavailableDays
                                      .map((k) => DAYS_META.find((d) => d.key === k)?.short || k)
                                      .join(',')}
                                  </span>
                                )}
                              </div>
                            </div>
                            {onSelectMemberStats && (
                              <button
                                type="button"
                                onClick={() => onSelectMemberStats(member)}
                                title="Ver conteo"
                                className={`${readOnly ? 'hidden sm:inline-flex' : 'inline-flex'} p-1 rounded text-slate-400 hover:bg-indigo-50 hover:text-indigo-700 shrink-0`}
                              >
                                <BarChart3 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>

                        {/* 7 Day Cells for this Worker */}
                        {weekDates.map((day) => {
                          const cellKey = `${member.id}::${day.dayIndex}`;
                          const dropCellId = `${teamId}::${day.dayIndex}::${member.id}`;
                          const cellEntries = entriesByMemberDay.get(cellKey) ?? [];
                          const isHoveredDrop =
                            !readOnly && dragState?.active && dragState.hoverCell === dropCellId;
                          const isTargetReady =
                            !readOnly && Boolean(selectedShift || selectedEntryId || eraseMode);

                          return (
                            <td
                              key={dropCellId}
                              data-drop-cell={readOnly ? undefined : dropCellId}
                              onClick={readOnly ? undefined : () => void handleCellClick(member, day.dayIndex)}
                              className={`p-1.5 border-r border-slate-200 align-middle transition-colors ${
                                readOnly
                                  ? ''
                                  : isHoveredDrop
                                  ? 'bg-indigo-50 ring-2 ring-inset ring-indigo-500'
                                  : isTargetReady
                                  ? 'hover:bg-indigo-50/50 cursor-pointer'
                                  : 'hover:bg-slate-50 cursor-pointer'
                              }`}
                            >
                              {cellEntries.length === 0 ? (
                                <div
                                  className={`h-11 rounded-lg border border-dashed flex items-center justify-center text-[11px] transition-colors ${
                                    !readOnly && selectedShift
                                      ? 'border-indigo-300 text-indigo-600 bg-indigo-50/30'
                                      : readOnly
                                      ? 'border-slate-200/70 text-slate-300'
                                      : 'border-slate-200 text-slate-300 hover:border-indigo-300 hover:text-indigo-500'
                                  }`}
                                >
                                  {!readOnly && selectedShift ? `+ ${selectedShift.code}` : '—'}
                                </div>
                              ) : (
                                <div className="space-y-1">
                                  {cellEntries.map((entry) => {
                                    const shift = shiftMap.get(entry.shiftTypeId);
                                    const color = shift?.color || '#4F46E5';
                                    const code = shift?.code || '?';
                                    const label = shift?.name || entry.shiftTypeId;
                                    const isDraggingThis =
                                      !readOnly &&
                                      dragState?.active &&
                                      dragState.mode === 'move' &&
                                      dragState.entry.id === entry.id;
                                    const isSelected = !readOnly && selectedEntryId === entry.id;
                                    const filterDimmed =
                                      shiftFilter !== 'all' && entry.shiftTypeId !== shiftFilter;
                                    const compatWarn = readOnly
                                      ? null
                                      : checkCompatibilityWarning(
                                          member.id,
                                          day.dayIndex,
                                          entry.shiftTypeId
                                        );

                                    return (
                                      <div
                                        key={entry.id}
                                        onPointerDown={
                                          readOnly
                                            ? undefined
                                            : (e) => handleEntryPointerDown(e, entry, shift)
                                        }
                                        title={
                                          compatWarn
                                            ? `${label} — ${compatWarn}`
                                            : `${label}${shift && !isAbsenceOrOffShift(shift) ? ` (${shift.startTime}–${shift.endTime})` : ''}`
                                        }
                                        style={{
                                          backgroundColor: hexToRgba(color, 0.12),
                                          borderColor: isSelected
                                            ? '#4F46E5'
                                            : compatWarn
                                            ? '#F59E0B'
                                            : hexToRgba(color, 0.4),
                                        }}
                                        className={`group relative rounded-lg border px-2 py-1.5 flex items-center justify-between gap-1 select-none transition-all ${
                                          isDraggingThis
                                            ? 'opacity-30 border-dashed'
                                            : isSelected
                                            ? 'ring-2 ring-indigo-500/35'
                                            : ''
                                        } ${filterDimmed ? 'opacity-25' : ''}`}
                                      >
                                        <div className="flex items-center gap-1 min-w-0">
                                          {!readOnly && (
                                            <span
                                              data-drag-handle="true"
                                              className="touch-draggable text-slate-400 hover:text-slate-600 cursor-grab shrink-0"
                                            >
                                              <GripVertical className="w-3 h-3" />
                                            </span>
                                          )}
                                          <div className="min-w-0">
                                            <div className="flex items-center gap-1">
                                              <span
                                                className="inline-block w-1.5 h-3.5 rounded-xs shrink-0"
                                                style={{ backgroundColor: color }}
                                              />
                                              <span className="font-mono-tabular text-xs font-bold text-slate-900 leading-none">
                                                {code}
                                              </span>
                                            </div>
                                            <div className="text-[9px] text-slate-600 truncate max-w-[82px] mt-0.5 leading-none">
                                              {label}
                                            </div>
                                          </div>
                                        </div>

                                        {!readOnly && (
                                          <button
                                            type="button"
                                            data-delete-btn="true"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              void onDeleteEntry(entry.id);
                                            }}
                                            aria-label={`Quitar ${code} de ${member.name}`}
                                            className="opacity-65 group-hover:opacity-100 p-0.5 rounded hover:bg-white/80 text-slate-500 hover:text-rose-700 transition-colors shrink-0"
                                          >
                                            <Trash2 className="w-3 h-3" />
                                          </button>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </td>
                          );
                        })}

                        {/* Right Weekly Work Count & Night Hours */}
                        <td
                          className={`px-3 py-2.5 text-right font-mono-tabular text-xs font-semibold align-middle ${
                            overMax ? 'text-rose-700' : 'text-slate-800'
                          }`}
                        >
                          <div>{stats.workTotal}/{member.maxWeeklyShifts}</div>
                          {stats.nightHours > 0 && (
                            <div className="text-[10px] font-medium text-indigo-700 mt-0.5">
                              {formatHoursLabel(stats.nightHours)} noct.
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                {/* Daily Work Coverage Footer */}
                {workShifts.length > 0 && (
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 bg-slate-50/80 text-[11px]">
                      <td className="px-4 py-2.5 font-semibold text-slate-600 border-r border-slate-200">
                        Cobertura diaria
                      </td>
                      {weekDates.map((d) => (
                        <td
                          key={d.key}
                          className="px-2 py-2 border-r border-slate-200 align-top"
                        >
                          <div className="flex flex-wrap justify-center gap-1">
                            {workShifts.map((s) => {
                              const count = dailyWorkCounts.get(`${d.dayIndex}::${s.id}`) ?? 0;
                              const under = count < s.minStaff;
                              const over = count > s.maxStaff;
                              return (
                                <span
                                  key={s.id}
                                  title={`${s.name}: ${count} (mín ${s.minStaff}, máx ${s.maxStaff})`}
                                  className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded font-mono-tabular border ${
                                    under
                                      ? 'border-amber-200 bg-amber-50 text-amber-800 font-semibold'
                                      : over
                                      ? 'border-rose-200 bg-rose-50 text-rose-800 font-semibold'
                                      : 'border-slate-200 bg-white text-slate-700'
                                  }`}
                                >
                                  <span>{s.code}:</span>
                                  <span>{count}</span>
                                </span>
                              );
                            })}
                          </div>
                        </td>
                      ))}
                      <td className="px-3 py-2 text-right font-mono-tabular text-slate-500">
                        {entries.filter((e) => {
                          const sh = shiftMap.get(e.shiftTypeId);
                          return !sh || !isAbsenceOrOffShift(sh);
                        }).length}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </PinchZoomContainer>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Team Weekly Summary Table (hidden on narrow mobile in read-only worker mode) */}
      <div
        className={`${
          readOnly ? 'hidden sm:block' : 'block'
        } bg-white border border-slate-200 rounded-xl p-5 space-y-3`}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            Resumen semanal por persona
          </h3>
          <span className="text-xs text-slate-500">
            Solo los turnos con horario cuentan para el máximo semanal; las libranzas y ausencias aparecen aparte
          </span>
        </div>

        {displayMembers.length === 0 ? (
          <p className="text-xs text-slate-500">
            Añade personas al equipo para ver el reparto semanal de turnos y ausencias.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2 pr-4 font-medium">Persona</th>
                  {activeShifts.map((s) => (
                    <th
                      key={s.id}
                      title={s.name}
                      className="py-2 px-2.5 font-medium text-right tabular-nums"
                    >
                      {s.code}
                    </th>
                  ))}
                  {showNightColumn && (
                    <th className="py-2 px-2.5 font-medium text-right tabular-nums text-indigo-700">
                      <span className="inline-flex items-center justify-end gap-1">
                        <Moon className="w-3 h-3" />
                        <span>Noct.</span>
                      </span>
                    </th>
                  )}
                  <th className="py-2 pl-3 font-medium text-right tabular-nums">Trab. / Máx</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {visibleMembers.map((member) => {
                  const stats = memberStats.get(member.id) ?? {
                    workTotal: 0,
                    nightHours: 0,
                    byShift: {},
                  };
                  const overLimit = stats.workTotal > member.maxWeeklyShifts;
                  const roleStyle = member.role.trim() ? getRoleBadgeStyle(member.role) : null;

                  return (
                    <tr
                      key={member.id}
                      onClick={() => onSelectMemberStats?.(member)}
                      className={`hover:bg-slate-50/80 ${onSelectMemberStats ? 'cursor-pointer' : ''}`}
                    >
                      <td className="py-2.5 pr-4 font-medium text-slate-900">
                        <span className={onSelectMemberStats ? 'hover:text-indigo-700 hover:underline' : ''}>
                          {member.name}
                        </span>
                        {roleStyle ? (
                          <span
                            className={`ml-2 inline-flex items-center px-1.5 py-0.25 rounded border text-[10px] font-medium ${roleStyle.bgClass} ${roleStyle.textClass} ${roleStyle.borderClass}`}
                          >
                            {member.role.trim()}
                          </span>
                        ) : null}
                      </td>
                      {activeShifts.map((s) => (
                        <td
                          key={s.id}
                          className="py-2.5 px-2.5 text-right font-mono-tabular text-slate-700"
                        >
                          {stats.byShift[s.id] ?? 0}
                        </td>
                      ))}
                      {showNightColumn && (
                        <td className="py-2.5 px-2.5 text-right font-mono-tabular font-semibold text-indigo-700">
                          {stats.nightHours > 0 ? formatHoursLabel(stats.nightHours) : '—'}
                        </td>
                      )}
                      <td
                        className={`py-2.5 pl-3 text-right font-mono-tabular font-semibold ${
                          overLimit ? 'text-rose-700' : 'text-slate-900'
                        }`}
                      >
                        {stats.workTotal} / {member.maxWeeklyShifts}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Cell Shift/Absence Picker Modal */}
      {pickingCell && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          onClick={() => setPickingCell(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {pickingCell.member.name} · {DAYS_META[pickingCell.dayIndex]?.full}
                </h3>
                <p className="text-xs text-slate-500">
                  Elige el turno o diminutivo para este día
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickingCell(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              {workShifts.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500">Turnos de trabajo</div>
                  <div className="grid grid-cols-1 gap-1.5">
                    {workShifts.map((shift) => {
                      const currentHere = entries.some(
                        (e) =>
                          e.memberId === pickingCell.member.id &&
                          e.dayIndex === pickingCell.dayIndex &&
                          e.shiftTypeId === shift.id
                      );
                      const warn = checkCompatibilityWarning(
                        pickingCell.member.id,
                        pickingCell.dayIndex,
                        shift.id
                      );
                      return (
                        <button
                          key={shift.id}
                          type="button"
                          onClick={async () => {
                            await stampShiftInCell(
                              pickingCell.member,
                              pickingCell.dayIndex,
                              shift
                            );
                            setPickingCell(null);
                          }}
                          className={`w-full text-left px-3 py-2.5 rounded-lg border flex items-center justify-between gap-3 transition-colors ${
                            currentHere
                              ? 'border-indigo-600 bg-indigo-50/70'
                              : 'border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="inline-flex items-center justify-center min-w-[32px] px-2 py-0.5 rounded text-xs font-mono-tabular font-bold text-white shrink-0"
                              style={{ backgroundColor: shift.color }}
                            >
                              {shift.code}
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-slate-900 truncate">
                                {shift.name}{' '}
                                <span className="font-mono-tabular font-normal text-slate-500">
                                  {shift.startTime}–{shift.endTime}
                                </span>
                              </div>
                              {warn && (
                                <div className="text-[11px] text-amber-700 truncate">{warn}</div>
                              )}
                            </div>
                          </div>
                          {currentHere && <Check className="w-4 h-4 text-indigo-600 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {absenceShifts.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500">
                    Libranzas, vacaciones y ausencias
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {absenceShifts.map((shift) => {
                      const currentHere = entries.some(
                        (e) =>
                          e.memberId === pickingCell.member.id &&
                          e.dayIndex === pickingCell.dayIndex &&
                          e.shiftTypeId === shift.id
                      );
                      return (
                        <button
                          key={shift.id}
                          type="button"
                          onClick={async () => {
                            await stampShiftInCell(
                              pickingCell.member,
                              pickingCell.dayIndex,
                              shift
                            );
                            setPickingCell(null);
                          }}
                          className={`text-left px-3 py-2 rounded-lg border flex items-center gap-2 transition-colors ${
                            currentHere
                              ? 'border-indigo-600 bg-indigo-50/70'
                              : 'border-slate-200 hover:border-indigo-300 hover:bg-slate-50'
                          }`}
                        >
                          <span
                            className="inline-flex items-center justify-center px-1.5 py-0.5 rounded text-[11px] font-mono-tabular font-bold text-white shrink-0"
                            style={{ backgroundColor: shift.color }}
                          >
                            {shift.code}
                          </span>
                          <span className="text-xs font-medium text-slate-800 truncate">
                            {shift.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {entries.some(
                (e) =>
                  e.memberId === pickingCell.member.id && e.dayIndex === pickingCell.dayIndex
              ) && (
                <button
                  type="button"
                  onClick={async () => {
                    const existing = entries.filter(
                      (e) =>
                        e.memberId === pickingCell.member.id &&
                        e.dayIndex === pickingCell.dayIndex
                    );
                    for (const item of existing) {
                      await onDeleteEntry(item.id);
                    }
                    setPickingCell(null);
                  }}
                  className="w-full py-2 text-xs font-medium rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                >
                  Dejar casilla vacía (quitar asignación)
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Floating Drag Ghost */}
      {dragState?.active && (
        <div
          className="fixed z-50 pointer-events-none px-3 py-1.5 rounded-lg text-white text-xs font-mono-tabular font-bold shadow-lg flex items-center gap-1.5"
          style={{
            left: dragState.currentX + 12,
            top: dragState.currentY - 18,
            backgroundColor:
              dragState.mode === 'move' ? dragState.shiftColor : dragState.shift.color,
          }}
        >
          <GripVertical className="w-3.5 h-3.5 opacity-75" />
          <span>
            {dragState.mode === 'move'
              ? dragState.shiftCode
              : `${dragState.shift.code} · ${dragState.shift.name}`}
          </span>
        </div>
      )}
    </div>
  );
};
