import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Eraser,
  Moon,
  Pencil,
  Printer,
  Tag,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { ScheduleEntry, ShiftType, TeamMember, WeeklySchedule } from '../types';
import {
  applyShiftOverrides,
  COMMON_ROLE_SUGGESTIONS,
  computeShiftNightHours,
  formatHoursLabel,
  formatIsoDate,
  getRoleBadgeStyle,
  getYearDays,
  isAbsenceOrOffShift,
  MonthWeekRow,
  parseIsoDate,
  sortTeamMembers,
  YearDayMeta,
} from '../lib/weekUtils';

interface MonthlyCalendarViewProps {
  teamId: string;
  teamName: string;
  year?: number;
  activeMonthIndex0?: number;
  monthLabel: string;
  monthRows: MonthWeekRow[];
  baseShiftTypes: ShiftType[];
  schedules: WeeklySchedule[];
  teamMembers: TeamMember[];
  entriesByWeekId: Record<string, ScheduleEntry[]>;
  loading: boolean;
  onActiveMonthChange?: (year: number, monthIndex0: number) => void;
  onRenameTeam?: (newName: string) => Promise<void>;
  onOpenWeek: (weekStart: string) => void;
  onSetMemberDayInWeek: (
    weekStart: string,
    weekLabel: string,
    dayIndex: number,
    shiftTypeId: string,
    member: TeamMember
  ) => Promise<void>;
  onDeleteEntryFromWeek: (weekId: string, entryId: string) => Promise<void>;
  onQuickAddMember?: (name: string, role?: string) => Promise<TeamMember>;
  onReorderMembers?: (orderedIds: string[]) => Promise<void>;
  onPrintMonthPdf?: () => void;
  onClearMonth?: () => void;
  onSelectMemberStats?: (member: TeamMember) => void;
  selectedMemberId?: string;
  onSelectedMemberIdChange?: (memberId: string) => void;
  readOnly?: boolean;
}

interface YearDayColumn extends YearDayMeta {
  effectiveShifts: ShiftType[];
  shiftMap: Map<string, ShiftType>;
}

type TimelineColumn =
  | { kind: 'day'; key: string; offsetX: number; width: number; day: YearDayColumn; dayIndexInAll: number }
  | { kind: 'yearSummary'; key: string; offsetX: number; width: number; year: number; showNight: boolean; isNightCol: boolean };

interface TimelineMonthSpan {
  key: string;
  year: number;
  monthIndex0: number;
  label: string;
  shortLabel: string;
  dayCount: number;
  startOffsetX: number;
}

const PERSONA_COL_WIDTH = 140;
const DAY_COL_WIDTH = 22;
const WORK_TOTAL_WIDTH = 44;
const NIGHT_TOTAL_WIDTH = 46;

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(79, 70, 229, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return `rgba(79, 70, 229, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const MonthlyCalendarView: React.FC<MonthlyCalendarViewProps> = ({
  teamId,
  teamName,
  year,
  activeMonthIndex0,
  monthLabel,
  monthRows,
  baseShiftTypes,
  schedules,
  teamMembers,
  entriesByWeekId,
  loading,
  onActiveMonthChange,
  onRenameTeam,
  onOpenWeek,
  onSetMemberDayInWeek,
  onDeleteEntryFromWeek,
  onQuickAddMember,
  onReorderMembers,
  onPrintMonthPdf,
  onClearMonth,
  onSelectMemberStats,
  selectedMemberId,
  onSelectedMemberIdChange,
  readOnly = false,
}) => {
  const todayIso = useMemo(() => formatIsoDate(new Date()), []);
  const nowObj = useMemo(() => new Date(), []);

  // Resolve target year/month even when caller omits optional props
  const fallbackDate = useMemo(() => {
    const midRow = monthRows[Math.floor(monthRows.length / 2)] ?? monthRows[0];
    const inMonthDate = midRow?.dates.find((d) => d.inMonth) ?? midRow?.dates[0];
    return inMonthDate ? parseIsoDate(inMonthDate.iso) : new Date();
  }, [monthRows]);

  const displayYear = year ?? fallbackDate.getFullYear();
  const displayMonth = activeMonthIndex0 ?? fallbackDate.getMonth();

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastScrolledTargetRef = useRef<string | null>(null);
  const userInitiatedScrollRef = useRef(false);
  const rafRef = useRef<number | null>(null);

  const [selectedShiftId, setSelectedShiftId] = useState<string | null>(null);
  const [eraseMode, setEraseMode] = useState(false);
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [internalPersonId, setInternalPersonId] = useState<string>('all');
  const [isMobileNarrow, setIsMobileNarrow] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );
  const [reorderMode, setReorderMode] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobileNarrow(e.matches);
    setIsMobileNarrow(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const personaColWidth = isMobileNarrow ? 94 : PERSONA_COL_WIDTH;
  const [totalsScope, setTotalsScope] = useState<'mes' | 'anio'>('mes');
  const [editingTeamTitle, setEditingTeamTitle] = useState(false);
  const [teamTitleDraft, setTeamTitleDraft] = useState(teamName);
  const [savingTeamTitle, setSavingTeamTitle] = useState(false);
  const [quickName, setQuickName] = useState('');
  const [quickRole, setQuickRole] = useState('');
  const [addingMember, setAddingMember] = useState(false);
  const [visibleSpanLabel, setVisibleSpanLabel] = useState<string>('');
  const [pickingCell, setPickingCell] = useState<{
    member: TeamMember;
    day: YearDayColumn;
  } | null>(null);

  const baseActiveShifts = useMemo(
    () => [...baseShiftTypes].filter((s) => s.active).sort((a, b) => a.sortOrder - b.sortOrder),
    [baseShiftTypes]
  );
  const workShifts = useMemo(
    () => baseActiveShifts.filter((s) => !isAbsenceOrOffShift(s)),
    [baseActiveShifts]
  );
  const absenceShifts = useMemo(
    () => baseActiveShifts.filter((s) => isAbsenceOrOffShift(s)),
    [baseActiveShifts]
  );
  const baseShiftMap = useMemo(
    () => new Map(baseShiftTypes.map((s) => [s.id, s])),
    [baseShiftTypes]
  );
  const selectedShift = selectedShiftId ? baseShiftMap.get(selectedShiftId) ?? null : null;

  const scheduleByWeekId = useMemo(
    () => new Map(schedules.map((s) => [s.id, s])),
    [schedules]
  );

  const nextYear = displayYear + 1;
  const yearData = useMemo(() => getYearDays(displayYear), [displayYear]);
  const nextYearData = useMemo(() => getYearDays(nextYear), [nextYear]);

  const combinedRawDays = useMemo(
    () => [...yearData.days, ...nextYearData.days],
    [yearData.days, nextYearData.days]
  );

  // Cache per-week effective shifts so 730 days share ~106 maps cleanly
  const weekShiftCache = useMemo(() => {
    const cache = new Map<string, { effectiveShifts: ShiftType[]; shiftMap: Map<string, ShiftType> }>();
    for (const d of combinedRawDays) {
      if (cache.has(d.weekId)) continue;
      const sched = scheduleByWeekId.get(d.weekId);
      const effectiveShifts = applyShiftOverrides(baseShiftTypes, sched?.shiftOverrides);
      cache.set(d.weekId, {
        effectiveShifts,
        shiftMap: new Map(effectiveShifts.map((s) => [s.id, s])),
      });
    }
    return cache;
  }, [combinedRawDays, scheduleByWeekId, baseShiftTypes]);

  const yearDays: YearDayColumn[] = useMemo(
    () =>
      combinedRawDays.map((d) => {
        const entry = weekShiftCache.get(d.weekId)!;
        return {
          ...d,
          effectiveShifts: entry.effectiveShifts,
          shiftMap: entry.shiftMap,
        };
      }),
    [combinedRawDays, weekShiftCache]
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

  const displayMembers = useMemo(() => {
    const activeIds = new Set(activeMembers.map((m) => m.id));
    const extras: TeamMember[] = [];
    const seen = new Set<string>();
    for (const weekId of weekShiftCache.keys()) {
      const list = entriesByWeekId[weekId] ?? [];
      for (const e of list) {
        if (!activeIds.has(e.memberId) && !seen.has(e.memberId)) {
          seen.add(e.memberId);
          const found = memberMap.get(e.memberId);
          extras.push(
            found ?? {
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
            }
          );
        }
      }
    }
    return [...activeMembers, ...extras];
  }, [activeMembers, weekShiftCache, entriesByWeekId, memberMap]);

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

  const activePersonFilter = selectedMemberId ?? internalPersonId;
  const setActivePersonFilter = (nextId: string) => {
    if (onSelectedMemberIdChange) {
      onSelectedMemberIdChange(nextId);
    } else {
      setInternalPersonId(nextId);
    }
  };

  const visibleMembers = useMemo(() => {
    let base = displayMembers;
    if (roleFilter === '__none__') base = base.filter((m) => !m.role.trim());
    else if (roleFilter !== 'all') base = base.filter((m) => m.role.trim() === roleFilter);
    if (activePersonFilter !== 'all') {
      base = base.filter((m) => m.id === activePersonFilter);
    }
    return base;
  }, [displayMembers, roleFilter, activePersonFilter]);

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

  // Fast lookup: "memberId::iso" -> ScheduleEntry[]
  const entriesByMemberDate = useMemo(() => {
    const map = new Map<string, ScheduleEntry[]>();
    for (const day of yearDays) {
      const list = entriesByWeekId[day.weekId];
      if (!list || list.length === 0) continue;
      for (const e of list) {
        if (e.dayIndex !== day.dayIndex) continue;
        const key = `${e.memberId}::${day.iso}`;
        const arr = map.get(key);
        if (arr) {
          arr.push(e);
        } else {
          map.set(key, [e]);
        }
      }
    }
    return map;
  }, [yearDays, entriesByWeekId]);

  const statsByMember = useMemo(() => {
    const stats = new Map<string, { workCount: number; nightHours: number }>();
    const targetDays =
      totalsScope === 'mes'
        ? yearDays.filter((d) => d.year === displayYear && d.monthIndex0 === displayMonth)
        : yearDays.filter((d) => d.year === displayYear);
    for (const m of displayMembers) {
      let workCount = 0;
      let nightHours = 0;
      for (const day of targetDays) {
        const cellEntries = entriesByMemberDate.get(`${m.id}::${day.iso}`);
        if (!cellEntries) continue;
        for (const e of cellEntries) {
          const sh = day.shiftMap.get(e.shiftTypeId);
          if (!sh || !isAbsenceOrOffShift(sh)) {
            workCount += 1;
          }
          if (sh) {
            nightHours += computeShiftNightHours(sh);
          }
        }
      }
      stats.set(m.id, {
        workCount,
        nightHours: Math.round(nightHours * 100) / 100,
      });
    }
    return stats;
  }, [displayMembers, yearDays, displayYear, displayMonth, totalsScope, entriesByMemberDate]);

  // Inline end-of-year worked-days & night-hours totals for displayYear and displayYear + 1
  const annualTotalsByYear = useMemo(() => {
    const byYear: Record<number, Map<string, { workCount: number; nightHours: number }>> = {
      [displayYear]: new Map(),
      [nextYear]: new Map(),
    };
    const totalSumByYear: Record<number, number> = {
      [displayYear]: 0,
      [nextYear]: 0,
    };
    for (const m of displayMembers) {
      byYear[displayYear].set(m.id, { workCount: 0, nightHours: 0 });
      byYear[nextYear].set(m.id, { workCount: 0, nightHours: 0 });
    }
    for (const day of yearDays) {
      const yMap = byYear[day.year];
      if (!yMap) continue;
      for (const m of displayMembers) {
        const cellEntries = entriesByMemberDate.get(`${m.id}::${day.iso}`);
        if (!cellEntries) continue;
        const bucket = yMap.get(m.id)!;
        for (const e of cellEntries) {
          const sh = day.shiftMap.get(e.shiftTypeId);
          if (!sh || !isAbsenceOrOffShift(sh)) {
            bucket.workCount += 1;
            totalSumByYear[day.year] += 1;
          }
          if (sh) {
            bucket.nightHours += computeShiftNightHours(sh);
          }
        }
      }
    }
    for (const y of [displayYear, nextYear]) {
      for (const bucket of byYear[y].values()) {
        bucket.nightHours = Math.round(bucket.nightHours * 100) / 100;
      }
    }
    return { byYear, totalSumByYear };
  }, [displayMembers, yearDays, displayYear, nextYear, entriesByMemberDate]);

  const showNightColumn = useMemo(
    () =>
      baseActiveShifts.some((s) => s.hasNightHours && !isAbsenceOrOffShift(s)) ||
      Array.from(statsByMember.values()).some((st) => st.nightHours > 0) ||
      Array.from(annualTotalsByYear.byYear[displayYear]?.values() ?? []).some((st) => st.nightHours > 0) ||
      Array.from(annualTotalsByYear.byYear[nextYear]?.values() ?? []).some((st) => st.nightHours > 0),
    [baseActiveShifts, statsByMember, annualTotalsByYear, displayYear, nextYear]
  );

  const coverageByDay = useMemo(() => {
    const arr = new Array<number>(yearDays.length).fill(0);
    for (let i = 0; i < yearDays.length; i++) {
      const day = yearDays[i];
      let count = 0;
      for (const m of displayMembers) {
        const list = entriesByMemberDate.get(`${m.id}::${day.iso}`);
        if (!list) continue;
        for (const e of list) {
          const sh = day.shiftMap.get(e.shiftTypeId);
          if (!sh || !isAbsenceOrOffShift(sh)) count += 1;
        }
      }
      arr[i] = count;
    }
    return arr;
  }, [yearDays, displayMembers, entriesByMemberDate]);

  // Build ordered timeline columns: [Year1 Ene..Dic] [Total Year1] [Year2 Ene..Dic] [Total Year2]
  const timelineMeta = useMemo(() => {
    const columns: TimelineColumn[] = [];
    const monthSpans: TimelineMonthSpan[] = [];
    let cursorX = 0;
    let dayIdx = 0;

    const appendYear = (y: number, yd: ReturnType<typeof getYearDays>) => {
      for (const m of yd.months) {
        monthSpans.push({
          key: `${y}-${m.monthIndex0}`,
          year: y,
          monthIndex0: m.monthIndex0,
          label: m.label,
          shortLabel: m.shortLabel,
          dayCount: m.dayCount,
          startOffsetX: cursorX,
        });
        for (let k = 0; k < m.dayCount; k++) {
          const d = yearDays[dayIdx];
          columns.push({
            kind: 'day',
            key: `col-${d.iso}`,
            offsetX: cursorX,
            width: DAY_COL_WIDTH,
            day: d,
            dayIndexInAll: dayIdx,
          });
          cursorX += DAY_COL_WIDTH;
          dayIdx += 1;
        }
      }
      // Inline end-of-December summary column(s) for this year
      columns.push({
        kind: 'yearSummary',
        key: `sum-work-${y}`,
        offsetX: cursorX,
        width: WORK_TOTAL_WIDTH,
        year: y,
        showNight: showNightColumn,
        isNightCol: false,
      });
      cursorX += WORK_TOTAL_WIDTH;
      if (showNightColumn) {
        columns.push({
          kind: 'yearSummary',
          key: `sum-night-${y}`,
          offsetX: cursorX,
          width: NIGHT_TOTAL_WIDTH,
          year: y,
          showNight: showNightColumn,
          isNightCol: true,
        });
        cursorX += NIGHT_TOTAL_WIDTH;
      }
    };

    appendYear(displayYear, yearData);
    appendYear(nextYear, nextYearData);

    const monthStartByKey = new Map(monthSpans.map((ms) => [ms.key, ms.startOffsetX]));
    return {
      columns,
      monthSpans,
      monthStartByKey,
      daysWidth: cursorX,
    };
  }, [displayYear, nextYear, yearData, nextYearData, yearDays, showNightColumn]);

  const totalTableWidth =
    personaColWidth +
    timelineMeta.daysWidth +
    WORK_TOTAL_WIDTH +
    (showNightColumn ? NIGHT_TOTAL_WIDTH : 0);

  const updateVisibleSpanFromScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el || timelineMeta.columns.length === 0) return;
    const rightStickyW = WORK_TOTAL_WIDTH + (showNightColumn ? NIGHT_TOTAL_WIDTH : 0);
    const availableW = Math.max(DAY_COL_WIDTH, el.clientWidth - personaColWidth - rightStickyW);
    const startX = el.scrollLeft;
    const endX = el.scrollLeft + availableW - 1;

    const visibleDays = timelineMeta.columns.filter(
      (c): c is Extract<TimelineColumn, { kind: 'day' }> =>
        c.kind === 'day' && c.offsetX + c.width > startX && c.offsetX <= endX
    );
    if (visibleDays.length === 0) return;
    const first = visibleDays[0].day;
    const last = visibleDays[visibleDays.length - 1].day;
    const label =
      first.year === last.year && first.monthIndex0 === last.monthIndex0
        ? `${first.monthFull} ${first.year}`
        : first.year === last.year
        ? `${first.monthShort.charAt(0).toUpperCase() + first.monthShort.slice(1)} – ${
            last.monthShort.charAt(0).toUpperCase() + last.monthShort.slice(1)
          } ${first.year}`
        : `${first.monthShort.charAt(0).toUpperCase() + first.monthShort.slice(1)} ${first.year} – ${
            last.monthShort.charAt(0).toUpperCase() + last.monthShort.slice(1)
          } ${last.year}`;
    setVisibleSpanLabel((prev) => (prev === label ? prev : label));
  }, [timelineMeta.columns, showNightColumn]);

  const scrollToYearMonth = useCallback(
    (targetYear: number, monthIdx0: number, smooth = true) => {
      const el = scrollRef.current;
      const offsetX = timelineMeta.monthStartByKey.get(`${targetYear}-${monthIdx0}`);
      if (!el || offsetX === undefined) return;
      el.scrollTo({ left: offsetX, behavior: smooth ? 'smooth' : 'auto' });
      window.setTimeout(updateVisibleSpanFromScroll, smooth ? 350 : 30);
    },
    [timelineMeta.monthStartByKey, updateVisibleSpanFromScroll]
  );

  const scrollToToday = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const col = timelineMeta.columns.find((c) => c.kind === 'day' && c.day.iso === todayIso);
    if (!col) return;
    const targetLeft = Math.max(0, col.offsetX - DAY_COL_WIDTH * 3);
    el.scrollTo({ left: targetLeft, behavior: 'smooth' });
    window.setTimeout(updateVisibleSpanFromScroll, 350);
  }, [timelineMeta.columns, todayIso, updateVisibleSpanFromScroll]);

  const handleScrollByDays = (deltaDays: number) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollBy({ left: deltaDays * DAY_COL_WIDTH, behavior: 'smooth' });
  };

  // Scroll to active month on initial mount, year change, or external active month change
  useEffect(() => {
    if (loading || displayMembers.length === 0) return;
    const key = `${displayYear}-${displayMonth}`;
    if (lastScrolledTargetRef.current === key) {
      updateVisibleSpanFromScroll();
      return;
    }
    const isInitial = lastScrolledTargetRef.current === null;
    lastScrolledTargetRef.current = key;
    if (userInitiatedScrollRef.current) {
      userInitiatedScrollRef.current = false;
      updateVisibleSpanFromScroll();
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      scrollToYearMonth(displayYear, displayMonth, !isInitial);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [displayYear, displayMonth, loading, displayMembers.length, scrollToYearMonth, updateVisibleSpanFromScroll]);

  useEffect(() => {
    const onResize = () => updateVisibleSpanFromScroll();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [updateVisibleSpanFromScroll]);

  const handleContainerScroll = () => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      updateVisibleSpanFromScroll();
    });
  };

  const handleJumpMonthChip = (targetYear: number, monthIdx0: number) => {
    lastScrolledTargetRef.current = `${displayYear}-${displayMonth}`;
    scrollToYearMonth(targetYear, monthIdx0, true);
    if (targetYear === displayYear && onActiveMonthChange && monthIdx0 !== displayMonth) {
      lastScrolledTargetRef.current = `${targetYear}-${monthIdx0}`;
      onActiveMonthChange(targetYear, monthIdx0);
    }
  };

  const handleCellClick = async (member: TeamMember, day: YearDayColumn) => {
    if (readOnly) return;
    const cellEntries = entriesByMemberDate.get(`${member.id}::${day.iso}`) ?? [];
    if (eraseMode) {
      for (const e of cellEntries) {
        await onDeleteEntryFromWeek(day.weekId, e.id);
      }
      return;
    }
    if (selectedShift) {
      await onSetMemberDayInWeek(day.weekStart, day.weekLabel, day.dayIndex, selectedShift.id, member);
      return;
    }
    setPickingCell({ member, day });
  };

  const handleQuickAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onQuickAddMember || !quickName.trim() || addingMember) return;
    setAddingMember(true);
    try {
      await onQuickAddMember(quickName.trim(), quickRole.trim());
      setQuickName('');
      setQuickRole('');
    } finally {
      setAddingMember(false);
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

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <CalendarDays className="w-4 h-4 text-indigo-600 shrink-0" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              {editingTeamTitle ? (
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
              ) : (
                <>
                  <h2 className="text-base font-bold text-slate-900 font-display">
                    {teamName} · {displayYear}–{nextYear}
                  </h2>
                  {!readOnly && onRenameTeam && (
                    <button
                      type="button"
                      onClick={() => {
                        setTeamTitleDraft(teamName);
                        setEditingTeamTitle(true);
                      }}
                      className="p-1 rounded-md text-slate-400 hover:bg-slate-100 hover:text-indigo-700"
                      title="Editar nombre del equipo"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                </>
              )}
              {visibleSpanLabel && (
                <span className="text-[11px] font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-md px-2 py-0.5">
                  Viendo: {visibleSpanLabel}
                </span>
              )}
            </div>
            <p className={`${readOnly ? 'hidden sm:block' : 'block'} text-xs text-slate-500`}>
              {readOnly
                ? `Desliza hacia la derecha para recorrer ${displayYear}, ver el total anual al final de diciembre y seguir con ${nextYear}. Pulsa un nombre para ver su conteo.`
                : `Desliza hacia la derecha para recorrer ${displayYear}, ver el total anual al final de diciembre y seguir editando ${nextYear}. Pulsa cualquier casilla para asignar o un nombre para ver su conteo.`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!readOnly && onQuickAddMember && (
            <form onSubmit={handleQuickAddSubmit} className="flex flex-wrap items-center gap-1.5">
              <input
                type="text"
                maxLength={80}
                value={quickName}
                onChange={(e) => setQuickName(e.target.value)}
                placeholder="+ Añadir persona..."
                className="w-36 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <input
                type="text"
                maxLength={60}
                list={`month-roles-${teamId}`}
                value={quickRole}
                onChange={(e) => setQuickRole(e.target.value)}
                placeholder="Cargo (opc.)"
                className="w-28 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <datalist id={`month-roles-${teamId}`}>
                {roleDatalistOptions.map((r) => (
                  <option key={r} value={r} />
                ))}
              </datalist>
              <button
                type="submit"
                disabled={addingMember || !quickName.trim()}
                className="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700 disabled:opacity-40 flex items-center gap-1 shrink-0"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Añadir</span>
              </button>
            </form>
          )}
          {distinctRoles.length > 0 && (
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className={`${readOnly ? 'hidden sm:block' : 'block'} rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500`}
            >
              <option value="all">Todos los cargos</option>
              {distinctRoles.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
              {displayMembers.some((m) => !m.role.trim()) && (
                <option value="__none__">Sin cargo</option>
              )}
            </select>
          )}
          <select
            value={activePersonFilter}
            onChange={(e) => setActivePersonFilter(e.target.value)}
            aria-label="Filtrar persona"
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 max-w-[180px]"
          >
            <option value="all">Todas las personas</option>
            {displayMembers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          {onPrintMonthPdf && (
            <button
              type="button"
              onClick={onPrintMonthPdf}
              className="px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5 text-indigo-600" />
              <span className="hidden sm:inline">PDF {monthLabel}</span>
              <span className="sm:hidden">PDF</span>
            </button>
          )}
          {!readOnly && onClearMonth && (
            <button
              type="button"
              onClick={onClearMonth}
              className="px-3 py-1.5 text-xs font-medium border border-rose-200 bg-rose-50/70 text-rose-700 rounded-lg hover:bg-rose-100 flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Vaciar {monthLabel}</span>
            </button>
          )}
        </div>
      </div>

      {/* Full-Year Navigation Bar: Year Switcher + Ene..Dic Quick Jump + Scroll Buttons */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex items-center gap-1.5 overflow-x-auto max-w-full">
          {onActiveMonthChange && (
            <div className="flex items-center border border-slate-200 rounded-lg bg-slate-50 shrink-0 mr-1">
              <button
                type="button"
                onClick={() => onActiveMonthChange(displayYear - 1, displayMonth)}
                className="p-1 text-slate-600 hover:text-slate-900 hover:bg-white rounded-l-lg"
                title="Año anterior"
                aria-label="Año anterior"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 font-mono-tabular font-bold text-slate-900 text-[11px]">
                {displayYear}
              </span>
              <button
                type="button"
                onClick={() => onActiveMonthChange(displayYear + 1, displayMonth)}
                className="p-1 text-slate-600 hover:text-slate-900 hover:bg-white rounded-r-lg"
                title="Año siguiente"
                aria-label="Año siguiente"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {yearData.months.map((m) => {
            const isActive = m.monthIndex0 === displayMonth;
            const isCurrent =
              displayYear === nowObj.getFullYear() && m.monthIndex0 === nowObj.getMonth();
            return (
              <button
                key={`${displayYear}-${m.monthIndex0}`}
                type="button"
                onClick={() => handleJumpMonthChip(displayYear, m.monthIndex0)}
                className={`px-2 py-1 rounded-md border text-[11px] whitespace-nowrap shrink-0 transition-colors ${
                  isActive
                    ? 'border-indigo-600 bg-indigo-600 text-white font-semibold'
                    : isCurrent
                    ? 'border-indigo-300 bg-indigo-50 text-indigo-800 font-semibold hover:bg-indigo-100'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-white hover:border-slate-300 font-medium'
                }`}
              >
                {m.shortLabel}
              </button>
            );
          })}
          <span className="text-slate-300 px-0.5 shrink-0">|</span>
          <button
            type="button"
            onClick={() => handleJumpMonthChip(nextYear, 0)}
            title={`Ir a enero ${nextYear} (continuación tras el resumen de ${displayYear})`}
            className="px-2 py-1 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors"
          >
            Ene {nextYear} →
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {(displayYear === nowObj.getFullYear() || nextYear === nowObj.getFullYear()) && (
            <button
              type="button"
              onClick={scrollToToday}
              className="px-2.5 py-1 rounded-md border border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100 text-[11px] font-medium whitespace-nowrap"
            >
              Ir a hoy
            </button>
          )}
          <button
            type="button"
            onClick={() => handleScrollByDays(-30)}
            className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 text-slate-700 hover:bg-white flex items-center gap-0.5 text-[11px] font-medium"
            title="Desplazar un mes a la izquierda"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">1 mes</span>
          </button>
          <button
            type="button"
            onClick={() => handleScrollByDays(30)}
            className="px-2 py-1 rounded-md border border-slate-200 bg-slate-50 text-slate-700 hover:bg-white flex items-center gap-0.5 text-[11px] font-medium"
            title="Desplazar un mes a la derecha"
          >
            <span className="hidden sm:inline">1 mes</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Diminutivo Stamp Palette (Admin) or Compact Legend (Read-Only) */}
      {readOnly ? (
        <>
          <div className="hidden sm:flex bg-white border border-slate-200 rounded-xl px-4 py-3 flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 mr-1">
                <Tag className="w-3.5 h-3.5 text-indigo-600" />
                <span>Leyenda:</span>
              </span>
              {baseActiveShifts.map((shift) => (
                <span
                  key={shift.id}
                  title={
                    isAbsenceOrOffShift(shift)
                      ? shift.name
                      : `${shift.name} (${shift.startTime}–${shift.endTime})`
                  }
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-700"
                >
                  <span
                    className="inline-flex items-center justify-center min-w-[20px] px-1 py-0.5 rounded text-[9.5px] font-mono-tabular font-bold text-white"
                    style={{ backgroundColor: shift.color }}
                  >
                    {shift.code}
                  </span>
                  <span>{shift.name}</span>
                </span>
              ))}
            </div>
          </div>
          <details className="sm:hidden bg-white border border-slate-200 rounded-xl px-3 py-2 text-[11px] text-slate-700">
            <summary className="font-semibold text-slate-800 cursor-pointer select-none">
              Ver leyenda de claves ({baseActiveShifts.length})
            </summary>
            <div className="flex flex-wrap items-center gap-1.5 pt-2 mt-1.5 border-t border-slate-100">
              {baseActiveShifts.map((shift) => (
                <span
                  key={shift.id}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-200 bg-slate-50/70"
                >
                  <span
                    className="inline-flex items-center justify-center min-w-[18px] px-1 py-0.5 rounded text-[9px] font-mono-tabular font-bold text-white"
                    style={{ backgroundColor: shift.color }}
                  >
                    {shift.code}
                  </span>
                  <span>{shift.name}</span>
                </span>
              ))}
            </div>
          </details>
        </>
      ) : (
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5 mr-1">
            <Tag className="w-3.5 h-3.5 text-indigo-600" />
            <span>Diminutivos:</span>
          </span>
          {baseActiveShifts.map((shift) => {
            const active = selectedShiftId === shift.id;
            if (readOnly) {
              return (
                <span
                  key={shift.id}
                  title={
                    isAbsenceOrOffShift(shift)
                      ? shift.name
                      : `${shift.name} (${shift.startTime}–${shift.endTime})`
                  }
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-700"
                >
                  <span
                    className="inline-flex items-center justify-center min-w-[20px] px-1 py-0.5 rounded text-[9.5px] font-mono-tabular font-bold text-white"
                    style={{ backgroundColor: shift.color }}
                  >
                    {shift.code}
                  </span>
                  <span className="hidden sm:inline">{shift.name}</span>
                </span>
              );
            }
            return (
              <button
                key={shift.id}
                type="button"
                onClick={() => {
                  setEraseMode(false);
                  setSelectedShiftId((prev) => (prev === shift.id ? null : shift.id));
                }}
                title={
                  isAbsenceOrOffShift(shift)
                    ? shift.name
                    : `${shift.name} (${shift.startTime}–${shift.endTime})`
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition-all ${
                  active
                    ? 'border-indigo-600 bg-indigo-50 text-indigo-950 ring-2 ring-indigo-500/25'
                    : 'border-slate-200 bg-slate-50/70 text-slate-800 hover:bg-white'
                }`}
              >
                <span
                  className="inline-flex items-center justify-center min-w-[22px] px-1 py-0.5 rounded text-[10px] font-mono-tabular font-bold text-white"
                  style={{ backgroundColor: shift.color }}
                >
                  {shift.code}
                </span>
                <span className="hidden sm:inline">{shift.name}</span>
              </button>
            );
          })}
        </div>

        {!readOnly && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedShiftId(null);
                setEraseMode((v) => !v);
              }}
              className={`px-2.5 py-1 rounded-lg border text-xs font-medium flex items-center gap-1 transition-colors ${
                eraseMode
                  ? 'border-rose-600 bg-rose-50 text-rose-800'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-white'
              }`}
            >
              <Eraser className="w-3.5 h-3.5" />
              <span>Quitar</span>
            </button>
            {(selectedShift || eraseMode) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedShiftId(null);
                  setEraseMode(false);
                }}
                className="px-2.5 py-1 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 text-xs font-medium hover:bg-indigo-100"
              >
                Soltar
              </button>
            )}
          </div>
        )}
      </div>
      )}

      {/* Full-Year Scrollable Timeline: Sticky Persona Left, Sticky Right Totals, 365/366 Day Columns */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden min-w-0">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Cargando turnos del año {displayYear}...
          </div>
        ) : displayMembers.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">
              No hay personas todavía en {teamName}
            </h3>
            <p className="text-xs text-slate-500">
              Añade nombres arriba o en la pestaña Equipo para verlos aquí a la izquierda durante todo el año.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Single-Person Monthly Calendar Grid (native Lun-Dom tiles, zero horizontal scroll) */}
            {focusedSingleMember && (
              <div className="md:hidden p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 truncate">
                      {focusedSingleMember.name}
                    </div>
                    <div className="text-[11px] text-slate-500 capitalize">{monthLabel}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActivePersonFilter('all')}
                    className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-700 shrink-0"
                  >
                    Ver todos
                  </button>
                </div>

                <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-slate-500">
                  {['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((d) => (
                    <div key={d} className="py-1">
                      {d}
                    </div>
                  ))}
                </div>

                <div className="space-y-1">
                  {monthRows.map((row) => (
                    <div key={`mcal-${row.weekId}`} className="grid grid-cols-7 gap-1">
                      {row.dates.map((d) => {
                        const cellEntries =
                          entriesByMemberDate.get(`${focusedSingleMember.id}::${d.iso}`) ?? [];
                        const weekShiftMap = weekShiftCache.get(row.weekId)?.shiftMap ?? baseShiftMap;
                        const firstEntry = cellEntries[0];
                        const firstShift = firstEntry ? weekShiftMap.get(firstEntry.shiftTypeId) : null;
                        const isToday = d.iso === todayIso;
                        return (
                          <div
                            key={d.iso}
                            onClick={() => onOpenWeek(row.weekStart)}
                            className={`rounded-lg border min-h-[54px] p-1 flex flex-col items-center justify-between cursor-pointer ${
                              isToday
                                ? 'border-indigo-500 ring-1 ring-indigo-300'
                                : d.inMonth
                                ? 'border-slate-200'
                                : 'border-slate-100 opacity-45'
                            }`}
                            style={
                              firstShift
                                ? {
                                    backgroundColor: hexToRgba(firstShift.color, 0.14),
                                    borderColor: isToday ? undefined : hexToRgba(firstShift.color, 0.35),
                                  }
                                : undefined
                            }
                          >
                            <span
                              className={`text-[10px] font-mono-tabular leading-none ${
                                isToday ? 'font-bold text-indigo-700' : 'text-slate-500'
                              }`}
                            >
                              {d.dayNumber}
                            </span>
                            {cellEntries.length > 0 ? (
                              <div className="flex flex-col items-center gap-0.5 w-full">
                                {cellEntries.slice(0, 2).map((entry) => {
                                  const sh = weekShiftMap.get(entry.shiftTypeId);
                                  if (!sh) return null;
                                  return (
                                    <span
                                      key={entry.id}
                                      className="inline-flex items-center justify-center rounded px-1 py-0.5 text-[10px] font-mono-tabular font-extrabold text-white leading-none w-full max-w-[38px] truncate"
                                      style={{ backgroundColor: sh.color }}
                                    >
                                      {sh.code}
                                    </span>
                                  );
                                })}
                              </div>
                            ) : (
                              <span className="text-[10px] text-slate-300">·</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
                <p className="text-[10.5px] text-slate-400 text-center pt-1">
                  Pulsa cualquier día para ver el horario detallado de esa semana
                </p>
              </div>
            )}

          <div
            ref={scrollRef}
            onScroll={handleContainerScroll}
            className={`${focusedSingleMember ? 'hidden md:block' : ''} overflow-x-auto overflow-y-visible relative`}
            style={{ WebkitOverflowScrolling: 'touch' }}
          >
            <table
              className="border-collapse table-fixed"
              style={{ width: `${totalTableWidth}px`, minWidth: `${totalTableWidth}px` }}
            >
              <colgroup>
                <col style={{ width: `${personaColWidth}px` }} />
                {timelineMeta.columns.map((c) => (
                  <col key={c.key} style={{ width: `${c.width}px` }} />
                ))}
                <col style={{ width: `${WORK_TOTAL_WIDTH}px` }} />
                {showNightColumn && <col style={{ width: `${NIGHT_TOTAL_WIDTH}px` }} />}
              </colgroup>
              <thead>
                {/* Row 1: Month Group Band Header + Inline Annual Summary Bands */}
                <tr className="border-b border-slate-200 text-[11px] font-bold">
                  <th
                    className="sticky left-0 z-30 bg-slate-100 border-r border-slate-300 px-2 sm:px-2.5 py-1.5 text-left text-slate-700"
                    style={{ width: `${personaColWidth}px` }}
                  >
                    <span className="truncate block">
                      {displayYear} – {nextYear}
                    </span>
                  </th>
                  {yearData.months.map((span, idx) => {
                    const isFocused = span.monthIndex0 === displayMonth;
                    return (
                      <th
                        key={`mhead-${displayYear}-${span.monthIndex0}`}
                        colSpan={span.dayCount}
                        onClick={() => handleJumpMonthChip(displayYear, span.monthIndex0)}
                        title={`Ir a ${span.label} ${displayYear}`}
                        className={`px-2 py-1.5 text-left cursor-pointer select-none whitespace-nowrap transition-colors ${
                          idx > 0 ? 'border-l-2 border-l-slate-400' : ''
                        } ${
                          isFocused
                            ? 'bg-indigo-100/90 text-indigo-950'
                            : idx % 2 === 0
                            ? 'bg-slate-100/80 text-slate-800 hover:bg-indigo-50/70'
                            : 'bg-slate-50 text-slate-700 hover:bg-indigo-50/70'
                        }`}
                      >
                        {span.label} {displayYear}
                      </th>
                    );
                  })}
                  <th
                    colSpan={showNightColumn ? 2 : 1}
                    className="px-1 py-1.5 text-center border-x-2 border-x-indigo-400 bg-indigo-100 text-indigo-950 whitespace-nowrap"
                    title={`Resumen total de días trabajados en ${displayYear}`}
                  >
                    Total {displayYear}
                  </th>
                  {nextYearData.months.map((span, idx) => (
                    <th
                      key={`mhead-${nextYear}-${span.monthIndex0}`}
                      colSpan={span.dayCount}
                      onClick={() => handleJumpMonthChip(nextYear, span.monthIndex0)}
                      title={`Ir a ${span.label} ${nextYear}`}
                      className={`px-2 py-1.5 text-left cursor-pointer select-none whitespace-nowrap transition-colors ${
                        idx > 0 ? 'border-l-2 border-l-slate-400' : ''
                      } ${
                        idx % 2 === 0
                          ? 'bg-emerald-50/80 text-emerald-950 hover:bg-emerald-100/80'
                          : 'bg-slate-50 text-slate-700 hover:bg-emerald-50/70'
                      }`}
                    >
                      {span.label} {nextYear}
                    </th>
                  ))}
                  <th
                    colSpan={showNightColumn ? 2 : 1}
                    className="px-1 py-1.5 text-center border-x-2 border-x-emerald-400 bg-emerald-100 text-emerald-950 whitespace-nowrap"
                    title={`Resumen total de días trabajados en ${nextYear}`}
                  >
                    Total {nextYear}
                  </th>
                  <th
                    colSpan={showNightColumn ? 2 : 1}
                    className="sticky right-0 z-30 bg-slate-100 border-l-2 border-l-slate-300 px-1 py-1 text-center"
                  >
                    <button
                      type="button"
                      onClick={() => setTotalsScope((s) => (s === 'mes' ? 'anio' : 'mes'))}
                      title="Cambiar entre conteo del mes seleccionado o de todo el año"
                      className="text-[9px] font-semibold text-indigo-700 hover:text-indigo-900 underline underline-offset-2 whitespace-nowrap"
                    >
                      {totalsScope === 'mes'
                        ? yearData.months[displayMonth]?.shortLabel || 'Mes'
                        : String(displayYear)}
                    </button>
                  </th>
                </tr>

                {/* Row 2: Compact Day Columns + Inline Year Summary Subheaders */}
                <tr className="border-b border-slate-200 bg-slate-50 text-[10px] font-semibold text-slate-600">
                  <th
                    className="sticky left-0 z-30 bg-slate-50 text-left px-2 sm:px-2.5 py-1.5 border-r border-slate-300"
                    style={{ width: `${personaColWidth}px` }}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate">Persona ({visibleMembers.length})</span>
                      {!readOnly && onReorderMembers && visibleMembers.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setReorderMode((v) => !v)}
                          title="Cambiar el orden visual del listado conservando los turnos"
                          className={`px-1 py-0.5 rounded border text-[9px] font-medium flex items-center gap-0.5 shrink-0 ${
                            reorderMode
                              ? 'bg-indigo-600 border-indigo-600 text-white'
                              : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-300 hover:text-indigo-700'
                          }`}
                        >
                          <ArrowUpDown className="w-2.5 h-2.5" />
                          <span>{reorderMode ? 'OK' : 'Ord'}</span>
                        </button>
                      )}
                    </div>
                  </th>
                  {timelineMeta.columns.map((c) => {
                    if (c.kind === 'yearSummary') {
                      const isFirstYear = c.year === displayYear;
                      return (
                        <th
                          key={`sub-${c.key}`}
                          title={
                            c.isNightCol
                              ? `Horas nocturnas totales en ${c.year}`
                              : `Días trabajados totales en ${c.year}`
                          }
                          className={`px-0.5 py-1.5 text-center text-[8.5px] font-bold leading-tight ${
                            isFirstYear
                              ? c.isNightCol
                                ? 'bg-indigo-50 text-indigo-800 border-r-2 border-r-indigo-400 border-l border-l-indigo-200'
                                : c.showNight
                                ? 'bg-indigo-50 text-indigo-950 border-l-2 border-l-indigo-400'
                                : 'bg-indigo-50 text-indigo-950 border-x-2 border-x-indigo-400'
                              : c.isNightCol
                              ? 'bg-emerald-50 text-emerald-800 border-r-2 border-r-emerald-400 border-l border-l-emerald-200'
                              : c.showNight
                              ? 'bg-emerald-50 text-emerald-950 border-l-2 border-l-emerald-400'
                              : 'bg-emerald-50 text-emerald-950 border-x-2 border-x-emerald-400'
                          }`}
                        >
                          {c.isNightCol ? (
                            <span className="inline-flex items-center justify-center gap-0.5">
                              <Moon className="w-2.5 h-2.5" />
                              <span>Noc</span>
                            </span>
                          ) : (
                            <span>
                              Trab.
                              <br />
                              {c.year}
                            </span>
                          )}
                        </th>
                      );
                    }
                    const d = c.day;
                    const isToday = d.iso === todayIso;
                    return (
                      <th
                        key={d.iso}
                        title={`${d.fullDay} ${d.dayNumber} ${d.monthFull} ${d.year}`}
                        className={`px-0 py-1 text-center border-r border-slate-200/80 leading-none ${
                          d.isMonthStart
                            ? 'border-l-2 border-l-slate-400'
                            : d.isWeekStartBoundary
                            ? 'border-l border-l-slate-300'
                            : ''
                        } ${
                          isToday
                            ? 'bg-indigo-600 text-white'
                            : d.isWeekend
                            ? 'bg-slate-200/65 text-slate-700'
                            : 'bg-slate-50 text-slate-600'
                        }`}
                      >
                        <div
                          className={`text-[8px] font-medium leading-none ${
                            isToday ? 'text-indigo-100' : 'text-slate-400'
                          }`}
                        >
                          {d.dayLetter}
                        </div>
                        <div
                          className={`font-mono-tabular text-[9px] font-semibold mt-0.5 leading-none ${
                            isToday ? 'text-white' : 'text-slate-800'
                          }`}
                        >
                          {d.dayNumber}
                        </div>
                      </th>
                    );
                  })}
                  <th
                    className="sticky z-30 bg-slate-50 px-0.5 py-1.5 text-center border-l-2 border-l-slate-300 text-[9px] text-slate-700"
                    style={{ right: showNightColumn ? `${NIGHT_TOTAL_WIDTH}px` : 0 }}
                    title={
                      totalsScope === 'mes'
                        ? `Turnos trabajados en ${monthLabel}`
                        : `Turnos trabajados en todo ${displayYear}`
                    }
                  >
                    Trab.
                  </th>
                  {showNightColumn && (
                    <th
                      className="sticky right-0 z-30 bg-slate-50 px-0.5 py-1.5 text-center border-l border-slate-200 text-[9px] text-indigo-700"
                      title={
                        totalsScope === 'mes'
                          ? `Horas nocturnas en ${monthLabel}`
                          : `Horas nocturnas en todo ${displayYear}`
                      }
                    >
                      <span className="inline-flex items-center justify-center gap-0.5">
                        <Moon className="w-2.5 h-2.5" />
                        <span>Noc</span>
                      </span>
                    </th>
                  )}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-200">
                {visibleMembers.map((member) => {
                  const stats = statsByMember.get(member.id) ?? {
                    workCount: 0,
                    nightHours: 0,
                  };
                  const realVisibleIds = visibleMembers
                    .filter((m) => memberMap.has(m.id))
                    .map((m) => m.id);
                  const reorderIdx = realVisibleIds.indexOf(member.id);
                  const roleStyle = member.role.trim() ? getRoleBadgeStyle(member.role) : null;

                  return (
                    <tr key={member.id} className="hover:bg-indigo-50/20">
                      {/* Sticky Left Member Name */}
                      <td
                        className="sticky left-0 z-20 bg-slate-50 border-r border-slate-300 px-1.5 sm:px-2 py-1 align-middle"
                        style={{ width: `${personaColWidth}px` }}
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
                                <ArrowUp className="w-2 h-2" />
                              </button>
                              <button
                                type="button"
                                disabled={reorderIdx >= realVisibleIds.length - 1}
                                onClick={() => void moveVisibleMember(member.id, 1)}
                                title="Bajar trabajador"
                                className="p-0.5 rounded border border-slate-200 bg-white text-slate-600 hover:text-indigo-700 disabled:opacity-30"
                              >
                                <ArrowDown className="w-2 h-2" />
                              </button>
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            {onSelectMemberStats ? (
                              <button
                                type="button"
                                onClick={() => onSelectMemberStats(member)}
                                title={`${member.name} — ver conteo completo y horas nocturnas`}
                                className="text-[11px] font-semibold text-slate-900 hover:text-indigo-700 hover:underline truncate block text-left w-full"
                              >
                                {member.name}
                              </button>
                            ) : (
                              <div className="text-[11px] font-semibold text-slate-900 truncate">
                                {member.name}
                              </div>
                            )}
                            {roleStyle && (
                              <span
                                className={`${readOnly ? 'hidden sm:inline-flex' : 'inline-flex'} mt-0.5 items-center px-1 rounded border text-[8px] font-medium leading-tight max-w-full truncate ${roleStyle.bgClass} ${roleStyle.textClass} ${roleStyle.borderClass}`}
                              >
                                {member.role.trim()}
                              </span>
                            )}
                          </div>
                          {onSelectMemberStats && !reorderMode && (
                            <button
                              type="button"
                              onClick={() => onSelectMemberStats(member)}
                              title="Ver conteo"
                              className={`${readOnly ? 'hidden sm:inline-flex' : 'inline-flex'} p-0.5 rounded text-slate-400 hover:bg-indigo-50 hover:text-indigo-700 shrink-0`}
                            >
                              <BarChart3 className="w-2.5 h-2.5" />
                            </button>
                          )}
                        </div>
                      </td>

                      {/* Year 1 Days + Inline Total Year 1 + Year 2 Days + Inline Total Year 2 */}
                      {timelineMeta.columns.map((c) => {
                        if (c.kind === 'yearSummary') {
                          const yStats = annualTotalsByYear.byYear[c.year]?.get(member.id) ?? {
                            workCount: 0,
                            nightHours: 0,
                          };
                          const isFirstYear = c.year === displayYear;
                          return (
                            <td
                              key={`${member.id}::${c.key}`}
                              title={
                                c.isNightCol
                                  ? `${member.name} · Horas nocturnas ${c.year}: ${formatHoursLabel(yStats.nightHours)}`
                                  : `${member.name} · Días trabajados en ${c.year}: ${yStats.workCount}`
                              }
                              className={`px-0.5 py-1 text-center font-mono-tabular align-middle whitespace-nowrap ${
                                isFirstYear
                                  ? c.isNightCol
                                    ? 'bg-indigo-50/70 text-[9.5px] font-semibold text-indigo-800 border-r-2 border-r-indigo-400 border-l border-l-indigo-200'
                                    : c.showNight
                                    ? 'bg-indigo-50/70 text-[11px] font-bold text-indigo-950 border-l-2 border-l-indigo-400'
                                    : 'bg-indigo-50/70 text-[11px] font-bold text-indigo-950 border-x-2 border-x-indigo-400'
                                  : c.isNightCol
                                  ? 'bg-emerald-50/70 text-[9.5px] font-semibold text-emerald-800 border-r-2 border-r-emerald-400 border-l border-l-emerald-200'
                                  : c.showNight
                                  ? 'bg-emerald-50/70 text-[11px] font-bold text-emerald-950 border-l-2 border-l-emerald-400'
                                  : 'bg-emerald-50/70 text-[11px] font-bold text-emerald-950 border-x-2 border-x-emerald-400'
                              }`}
                            >
                              {c.isNightCol
                                ? yStats.nightHours > 0
                                  ? formatHoursLabel(yStats.nightHours)
                                  : '—'
                                : yStats.workCount}
                            </td>
                          );
                        }
                        const day = c.day;
                        const cellEntries = entriesByMemberDate.get(`${member.id}::${day.iso}`);
                        const firstEntry = cellEntries?.[0];
                        const firstShift = firstEntry
                          ? day.shiftMap.get(firstEntry.shiftTypeId)
                          : undefined;
                        const isToday = day.iso === todayIso;
                        return (
                          <td
                            key={`${member.id}::${day.iso}`}
                            onClick={readOnly ? undefined : () => void handleCellClick(member, day)}
                            title={
                              firstShift
                                ? `${member.name} · ${day.fullDay} ${day.dayNumber} ${day.monthFull}: ${firstShift.name} (${firstShift.startTime}–${firstShift.endTime})`
                                : `${member.name} · ${day.fullDay} ${day.dayNumber} ${day.monthFull}: Sin asignar`
                            }
                            className={`p-[1px] text-center border-r border-slate-200/70 align-middle ${
                              readOnly ? '' : 'cursor-pointer hover:bg-indigo-100/60'
                            } ${
                              day.isMonthStart
                                ? 'border-l-2 border-l-slate-400'
                                : day.isWeekStartBoundary
                                ? 'border-l border-l-slate-300'
                                : ''
                            } ${
                              isToday
                                ? 'bg-indigo-50/70'
                                : day.isWeekend
                                ? 'bg-slate-100/70'
                                : 'bg-white'
                            }`}
                          >
                            {!cellEntries || cellEntries.length === 0 ? (
                              <div className="h-7 flex items-center justify-center text-[9px] text-slate-300 select-none">
                                {selectedShift ? '+' : '·'}
                              </div>
                            ) : (
                              <div className="space-y-[1px]">
                                {cellEntries.map((entry) => {
                                  const sh = day.shiftMap.get(entry.shiftTypeId);
                                  const color = sh?.color || '#4F46E5';
                                  const code = sh?.code || '?';
                                  return (
                                    <div
                                      key={entry.id}
                                      style={{
                                        backgroundColor: hexToRgba(color, 0.16),
                                        borderColor: hexToRgba(color, 0.45),
                                        color,
                                      }}
                                      className="h-7 rounded-[3px] border flex items-center justify-center font-mono-tabular text-[8.5px] font-bold leading-none overflow-hidden px-0 tracking-tighter"
                                    >
                                      {code}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                        );
                      })}

                      {/* Sticky Right Totals */}
                      <td
                        className="sticky z-20 bg-slate-50 px-1 py-1 text-center font-mono-tabular text-[11px] font-semibold text-slate-900 border-l-2 border-l-slate-300 align-middle"
                        style={{ right: showNightColumn ? `${NIGHT_TOTAL_WIDTH}px` : 0 }}
                      >
                        {stats.workCount}
                      </td>
                      {showNightColumn && (
                        <td className="sticky right-0 z-20 bg-slate-50 px-0.5 py-1 text-center font-mono-tabular text-[9.5px] font-semibold text-indigo-700 border-l border-slate-200 align-middle whitespace-nowrap">
                          {stats.nightHours > 0 ? formatHoursLabel(stats.nightHours) : '—'}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>

              <tfoot>
                <tr className="border-t-2 border-slate-200 bg-slate-50 text-[9.5px]">
                  <td
                    className="sticky left-0 z-20 bg-slate-100 px-2 sm:px-2.5 py-1.5 font-semibold text-slate-700 border-r border-slate-300"
                    style={{ width: `${personaColWidth}px` }}
                  >
                    Trabajando
                  </td>
                  {timelineMeta.columns.map((c) => {
                    if (c.kind === 'yearSummary') {
                      const isFirstYear = c.year === displayYear;
                      return (
                        <td
                          key={`cov-${c.key}`}
                          className={`py-1.5 text-center font-mono-tabular font-bold ${
                            isFirstYear
                              ? c.isNightCol
                                ? 'bg-indigo-100/80 text-indigo-800 border-r-2 border-r-indigo-400 border-l border-l-indigo-200'
                                : c.showNight
                                ? 'bg-indigo-100/80 text-indigo-950 border-l-2 border-l-indigo-400'
                                : 'bg-indigo-100/80 text-indigo-950 border-x-2 border-x-indigo-400'
                              : c.isNightCol
                              ? 'bg-emerald-100/80 text-emerald-800 border-r-2 border-r-emerald-400 border-l border-l-emerald-200'
                              : c.showNight
                              ? 'bg-emerald-100/80 text-emerald-950 border-l-2 border-l-emerald-400'
                              : 'bg-emerald-100/80 text-emerald-950 border-x-2 border-x-emerald-400'
                          }`}
                        >
                          {c.isNightCol ? '—' : annualTotalsByYear.totalSumByYear[c.year] ?? 0}
                        </td>
                      );
                    }
                    const day = c.day;
                    const count = coverageByDay[c.dayIndexInAll];
                    return (
                      <td
                        key={`cov-${day.iso}`}
                        className={`py-1.5 text-center font-mono-tabular font-semibold border-r border-slate-200/70 ${
                          day.isMonthStart
                            ? 'border-l-2 border-l-slate-400'
                            : day.isWeekStartBoundary
                            ? 'border-l border-l-slate-300'
                            : ''
                        } ${count > 0 ? 'text-slate-700' : 'text-slate-300'}`}
                      >
                        {count}
                      </td>
                    );
                  })}
                  <td
                    className="sticky z-20 bg-slate-100 border-l-2 border-l-slate-300"
                    style={{ right: showNightColumn ? `${NIGHT_TOTAL_WIDTH}px` : 0 }}
                  />
                  {showNightColumn && (
                    <td className="sticky right-0 z-20 bg-slate-100 border-l border-slate-200" />
                  )}
                </tr>
              </tfoot>
            </table>
          </div>
          </>
        )}
      </div>

      {/* Quick Week Detail Strip for Focused Month */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex items-center gap-2 overflow-x-auto text-xs">
        <span className="text-slate-500 font-medium whitespace-nowrap shrink-0">
          Abrir semana de {monthLabel} en detalle:
        </span>
        {monthRows.map((row) => (
          <button
            key={row.weekId}
            type="button"
            onClick={() => onOpenWeek(row.weekStart)}
            className="px-2.5 py-1 rounded-md border border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-800 whitespace-nowrap font-medium transition-colors"
          >
            {row.shortRange} ↗
          </button>
        ))}
      </div>

      {/* Quick Picker Modal for a Year Cell */}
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
                  {pickingCell.member.name} · {pickingCell.day.fullDay} {pickingCell.day.dayNumber} {pickingCell.day.monthFull}
                </h3>
                <p className="text-xs text-slate-500">
                  Elige el turno o diminutivo para este día
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickingCell(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              {workShifts.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-500">Turnos de trabajo</div>
                  <div className="grid grid-cols-1 gap-1.5">
                    {pickingCell.day.effectiveShifts
                      .filter((s) => s.active && !isAbsenceOrOffShift(s))
                      .map((shift) => {
                        const existing =
                          entriesByMemberDate.get(
                            `${pickingCell.member.id}::${pickingCell.day.iso}`
                          ) ?? [];
                        const currentHere = existing.some((e) => e.shiftTypeId === shift.id);
                        return (
                          <button
                            key={shift.id}
                            type="button"
                            onClick={async () => {
                              await onSetMemberDayInWeek(
                                pickingCell.day.weekStart,
                                pickingCell.day.weekLabel,
                                pickingCell.day.dayIndex,
                                shift.id,
                                pickingCell.member
                              );
                              setPickingCell(null);
                            }}
                            className={`w-full text-left px-3 py-2 rounded-lg border flex items-center justify-between gap-2 transition-colors ${
                              currentHere
                                ? 'border-indigo-600 bg-indigo-50/70'
                                : 'border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="inline-flex items-center justify-center min-w-[30px] px-1.5 py-0.5 rounded text-xs font-mono-tabular font-bold text-white shrink-0"
                                style={{ backgroundColor: shift.color }}
                              >
                                {shift.code}
                              </span>
                              <span className="text-xs font-semibold text-slate-900 truncate">
                                {shift.name}{' '}
                                <span className="font-mono-tabular font-normal text-slate-500">
                                  {shift.startTime}–{shift.endTime}
                                </span>
                              </span>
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
                      const existing =
                        entriesByMemberDate.get(
                          `${pickingCell.member.id}::${pickingCell.day.iso}`
                        ) ?? [];
                      const currentHere = existing.some((e) => e.shiftTypeId === shift.id);
                      return (
                        <button
                          key={shift.id}
                          type="button"
                          onClick={async () => {
                            await onSetMemberDayInWeek(
                              pickingCell.day.weekStart,
                              pickingCell.day.weekLabel,
                              pickingCell.day.dayIndex,
                              shift.id,
                              pickingCell.member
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

              {(entriesByMemberDate.get(`${pickingCell.member.id}::${pickingCell.day.iso}`) ?? [])
                .length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    const existing =
                      entriesByMemberDate.get(
                        `${pickingCell.member.id}::${pickingCell.day.iso}`
                      ) ?? [];
                    for (const e of existing) {
                      await onDeleteEntryFromWeek(pickingCell.day.weekId, e.id);
                    }
                    setPickingCell(null);
                  }}
                  className="w-full py-2 text-xs font-medium rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 flex items-center justify-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Dejar casilla vacía</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
