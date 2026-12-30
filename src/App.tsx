import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  User,
} from 'firebase/auth';
import {
  BarChart3,
  Calendar,
  ChevronLeft,
  ChevronRight,
  LogOut,
  CheckCircle2,
  RefreshCw,
  Share2,
  Pencil,
  Check,
  Printer,
  Plus,
  Trash2,
  Layers,
  Copy,
  X,
  Eye,
  Lock,
  Palmtree,
  RotateCcw,
} from 'lucide-react';
import { auth, googleProvider } from './lib/firebase';
import {
  addSingleEntry,
  applyDateRangeEntries,
  clearDateRangeEntriesForMember,
  clearMonthEntries,
  clearWeekEntries,
  createTeamGroup,
  DEFAULT_TEAM_ID,
  deleteScheduleEntry,
  deleteTeamGroup,
  deleteWeeklySchedule,
  ensureDefaultAbsenceShifts,
  ensureUserWorkspace,
  fetchPublicBoardSeedVersion,
  fetchPublicWorkerBoard,
  fetchShiftTypes,
  fetchTeamMembers,
  fetchTeams,
  fetchWeekEntries,
  fetchWeeklySchedules,
  moveScheduleEntry,
  removeShiftType,
  removeTeamMember,
  renameTeamGroup,
  reorderTeamMembers,
  replaceWorkspaceWithGranMeliaSeed,
  restoreDefaultShifts,
  saveFullWeekSchedule,
  saveShiftType,
  saveTeamMember,
  saveWeekShiftOverrides,
  syncPublicWorkerBoard,
  updateScheduleStatus,
} from './lib/firestoreService';
import {
  GRAN_MELIA_ADMIN_EMAIL,
  GRAN_MELIA_BOARD_ID,
  GRAN_MELIA_SEED_VERSION,
} from './lib/granMeliaSeedData';
import {
  addDays,
  applyShiftOverrides,
  computeNightOverlapHours,
  DAYS_META,
  formatIsoDate,
  formatMonthLabel,
  formatWeekLabel,
  getMondayOfDate,
  getWeekIdFromMonday,
  getWeeksInMonth,
  isAbsenceOrOffShift,
  parseIsoDate,
  shiftMonth,
  sortTeamMembers,
} from './lib/weekUtils';
import {
  ActiveTab,
  ScheduleEntry,
  ShiftTimeOverride,
  ShiftType,
  TeamGroup,
  TeamMember,
  TeamWorkspaceState,
  UserProfile,
} from './types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ScheduleGrid } from './components/ScheduleGrid';
import { MonthlyCalendarView } from './components/MonthlyCalendarView';
import { TeamManager } from './components/TeamManager';
import { ShiftTypesManager } from './components/ShiftTypesManager';
import { WeeklyHistory } from './components/WeeklyHistory';
import { PdfExportModal } from './components/PdfExportModal';
import { PersonStatsModal } from './components/PersonStatsModal';
import { ConfirmClearScheduleModal } from './components/ConfirmClearScheduleModal';
import { AssignDateRangeModal } from './components/AssignDateRangeModal';
import { WeekShiftHoursBar } from './components/WeekShiftHoursBar';
import { GeneratorPanel, PreviousWeekContext } from './components/GeneratorPanel';
import { generateMonthlySchedulePdf, PdfPaperFormat, PdfScaleMode } from './lib/pdfExport';

function createEmptyWorkspace(team: TeamGroup): TeamWorkspaceState {
  return {
    team,
    shiftTypes: [],
    teamMembers: [],
    schedules: [],
    entries: [],
  };
}

function TurnosWorkspace() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('cuadrante');
  const [calendarScope, setCalendarScope] = useState<'semana' | 'mes'>('semana');
  const [weekStart, setWeekStart] = useState<string>(() =>
    formatIsoDate(getMondayOfDate(new Date()))
  );
  const [monthYear, setMonthYear] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });

  const [teams, setTeams] = useState<TeamGroup[]>([]);
  const [activeTeamId, setActiveTeamId] = useState<string>(DEFAULT_TEAM_ID);
  const [workspacesByTeam, setWorkspacesByTeam] = useState<Record<string, TeamWorkspaceState>>({});
  const [monthEntriesByTeam, setMonthEntriesByTeam] = useState<
    Record<string, Record<string, ScheduleEntry[]>>
  >({});
  const monthEntriesRef = useRef<Record<string, Record<string, ScheduleEntry[]>>>({});
  monthEntriesRef.current = monthEntriesByTeam;
  const [planningViewMode, setPlanningViewMode] = useState<'all' | 'single'>('all');

  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [loadingWeek, setLoadingWeek] = useState(false);
  const [loadingMonth, setLoadingMonth] = useState(false);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [pdfModalScope, setPdfModalScope] = useState<'semana' | 'mes'>('semana');
  const [pdfModalTeamIds, setPdfModalTeamIds] = useState<string[] | null>(null);
  const [workerSelectedMemberKey, setWorkerSelectedMemberKey] = useState<string>('all');
  const [statsModalState, setStatsModalState] = useState<{
    teamId: string;
    memberId: string;
  } | null>(null);
  const [vacationModalState, setVacationModalState] = useState<{
    teamId: string;
    memberId?: string;
  } | null>(null);
  const [clearModalState, setClearModalState] = useState<{
    teamId: string;
    scope: 'semana' | 'mes';
    entryCount: number;
    loadingCount: boolean;
    clearing: boolean;
    errorMsg: string | null;
  } | null>(null);

  const [showNewTeamForm, setShowNewTeamForm] = useState(false);
  const [newTeamName, setNewTeamName] = useState('');
  const [newTeamDesc, setNewTeamDesc] = useState('');
  const [newTeamSeedShifts, setNewTeamSeedShifts] = useState(true);
  const [creatingTeam, setCreatingTeam] = useState(false);

  const [editingTeamId, setEditingTeamId] = useState<string | null>(null);
  const [editingHeaderTeamId, setEditingHeaderTeamId] = useState<string | null>(null);
  const [teamNameDraft, setTeamNameDraft] = useState('');
  const [confirmDeleteTeamId, setConfirmDeleteTeamId] = useState<string | null>(null);

  const [copiedShareLink, setCopiedShareLink] = useState(false);
  const [copiedWorkerLink, setCopiedWorkerLink] = useState(false);
  const [copiedPlanningKey, setCopiedPlanningKey] = useState<string | null>(null);

  const [workerMode, setWorkerMode] = useState<boolean>(() => {
    try {
      return new URLSearchParams(window.location.search).get('modo') === 'trabajador';
    } catch {
      return false;
    }
  });
  const [loadingWorkerBoard, setLoadingWorkerBoard] = useState(false);
  const [workerBoardError, setWorkerBoardError] = useState<string | null>(null);
  const [workerBoardTitle, setWorkerBoardTitle] = useState<string>('Horarios Hotel Gran Meliá Don Pepe');

  const [importingSeed, setImportingSeed] = useState(false);
  const [seedBannerMsg, setSeedBannerMsg] = useState<string | null>(null);
  const [showRestoreSeedConfirm, setShowRestoreSeedConfirm] = useState(false);

  const teamsRef = useRef<TeamGroup[]>([]);
  teamsRef.current = teams;
  const workspacesRef = useRef<Record<string, TeamWorkspaceState>>({});
  workspacesRef.current = workspacesByTeam;
  const syncTimerRef = useRef<number | null>(null);
  const pendingSyncWeekIdsRef = useRef<Record<string, Set<string>>>({});
  const pendingFullSyncRef = useRef(false);
  const isAdminUser = useMemo(
    () => Boolean(user?.emailVerified && user.email?.toLowerCase() === GRAN_MELIA_ADMIN_EMAIL),
    [user]
  );

  const activeWeekId = useMemo(() => getWeekIdFromMonday(weekStart), [weekStart]);
  const activeWeekLabel = useMemo(() => formatWeekLabel(weekStart), [weekStart]);
  const currentMondayIso = useMemo(() => formatIsoDate(getMondayOfDate(new Date())), []);
  const monthLabel = useMemo(
    () => formatMonthLabel(monthYear.year, monthYear.month),
    [monthYear]
  );
  const monthRows = useMemo(
    () => getWeeksInMonth(monthYear.year, monthYear.month),
    [monthYear]
  );

  const activeTeam = useMemo(
    () => teams.find((t) => t.id === activeTeamId) ?? teams[0] ?? null,
    [teams, activeTeamId]
  );

  const activeWorkspace: TeamWorkspaceState = useMemo(() => {
    if (activeTeam && workspacesByTeam[activeTeam.id]) {
      return workspacesByTeam[activeTeam.id];
    }
    return createEmptyWorkspace(
      activeTeam ?? {
        id: DEFAULT_TEAM_ID,
        ownerId: user?.uid ?? '',
        name: profile?.teamTitle || 'Equipo 1',
        description: 'Equipo principal',
        isDefault: true,
      }
    );
  }, [activeTeam, workspacesByTeam, user, profile]);

  const loadWorkspaceData = useCallback(
    async (uid: string, currentUser: User, targetWeekId: string) => {
      setLoadingWorkspace(true);
      try {
        const prof = await ensureUserWorkspace(currentUser);
        setProfile(prof);
        const loadedTeams = await fetchTeams(uid, prof.teamTitle);
        setTeams(loadedTeams);
        setActiveTeamId((prev) =>
          loadedTeams.some((t) => t.id === prev) ? prev : loadedTeams[0]?.id ?? DEFAULT_TEAM_ID
        );

        const loadedEntries = await Promise.all(
          loadedTeams.map(async (team) => {
            const [rawShifts, members, weeks, weekEntries] = await Promise.all([
              fetchShiftTypes(uid, team.id),
              fetchTeamMembers(uid, team.id),
              fetchWeeklySchedules(uid, team.id),
              fetchWeekEntries(uid, targetWeekId, team.id),
            ]);
            const shifts = await ensureDefaultAbsenceShifts(uid, team.id, rawShifts);
            return [
              team.id,
              {
                team,
                shiftTypes: shifts,
                teamMembers: members,
                schedules: weeks,
                entries: weekEntries,
              },
            ] as const;
          })
        );

        const nextMap: Record<string, TeamWorkspaceState> = {};
        for (const [id, ws] of loadedEntries) {
          nextMap[id] = ws;
        }
        setWorkspacesByTeam(nextMap);
      } finally {
        setLoadingWorkspace(false);
      }
    },
    []
  );

  const loadWeekForAllTeams = useCallback(
    async (uid: string, teamList: TeamGroup[], weekId: string) => {
      if (teamList.length === 0) return;
      setLoadingWeek(true);
      try {
        const results = await Promise.all(
          teamList.map(async (team) => {
            const list = await fetchWeekEntries(uid, weekId, team.id);
            return [team.id, list] as const;
          })
        );
        setWorkspacesByTeam((prev) => {
          const next = { ...prev };
          for (const [tId, list] of results) {
            const existing = next[tId];
            if (existing) {
              next[tId] = { ...existing, entries: list };
            }
          }
          return next;
        });
      } finally {
        setLoadingWeek(false);
      }
    },
    []
  );

  const loadYearForAllTeams = useCallback(
    async (
      uid: string,
      teamList: TeamGroup[],
      wsMap: Record<string, TeamWorkspaceState>,
      targetYear: number
    ) => {
      if (teamList.length === 0) return;
      const minStart = `${targetYear - 1}-12-20`;
      const maxStart = `${targetYear + 1}-12-31`;
      const cached = monthEntriesRef.current;

      const missingByTeam: Array<{ teamId: string; weekIds: string[] }> = [];
      for (const team of teamList) {
        const ws = wsMap[team.id];
        if (!ws) continue;
        const teamCache = cached[team.id] ?? {};
        const weekIdsToFetch = ws.schedules
          .filter((s) => s.weekStart >= minStart && s.weekStart <= maxStart)
          .map((s) => s.id)
          .filter((wId) => teamCache[wId] === undefined);
        if (weekIdsToFetch.length > 0) {
          missingByTeam.push({ teamId: team.id, weekIds: weekIdsToFetch });
        }
      }

      if (missingByTeam.length === 0) return;

      setLoadingMonth(true);
      try {
        const fetchedByTeam: Record<string, Record<string, ScheduleEntry[]>> = {};
        await Promise.all(
          missingByTeam.map(async ({ teamId, weekIds }) => {
            const perWeek = await Promise.all(
              weekIds.map(async (wId) => [wId, await fetchWeekEntries(uid, wId, teamId)] as const)
            );
            fetchedByTeam[teamId] = Object.fromEntries(perWeek);
          })
        );
        setMonthEntriesByTeam((prev) => {
          const next = { ...prev };
          for (const [tId, map] of Object.entries(fetchedByTeam)) {
            next[tId] = { ...(next[tId] ?? {}), ...map };
          }
          return next;
        });
      } finally {
        setLoadingMonth(false);
      }
    },
    []
  );

  const loadWorkerBoard = useCallback(async (targetWeekId: string) => {
    setLoadingWorkerBoard(true);
    setWorkerBoardError(null);
    try {
      const payload = await fetchPublicWorkerBoard(GRAN_MELIA_BOARD_ID);
      if (!payload || payload.teams.length === 0) {
        setWorkerBoardError(
          'Aún no hay un cuadrante publicado para trabajadores. El administrador debe entrar una vez con su cuenta de Google para publicarlo.'
        );
        setTeams([]);
        setWorkspacesByTeam({});
        setMonthEntriesByTeam({});
        return;
      }
      setWorkerBoardTitle(payload.boardTitle);
      setTeams(payload.teams);
      setActiveTeamId((prev) =>
        payload.teams.some((t) => t.id === prev) ? prev : payload.teams[0].id
      );
      const nextWorkspaces: Record<string, TeamWorkspaceState> = {};
      for (const team of payload.teams) {
        const ws = payload.workspacesByTeam[team.id];
        if (!ws) continue;
        nextWorkspaces[team.id] = {
          ...ws,
          entries: payload.entriesByWeekIdByTeam[team.id]?.[targetWeekId] ?? [],
        };
      }
      setWorkspacesByTeam(nextWorkspaces);
      setMonthEntriesByTeam(payload.entriesByWeekIdByTeam);
    } catch (err) {
      setWorkerBoardError(
        err instanceof Error ? err.message : 'No se pudieron cargar los turnos publicados.'
      );
    } finally {
      setLoadingWorkerBoard(false);
    }
  }, []);

  const flushPublicSync = useCallback(async () => {
    if (!user || !user.emailVerified || user.email?.toLowerCase() !== GRAN_MELIA_ADMIN_EMAIL) return;
    const currentTeams = teamsRef.current;
    const currentWs = workspacesRef.current;
    if (currentTeams.length === 0) return;

    const fullSync = pendingFullSyncRef.current;
    const pendingWeeks = pendingSyncWeekIdsRef.current;
    pendingFullSyncRef.current = false;
    pendingSyncWeekIdsRef.current = {};

    const onlyWeekIdsByTeam: Record<string, string[]> = {};
    if (!fullSync) {
      let hasAny = false;
      for (const [tId, set] of Object.entries(pendingWeeks)) {
        if (set.size > 0) {
          onlyWeekIdsByTeam[tId] = Array.from(set);
          hasAny = true;
        }
      }
      if (!hasAny) return;
    }

    const entriesMap: Record<string, Record<string, ScheduleEntry[]>> = {};
    const curMonthEntries = monthEntriesRef.current;
    for (const t of currentTeams) {
      const base = { ...(curMonthEntries[t.id] ?? {}) };
      const ws = currentWs[t.id];
      if (ws) {
        base[activeWeekId] = ws.entries;
      }
      entriesMap[t.id] = base;
    }

    try {
      await syncPublicWorkerBoard({
        teams: currentTeams,
        workspacesByTeam: currentWs,
        entriesByWeekIdByTeam: entriesMap,
        boardId: GRAN_MELIA_BOARD_ID,
        boardTitle: 'Horarios Hotel Gran Meliá Don Pepe',
        seedVersion: GRAN_MELIA_SEED_VERSION,
        ...(fullSync ? { pruneStale: true } : { onlyWeekIdsByTeam }),
      });
    } catch (err) {
      console.error('Error sincronizando vista de trabajadores:', err);
    }
  }, [user, activeWeekId]);

  const queuePublicSync = useCallback(
    (opts?: { full?: boolean; teamId?: string; weekId?: string }) => {
      if (!isAdminUser || importingSeed) return;
      if (opts?.full || !opts?.teamId || !opts?.weekId) {
        pendingFullSyncRef.current = true;
      } else {
        if (!pendingSyncWeekIdsRef.current[opts.teamId]) {
          pendingSyncWeekIdsRef.current[opts.teamId] = new Set();
        }
        pendingSyncWeekIdsRef.current[opts.teamId].add(opts.weekId);
      }
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
      }
      syncTimerRef.current = window.setTimeout(() => {
        syncTimerRef.current = null;
        void flushPublicSync();
      }, 1200);
    },
    [isAdminUser, importingSeed, flushPublicSync]
  );

  useEffect(() => {
    void getRedirectResult(auth).catch((err) => {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/unauthorized-domain') {
        setAuthError(
          `El dominio "${window.location.hostname}" no está autorizado en Firebase Authentication (Authorized domains).`
        );
      } else if (err instanceof Error && err.message) {
        setAuthError(err.message);
      }
    });

    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      setEditingTeamId(null);
      setEditingHeaderTeamId(null);
      setShowNewTeamForm(false);
      if (nextUser) {
        const isAdmin =
          nextUser.emailVerified && nextUser.email?.toLowerCase() === GRAN_MELIA_ADMIN_EMAIL;
        const explicitWorkerUrl = (() => {
          try {
            return new URLSearchParams(window.location.search).get('modo') === 'trabajador';
          } catch {
            return false;
          }
        })();
        if (explicitWorkerUrl && !isAdmin) {
          setWorkerMode(true);
          return;
        }
        setWorkerMode(false);
        setTeams([]);
        setWorkspacesByTeam({});
        setMonthEntriesByTeam({});
        try {
          if (isAdmin) {
            await ensureUserWorkspace(nextUser);
            const currentVersion = await fetchPublicBoardSeedVersion(GRAN_MELIA_BOARD_ID);
            if (currentVersion !== GRAN_MELIA_SEED_VERSION) {
              setImportingSeed(true);
              setSeedBannerMsg(
                'Borrando datos anteriores e importando el cuadrante original de Hotel Gran Meliá Don Pepe (Servicio Técnico y Piscineros)...'
              );
              await replaceWorkspaceWithGranMeliaSeed(
                nextUser.uid,
                nextUser.displayName || 'Administrador'
              );
              setSeedBannerMsg(
                'Cuadrante importado y publicado para trabajadores (Servicio Técnico y Piscineros).'
              );
              window.setTimeout(() => setSeedBannerMsg(null), 6000);
            }
          }
          await loadWorkspaceData(nextUser.uid, nextUser, getWeekIdFromMonday(weekStart));
        } catch (err) {
          setAuthError(
            err instanceof Error
              ? err.message
              : 'No se pudieron cargar los datos desde Firebase.'
          );
        } finally {
          setImportingSeed(false);
        }
      } else {
        setProfile(null);
        setTeams([]);
        setWorkspacesByTeam({});
        setMonthEntriesByTeam({});
      }
    });
    return unsub;
  }, [loadWorkspaceData]);

  useEffect(() => {
    if (!authReady || isAdminUser || !workerMode) return;
    void loadWorkerBoard(activeWeekId);
  }, [authReady, isAdminUser, workerMode, loadWorkerBoard]);

  useEffect(() => {
    if (!workerMode || isAdminUser || teams.length === 0) return;
    setWorkspacesByTeam((prev) => {
      const next = { ...prev };
      for (const t of teams) {
        const existing = next[t.id];
        if (existing) {
          next[t.id] = {
            ...existing,
            entries: monthEntriesRef.current[t.id]?.[activeWeekId] ?? [],
          };
        }
      }
      return next;
    });
  }, [workerMode, isAdminUser, activeWeekId, teams.length]);

  useEffect(() => {
    if (!authReady || !user || workerMode || teams.length === 0) return;
    void loadWeekForAllTeams(user.uid, teams, activeWeekId);
  }, [authReady, user, workerMode, activeWeekId, teams.length, loadWeekForAllTeams]);

  useEffect(() => {
    if (!authReady || !user || workerMode || teams.length === 0 || calendarScope !== 'mes') return;
    void loadYearForAllTeams(user.uid, teams, workspacesByTeam, monthYear.year);
  }, [authReady, user, workerMode, calendarScope, monthYear.year, teams.length, workspacesByTeam, loadYearForAllTeams]);

  const updateTeamWorkspace = (
    teamId: string,
    updater: (prev: TeamWorkspaceState) => TeamWorkspaceState
  ) => {
    setWorkspacesByTeam((prev) => {
      const existing = prev[teamId];
      if (!existing) return prev;
      return { ...prev, [teamId]: updater(existing) };
    });
  };

  const formatAuthError = (err: unknown): string => {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/unauthorized-domain') {
      return `Este dominio (${window.location.hostname}) no está autorizado en Firebase Console → Authentication → Settings → Authorized domains.`;
    }
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      return 'El navegador del móvil bloqueó la ventana de Google. Pulsa "Entrar por redirección directa" o abre el enlace en Chrome/Safari (no dentro de WhatsApp).';
    }
    return err instanceof Error ? err.message : 'No se pudo iniciar sesión.';
  };

  const isEmbeddedInIframe = (): boolean => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  };

  const handleSignIn = async (forceRedirect = false) => {
    setAuthError(null);
    const inIframe = isEmbeddedInIframe();
    if (forceRedirect && !inIframe) {
      await signInWithRedirect(auth, googleProvider);
      return;
    }
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (
        !inIframe &&
        (code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment' ||
          code === 'auth/cancelled-popup-request')
      ) {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      setAuthError(formatAuthError(err));
    }
  };

  const handleSwitchAccount = async () => {
    setAuthError(null);
    const inIframe = isEmbeddedInIframe();
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (
        !inIframe &&
        (code === 'auth/popup-blocked' ||
          code === 'auth/operation-not-supported-in-this-environment' ||
          code === 'auth/cancelled-popup-request')
      ) {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      setAuthError(formatAuthError(err));
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newTeamName.trim() || creatingTeam) return;
    setCreatingTeam(true);
    try {
      const created = await createTeamGroup(
        user.uid,
        newTeamName.trim(),
        newTeamDesc.trim(),
        newTeamSeedShifts
      );
      const [shifts, members, weeks, weekEntries] = await Promise.all([
        fetchShiftTypes(user.uid, created.id),
        fetchTeamMembers(user.uid, created.id),
        fetchWeeklySchedules(user.uid, created.id),
        fetchWeekEntries(user.uid, activeWeekId, created.id),
      ]);
      setTeams((prev) => [...prev, created]);
      setWorkspacesByTeam((prev) => ({
        ...prev,
        [created.id]: {
          team: created,
          shiftTypes: shifts,
          teamMembers: members,
          schedules: weeks,
          entries: weekEntries,
        },
      }));
      setActiveTeamId(created.id);
      setPlanningViewMode('all');
      setShowNewTeamForm(false);
      setNewTeamName('');
      setNewTeamDesc('');
      queuePublicSync({ full: true });
    } finally {
      setCreatingTeam(false);
    }
  };

  const handleRenameTeam = async (teamId: string, newName: string) => {
    if (!user || !profile) return;
    const targetTeam = teams.find((t) => t.id === teamId);
    const clean = newName.trim() || targetTeam?.name || 'Equipo';
    await renameTeamGroup(
      user.uid,
      teamId,
      profile.displayName,
      clean,
      targetTeam?.description || ''
    );
    if (teamId === DEFAULT_TEAM_ID) {
      setProfile((prev) => (prev ? { ...prev, teamTitle: clean } : prev));
    }
    setTeams((prev) => prev.map((t) => (t.id === teamId ? { ...t, name: clean } : t)));
    updateTeamWorkspace(teamId, (ws) => ({
      ...ws,
      team: { ...ws.team, name: clean },
    }));
    setEditingTeamId(null);
    setEditingHeaderTeamId(null);
    queuePublicSync({ full: true });
  };

  const handleDeleteTeam = async (teamId: string) => {
    if (!user || teamId === DEFAULT_TEAM_ID) return;
    await deleteTeamGroup(user.uid, teamId);
    const remaining = teams.filter((t) => t.id !== teamId);
    setTeams(remaining);
    setWorkspacesByTeam((prev) => {
      const next = { ...prev };
      delete next[teamId];
      return next;
    });
    if (activeTeamId === teamId) {
      setActiveTeamId(remaining[0]?.id ?? DEFAULT_TEAM_ID);
    }
    setConfirmDeleteTeamId(null);
    queuePublicSync({ full: true });
  };

  const getAppBaseUrl = () => {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    return url;
  };

  const handleCopyShareLink = async () => {
    await navigator.clipboard.writeText(getAppBaseUrl().toString());
    setCopiedShareLink(true);
    setTimeout(() => setCopiedShareLink(false), 2500);
  };

  const handleCopyWorkerLink = async () => {
    const url = getAppBaseUrl();
    url.searchParams.set('modo', 'trabajador');
    await navigator.clipboard.writeText(url.toString());
    setCopiedWorkerLink(true);
    setTimeout(() => setCopiedWorkerLink(false), 2500);
  };

  const handleConfirmRestoreGranMeliaSeed = async () => {
    if (!user || !isAdminUser || importingSeed) return;
    setShowRestoreSeedConfirm(false);
    setImportingSeed(true);
    setAuthError(null);
    setSeedBannerMsg(
      'Restaurando cuadrante original de Hotel Gran Meliá Don Pepe (Servicio Técnico y Piscineros)...'
    );
    try {
      await replaceWorkspaceWithGranMeliaSeed(
        user.uid,
        user.displayName || 'Administrador'
      );
      setMonthEntriesByTeam({});
      await loadWorkspaceData(user.uid, user, activeWeekId);
      setSeedBannerMsg('Cuadrante original restaurado y publicado para trabajadores.');
      window.setTimeout(() => setSeedBannerMsg(null), 5000);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'No se pudo restaurar el cuadrante original.'
      );
    } finally {
      setImportingSeed(false);
    }
  };

  const formatTeamScheduleText = (teamId: string): string => {
    const ws = workspacesByTeam[teamId];
    if (!ws) return '';
    const sched = ws.schedules.find((s) => s.id === activeWeekId);
    const shifts = applyShiftOverrides(
      [...ws.shiftTypes].filter((s) => s.active).sort((a, b) => a.sortOrder - b.sortOrder),
      sched?.shiftOverrides
    );
    const shiftById = new Map(shifts.map((s) => [s.id, s]));
    const activeMembers = sortTeamMembers(ws.teamMembers).filter((m) => m.active);
    const lines: string[] = [`${ws.team.name} — ${activeWeekLabel}`];
    for (const member of activeMembers) {
      const dayTokens = DAYS_META.map((d, idx) => {
        const dayEntries = ws.entries.filter(
          (e) => e.memberId === member.id && e.dayIndex === idx
        );
        const codeText =
          dayEntries.length > 0
            ? dayEntries.map((e) => shiftById.get(e.shiftTypeId)?.code ?? '?').join('/')
            : '—';
        return `${d.short}: ${codeText}`;
      });
      const roleSuffix = member.role.trim() ? ` (${member.role.trim()})` : '';
      lines.push(`  ${member.name}${roleSuffix}: ${dayTokens.join(' · ')}`);
    }
    if (activeMembers.length === 0) {
      lines.push('  Sin personas configuradas todavía.');
    }
    return lines.join('\n');
  };

  const handleCopyPlanningText = async (scopeTeamId: string | 'all') => {
    const text =
      scopeTeamId === 'all'
        ? teams.map((t) => formatTeamScheduleText(t.id)).join('\n\n')
        : formatTeamScheduleText(scopeTeamId);
    await navigator.clipboard.writeText(text);
    setCopiedPlanningKey(scopeTeamId);
    setTimeout(() => setCopiedPlanningKey(null), 2500);
  };

  // --- Team-scoped Entry & Schedule Handlers ---
  const handleMoveEntry = async (
    teamId: string,
    entryId: string,
    targetDayIndex: number,
    targetShiftId: string,
    targetMember?: TeamMember
  ) => {
    if (!user) return;
    updateTeamWorkspace(teamId, (ws) => ({
      ...ws,
      entries: ws.entries.map((e) =>
        e.id === entryId
          ? {
              ...e,
              dayIndex: targetDayIndex,
              shiftTypeId: targetShiftId,
              ...(targetMember
                ? { memberId: targetMember.id, memberName: targetMember.name }
                : {}),
            }
          : e
      ),
    }));
    await moveScheduleEntry(
      user.uid,
      activeWeekId,
      entryId,
      targetDayIndex,
      targetShiftId,
      teamId,
      targetMember ? { id: targetMember.id, name: targetMember.name } : undefined
    );
    queuePublicSync({ teamId, weekId: activeWeekId });
  };

  const handleSetMemberDayShift = async (
    teamId: string,
    dayIndex: number,
    shiftTypeId: string,
    member: TeamMember
  ) => {
    if (!user) return;
    const ws = workspacesByTeam[teamId];
    const existingForCell = (ws?.entries ?? []).filter(
      (e) => e.memberId === member.id && e.dayIndex === dayIndex
    );

    if (existingForCell.length === 1) {
      if (existingForCell[0].shiftTypeId === shiftTypeId) return;
      await handleMoveEntry(teamId, existingForCell[0].id, dayIndex, shiftTypeId);
      return;
    }

    for (const old of existingForCell) {
      await deleteScheduleEntry(user.uid, activeWeekId, old.id, teamId);
    }

    const created = await addSingleEntry(user.uid, {
      teamId,
      weekId: activeWeekId,
      weekStart,
      label: activeWeekLabel,
      dayIndex,
      shiftTypeId,
      memberId: member.id,
      memberName: member.name,
    });
    const needRefreshSched = !ws?.schedules.some((s) => s.id === activeWeekId);
    const refreshed = needRefreshSched ? await fetchWeeklySchedules(user.uid, teamId) : null;

    const existingIds = new Set(existingForCell.map((e) => e.id));
    updateTeamWorkspace(teamId, (prev) => ({
      ...prev,
      entries: [...prev.entries.filter((e) => !existingIds.has(e.id)), created],
      schedules: refreshed ?? prev.schedules,
    }));
    queuePublicSync({ teamId, weekId: activeWeekId });
  };

  const handleDeleteEntry = async (teamId: string, entryId: string) => {
    if (!user) return;
    updateTeamWorkspace(teamId, (ws) => ({
      ...ws,
      entries: ws.entries.filter((e) => e.id !== entryId),
    }));
    await deleteScheduleEntry(user.uid, activeWeekId, entryId, teamId);
    queuePublicSync({ teamId, weekId: activeWeekId });
  };

  const handleQuickAddMember = async (
    teamId: string,
    name: string,
    role = ''
  ): Promise<TeamMember> => {
    if (!user) throw new Error('Sesión no iniciada');
    const ws = workspacesByTeam[teamId];
    const allowedShiftIds = (ws?.shiftTypes ?? [])
      .filter((s) => s.active && !isAbsenceOrOffShift(s))
      .map((s) => s.id);
    const maxSort = (ws?.teamMembers ?? []).reduce(
      (mx, m, i) => Math.max(mx, typeof m.sortOrder === 'number' ? m.sortOrder : i),
      -1
    );
    const saved = await saveTeamMember(
      user.uid,
      {
        id: `persona_${Date.now()}`,
        name: name.trim(),
        role: role.trim().slice(0, 60),
        allowedShiftIds,
        preferredShiftIds: [],
        unavailableDays: [],
        maxWeeklyShifts: 5,
        notes: '',
        sortOrder: Math.min(10000, maxSort + 1),
        active: true,
      },
      true,
      teamId
    );
    updateTeamWorkspace(teamId, (prev) => ({
      ...prev,
      teamMembers: sortTeamMembers([...prev.teamMembers, saved]),
    }));
    queuePublicSync({ full: true });
    return saved;
  };

  const handleReorderMembers = async (teamId: string, orderedIds: string[]) => {
    if (!user) return;
    const ws = workspacesByTeam[teamId];
    if (!ws) return;
    const rank = new Map<string, number>();
    orderedIds.forEach((id, idx) => rank.set(id, idx));
    let tail = orderedIds.length;
    const updatedMembers = sortTeamMembers(
      ws.teamMembers.map((m) => {
        const idx = rank.get(m.id);
        return {
          ...m,
          sortOrder: idx !== undefined ? idx : tail++,
        };
      })
    );
    updateTeamWorkspace(teamId, (prev) => ({
      ...prev,
      teamMembers: updatedMembers,
    }));
    await reorderTeamMembers(
      user.uid,
      updatedMembers.map((m) => m.id),
      teamId
    );
    queuePublicSync({ full: true });
  };

  const handleQuickAddShift = async (
    teamId: string,
    params: {
      name: string;
      code: string;
      color: string;
      isAbsence: boolean;
      startTime: string;
      endTime: string;
      hasNightHours?: boolean;
    }
  ): Promise<ShiftType> => {
    if (!user) throw new Error('Sesión no iniciada');
    const ws = workspacesByTeam[teamId];
    const maxOrder = (ws?.shiftTypes ?? []).reduce((m, s) => Math.max(m, s.sortOrder), 0);
    const prefix = params.isAbsence ? 'estado_' : 'turno_';
    const hasNight = !params.isAbsence && Boolean(params.hasNightHours);
    const startTime = params.isAbsence ? '00:00' : params.startTime;
    const endTime = params.isAbsence ? '00:00' : params.endTime;
    const saved = await saveShiftType(
      user.uid,
      {
        id: `${prefix}${Date.now()}`,
        name: params.name.trim(),
        code: params.code.trim().toUpperCase(),
        startTime,
        endTime,
        color: params.color,
        minStaff: params.isAbsence ? 0 : 1,
        maxStaff: params.isAbsence ? 50 : 4,
        sortOrder: maxOrder + 1,
        active: true,
        hasNightHours: hasNight,
        nightStartTime: hasNight ? '22:00' : '00:00',
        nightEndTime: hasNight ? '06:00' : '00:00',
        nightHours: hasNight ? computeNightOverlapHours(startTime, endTime, '22:00', '06:00') : 0,
      },
      true,
      teamId
    );
    updateTeamWorkspace(teamId, (prev) => ({
      ...prev,
      shiftTypes: [...prev.shiftTypes, saved].sort((a, b) => a.sortOrder - b.sortOrder),
    }));
    queuePublicSync({ full: true });
    return saved;
  };

  const handleSetMemberDayInSpecificWeek = async (
    teamId: string,
    targetWeekStart: string,
    targetWeekLabel: string,
    dayIndex: number,
    shiftTypeId: string,
    member: TeamMember
  ) => {
    if (!user) return;
    const wId = getWeekIdFromMonday(targetWeekStart);
    const monthWeekEntries = monthEntriesByTeam[teamId]?.[wId] ?? [];
    const existingForCell = monthWeekEntries.filter(
      (e) => e.memberId === member.id && e.dayIndex === dayIndex
    );

    if (existingForCell.length === 1) {
      if (existingForCell[0].shiftTypeId === shiftTypeId) return;
      const targetId = existingForCell[0].id;
      setMonthEntriesByTeam((prev) => {
        const teamMap = prev[teamId] ?? {};
        return {
          ...prev,
          [teamId]: {
            ...teamMap,
            [wId]: (teamMap[wId] ?? []).map((e) =>
              e.id === targetId ? { ...e, shiftTypeId } : e
            ),
          },
        };
      });
      if (wId === activeWeekId) {
        updateTeamWorkspace(teamId, (ws) => ({
          ...ws,
          entries: ws.entries.map((e) => (e.id === targetId ? { ...e, shiftTypeId } : e)),
        }));
      }
      await moveScheduleEntry(user.uid, wId, targetId, dayIndex, shiftTypeId, teamId);
      queuePublicSync({ teamId, weekId: wId });
      return;
    }

    for (const old of existingForCell) {
      await deleteScheduleEntry(user.uid, wId, old.id, teamId);
    }

    const created = await addSingleEntry(user.uid, {
      teamId,
      weekId: wId,
      weekStart: targetWeekStart,
      label: targetWeekLabel,
      dayIndex,
      shiftTypeId,
      memberId: member.id,
      memberName: member.name,
    });
    const oldIds = new Set(existingForCell.map((e) => e.id));
    setMonthEntriesByTeam((prev) => {
      const teamMap = prev[teamId] ?? {};
      const existingList = (teamMap[wId] ?? []).filter((e) => !oldIds.has(e.id));
      return {
        ...prev,
        [teamId]: {
          ...teamMap,
          [wId]: [...existingList, created],
        },
      };
    });
    const ws = workspacesByTeam[teamId];
    const needRefreshSched = !ws?.schedules.some((s) => s.id === wId);
    const refreshed = needRefreshSched ? await fetchWeeklySchedules(user.uid, teamId) : null;
    updateTeamWorkspace(teamId, (prev) => ({
      ...prev,
      entries:
        wId === activeWeekId
          ? [...prev.entries.filter((e) => !oldIds.has(e.id)), created]
          : prev.entries,
      schedules: refreshed ?? prev.schedules,
    }));
    queuePublicSync({ teamId, weekId: wId });
  };

  const handleLoadWeeksForTeam = useCallback(
    async (teamId: string, weekIds: string[]): Promise<Record<string, ScheduleEntry[]>> => {
      if (!user || weekIds.length === 0) return {};
      const existing = monthEntriesByTeam[teamId] ?? {};
      const missing = weekIds.filter((wId) => existing[wId] === undefined);
      if (missing.length === 0) return existing;

      const pairs = await Promise.all(
        missing.map(async (wId) => [wId, await fetchWeekEntries(user.uid, wId, teamId)] as const)
      );
      const fetched = Object.fromEntries(pairs);
      setMonthEntriesByTeam((prev) => ({
        ...prev,
        [teamId]: {
          ...(prev[teamId] ?? {}),
          ...fetched,
        },
      }));
      return { ...existing, ...fetched };
    },
    [user, monthEntriesByTeam]
  );

  const handleOpenMemberStats = (teamId: string, memberId?: string) => {
    const ws = workspacesByTeam[teamId];
    const fallbackId = memberId || ws?.teamMembers[0]?.id || '';
    setStatsModalState({ teamId, memberId: fallbackId });
  };

  const handleOpenVacationModal = (teamId: string, memberId?: string) => {
    if (!user || (workerMode && !isAdminUser)) return;
    setVacationModalState({ teamId, memberId });
  };

  const handleApplyDateRange = async (params: {
    teamId: string;
    member: TeamMember;
    shiftType: ShiftType;
    startDate: string;
    endDate: string;
    replaceExisting: boolean;
    note: string;
  }) => {
    if (!user) return;
    const { teamId, member, shiftType, startDate, endDate, replaceExisting, note } = params;
    const result = await applyDateRangeEntries(user.uid, {
      teamId,
      member,
      shiftTypeId: shiftType.id,
      startDate,
      endDate,
      replaceExisting,
      note,
    });

    if (result.updatedSchedules.length > 0 || result.updatedEntriesByWeekId[activeWeekId]) {
      updateTeamWorkspace(teamId, (ws) => {
        const existingSchedIds = new Set(ws.schedules.map((s) => s.id));
        const addedScheds = result.updatedSchedules.filter((s) => !existingSchedIds.has(s.id));
        const nextSchedules =
          addedScheds.length > 0
            ? [...addedScheds, ...ws.schedules].sort((a, b) =>
                b.weekStart.localeCompare(a.weekStart)
              )
            : ws.schedules;
        return {
          ...ws,
          schedules: nextSchedules,
          entries: result.updatedEntriesByWeekId[activeWeekId] ?? ws.entries,
        };
      });
    }

    setMonthEntriesByTeam((prev) => ({
      ...prev,
      [teamId]: {
        ...(prev[teamId] ?? {}),
        ...result.updatedEntriesByWeekId,
      },
    }));

    queuePublicSync({ full: true });
    setSeedBannerMsg(
      `Marcados ${result.appliedCount} días como ${shiftType.name} (${shiftType.code}) para ${member.name}${
        result.skippedCount > 0 ? ` (${result.skippedCount} respetados sin sobrescribir)` : ''
      }.`
    );
    window.setTimeout(() => setSeedBannerMsg(null), 5000);
  };

  const handleClearDateRange = async (params: {
    teamId: string;
    member: TeamMember;
    startDate: string;
    endDate: string;
  }) => {
    if (!user) return;
    const { teamId, member, startDate, endDate } = params;
    const result = await clearDateRangeEntriesForMember(user.uid, {
      teamId,
      memberId: member.id,
      startDate,
      endDate,
    });

    if (result.updatedEntriesByWeekId[activeWeekId]) {
      updateTeamWorkspace(teamId, (ws) => ({
        ...ws,
        entries: result.updatedEntriesByWeekId[activeWeekId],
      }));
    }

    if (Object.keys(result.updatedEntriesByWeekId).length > 0) {
      setMonthEntriesByTeam((prev) => ({
        ...prev,
        [teamId]: {
          ...(prev[teamId] ?? {}),
          ...result.updatedEntriesByWeekId,
        },
      }));
    }

    queuePublicSync({ full: true });
    setSeedBannerMsg(
      `Eliminadas ${result.deletedCount} marcas de ${member.name} en el rango seleccionado.`
    );
    window.setTimeout(() => setSeedBannerMsg(null), 5000);
  };

  const handleDeleteEntryFromSpecificWeek = async (
    teamId: string,
    targetWeekId: string,
    entryId: string
  ) => {
    if (!user) return;
    setMonthEntriesByTeam((prev) => {
      const teamMap = prev[teamId] ?? {};
      const existingList = teamMap[targetWeekId] ?? [];
      return {
        ...prev,
        [teamId]: {
          ...teamMap,
          [targetWeekId]: existingList.filter((e) => e.id !== entryId),
        },
      };
    });
    if (targetWeekId === activeWeekId) {
      updateTeamWorkspace(teamId, (ws) => ({
        ...ws,
        entries: ws.entries.filter((e) => e.id !== entryId),
      }));
    }
    await deleteScheduleEntry(user.uid, targetWeekId, entryId, teamId);
    queuePublicSync({ teamId, weekId: targetWeekId });
  };

  const handleSelectWeekStart = (nextMondayIso: string) => {
    setWeekStart(nextMondayIso);
    const dt = parseIsoDate(nextMondayIso);
    setMonthYear({ year: dt.getFullYear(), month: dt.getMonth() });
  };

  const openPdfModal = (scope?: 'semana' | 'mes', teamIds?: string[]) => {
    setPdfModalScope(scope ?? (calendarScope === 'mes' ? 'mes' : 'semana'));
    setPdfModalTeamIds(teamIds && teamIds.length > 0 ? teamIds : null);
    setShowPdfModal(true);
  };

  const handleGenerateMonthPdfFromModal = async ({
    teamIds,
    paperFormat,
    scaleMode,
    selectedShiftKeys,
    includeLegend,
  }: {
    teamIds: string[];
    paperFormat: PdfPaperFormat;
    scaleMode: PdfScaleMode;
    selectedShiftKeys: string[];
    includeLegend: boolean;
  }) => {
    const targetTeams = teams.filter((t) => teamIds.includes(t.id));
    if (targetTeams.length === 0) return;

    const pages = await Promise.all(
      targetTeams.map(async (team) => {
        const ws = workspacesByTeam[team.id] ?? createEmptyWorkspace(team);
        const existingEntries = monthEntriesByTeam[team.id] ?? {};
        const selectedBaseShifts = [...ws.shiftTypes]
          .filter((s) => s.active && selectedShiftKeys.includes(`${team.id}::${s.id}`))
          .sort((a, b) => a.sortOrder - b.sortOrder);

        const weeks = await Promise.all(
          monthRows.map(async (row) => {
            const sched = ws.schedules.find((s) => s.id === row.weekId);
            let weekEntries = existingEntries[row.weekId];
            if (!weekEntries && user && !(workerMode && !isAdminUser)) {
              try {
                weekEntries = await fetchWeekEntries(user.uid, row.weekId, team.id);
              } catch {
                weekEntries = [];
              }
            }
            const effectiveShifts = applyShiftOverrides(ws.shiftTypes, sched?.shiftOverrides);
            return {
              row,
              shiftTypes: effectiveShifts,
              entries: weekEntries ?? [],
            };
          })
        );

        return {
          teamName: team.name,
          monthLabel,
          teamMembers: ws.teamMembers,
          baseShiftTypes: ws.shiftTypes,
          selectedShiftTypes: selectedBaseShifts,
          weeks,
        };
      })
    );

    generateMonthlySchedulePdf(pages, { paperFormat, scaleMode, includeLegend });
  };

  const handleSaveWeekOverrides = async (
    teamId: string,
    overrides: Record<string, ShiftTimeOverride>
  ) => {
    if (!user) return;
    const savedSched = await saveWeekShiftOverrides(user.uid, {
      teamId,
      weekId: activeWeekId,
      weekStart,
      label: activeWeekLabel,
      shiftOverrides: overrides,
    });
    updateTeamWorkspace(teamId, (ws) => {
      const without = ws.schedules.filter((s) => s.id !== savedSched.id);
      return {
        ...ws,
        schedules: [savedSched, ...without].sort((a, b) =>
          b.weekStart.localeCompare(a.weekStart)
        ),
      };
    });
    queuePublicSync({ teamId, weekId: activeWeekId });
  };

  const handleApplyBaseShiftTimes = async (
    teamId: string,
    times: Record<string, ShiftTimeOverride>
  ) => {
    if (!user) return;
    const ws = workspacesByTeam[teamId];
    if (!ws) return;
    const updatedShifts: ShiftType[] = [];
    for (const s of ws.shiftTypes) {
      const ov = times[s.id];
      if (ov && (ov.startTime !== s.startTime || ov.endTime !== s.endTime)) {
        const isFixedNight =
          s.hasNightHours && s.nightStartTime === '00:00' && s.nightEndTime === '00:00';
        const nextNightHours = !s.hasNightHours
          ? 0
          : isFixedNight
          ? s.nightHours ?? 0
          : computeNightOverlapHours(
              ov.startTime,
              ov.endTime,
              s.nightStartTime || '22:00',
              s.nightEndTime || '06:00'
            );
        const saved = await saveShiftType(
          user.uid,
          {
            id: s.id,
            name: s.name,
            code: s.code,
            startTime: ov.startTime,
            endTime: ov.endTime,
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
          false,
          teamId
        );
        updatedShifts.push(saved);
      } else {
        updatedShifts.push(s);
      }
    }

    // Clear per-week overrides on this week since base schedule now reflects them
    const existingSched = ws.schedules.find((s) => s.id === activeWeekId);
    const clearedSched = existingSched?.shiftOverrides
      ? await saveWeekShiftOverrides(user.uid, {
          teamId,
          weekId: activeWeekId,
          weekStart,
          label: activeWeekLabel,
          shiftOverrides: {},
        })
      : null;

    updateTeamWorkspace(teamId, (prev) => ({
      ...prev,
      shiftTypes: updatedShifts.sort((a, b) => a.sortOrder - b.sortOrder),
      schedules: clearedSched
        ? [clearedSched, ...prev.schedules.filter((s) => s.id !== clearedSched.id)].sort((a, b) =>
            b.weekStart.localeCompare(a.weekStart)
          )
        : prev.schedules,
    }));
    queuePublicSync({ full: true });
  };

  const handleSaveMember = async (member: Omit<TeamMember, 'ownerId'>, isNew: boolean) => {
    if (!user || !activeTeam) return;
    const ws = workspacesByTeam[activeTeam.id];
    const maxSort = (ws?.teamMembers ?? []).reduce(
      (mx, m, i) => Math.max(mx, typeof m.sortOrder === 'number' ? m.sortOrder : i),
      -1
    );
    const withOrder: Omit<TeamMember, 'ownerId'> =
      isNew && typeof member.sortOrder !== 'number'
        ? { ...member, sortOrder: Math.min(10000, maxSort + 1) }
        : member;
    const saved = await saveTeamMember(user.uid, withOrder, isNew, activeTeam.id);
    updateTeamWorkspace(activeTeam.id, (prev) => {
      const next = isNew
        ? [...prev.teamMembers, saved]
        : prev.teamMembers.map((m) => (m.id === saved.id ? saved : m));
      return {
        ...prev,
        teamMembers: sortTeamMembers(next),
      };
    });
    queuePublicSync({ full: true });
  };

  const handleDeleteMember = async (memberId: string) => {
    if (!user || !activeTeam) return;
    await removeTeamMember(user.uid, memberId, activeTeam.id);
    updateTeamWorkspace(activeTeam.id, (ws) => ({
      ...ws,
      teamMembers: ws.teamMembers.filter((m) => m.id !== memberId),
    }));
    queuePublicSync({ full: true });
  };

  const handleSaveShift = async (shift: Omit<ShiftType, 'ownerId'>, isNew: boolean) => {
    if (!user || !activeTeam) return;
    const saved = await saveShiftType(user.uid, shift, isNew, activeTeam.id);
    updateTeamWorkspace(activeTeam.id, (ws) => {
      const next = isNew
        ? [...ws.shiftTypes, saved]
        : ws.shiftTypes.map((s) => (s.id === saved.id ? saved : s));
      return {
        ...ws,
        shiftTypes: next.sort((a, b) => a.sortOrder - b.sortOrder),
      };
    });
    queuePublicSync({ full: true });
  };

  const handleDeleteShift = async (shiftId: string) => {
    if (!user || !activeTeam) return;
    await removeShiftType(user.uid, shiftId, activeTeam.id);
    updateTeamWorkspace(activeTeam.id, (ws) => ({
      ...ws,
      shiftTypes: ws.shiftTypes.filter((s) => s.id !== shiftId),
    }));
    queuePublicSync({ full: true });
  };

  const handleRestoreDefaults = async () => {
    if (!user || !activeTeam) return;
    const restored = await restoreDefaultShifts(user.uid, activeTeam.id);
    updateTeamWorkspace(activeTeam.id, (ws) => ({ ...ws, shiftTypes: restored }));
    queuePublicSync({ full: true });
  };

  const handleToggleScheduleStatus = async (
    teamId: string,
    weekId: string,
    nextStatus: 'draft' | 'published'
  ) => {
    if (!user) return;
    await updateScheduleStatus(user.uid, weekId, nextStatus, teamId);
    updateTeamWorkspace(teamId, (ws) => ({
      ...ws,
      schedules: ws.schedules.map((s) => (s.id === weekId ? { ...s, status: nextStatus } : s)),
    }));
    queuePublicSync({ teamId, weekId });
  };

  const handleDeleteWeek = async (teamId: string, weekId: string) => {
    if (!user) return;
    await deleteWeeklySchedule(user.uid, weekId, teamId);
    updateTeamWorkspace(teamId, (ws) => ({
      ...ws,
      schedules: ws.schedules.filter((s) => s.id !== weekId),
      entries: weekId === activeWeekId ? [] : ws.entries,
    }));
    queuePublicSync({ full: true });
  };

  const handleOpenClearModal = async (teamId: string, scope: 'semana' | 'mes') => {
    if (!user) return;
    if (scope === 'semana') {
      const count = workspacesByTeam[teamId]?.entries.length ?? 0;
      setClearModalState({
        teamId,
        scope: 'semana',
        entryCount: count,
        loadingCount: false,
        clearing: false,
        errorMsg: null,
      });
      return;
    }

    setClearModalState({
      teamId,
      scope: 'mes',
      entryCount: 0,
      loadingCount: true,
      clearing: false,
      errorMsg: null,
    });
    try {
      const loaded = await handleLoadWeeksForTeam(
        teamId,
        monthRows.map((r) => r.weekId)
      );
      let count = 0;
      for (const row of monthRows) {
        const inMonthDays = new Set(row.dates.filter((d) => d.inMonth).map((d) => d.dayIndex));
        const list = loaded[row.weekId] ?? [];
        count += list.filter((e) => inMonthDays.has(e.dayIndex)).length;
      }
      setClearModalState((prev) =>
        prev && prev.teamId === teamId && prev.scope === 'mes'
          ? { ...prev, entryCount: count, loadingCount: false }
          : prev
      );
    } catch (err) {
      setClearModalState((prev) =>
        prev
          ? {
              ...prev,
              loadingCount: false,
              errorMsg:
                err instanceof Error ? err.message : 'No se pudieron calcular los turnos del mes.',
            }
          : prev
      );
    }
  };

  const handleConfirmClearModal = async () => {
    if (!user || !clearModalState || clearModalState.clearing) return;
    const { teamId, scope } = clearModalState;
    setClearModalState((prev) => (prev ? { ...prev, clearing: true, errorMsg: null } : prev));
    try {
      if (scope === 'semana') {
        const res = await clearWeekEntries(user.uid, activeWeekId, teamId);
        updateTeamWorkspace(teamId, (ws) => ({
          ...ws,
          entries: [],
          schedules: res.scheduleDeleted
            ? ws.schedules.filter((s) => s.id !== activeWeekId)
            : ws.schedules.map((s) => (s.id === activeWeekId ? { ...s, summary: '' } : s)),
        }));
        setMonthEntriesByTeam((prev) => {
          if (!prev[teamId]) return prev;
          return {
            ...prev,
            [teamId]: {
              ...prev[teamId],
              [activeWeekId]: [],
            },
          };
        });
      } else {
        const weeksPayload = monthRows.map((row) => ({
          weekId: row.weekId,
          inMonthDayIndices: row.dates.filter((d) => d.inMonth).map((d) => d.dayIndex),
        }));
        const res = await clearMonthEntries(user.uid, teamId, weeksPayload);
        const deletedSchedSet = new Set(res.deletedScheduleWeekIds);
        const clearedSummarySet = new Set(res.clearedSummaryWeekIds);
        const deletedActiveIds = new Set(res.deletedByWeekId[activeWeekId] ?? []);

        setMonthEntriesByTeam((prev) => {
          const teamMap = { ...(prev[teamId] ?? {}) };
          for (const [wId, ids] of Object.entries(res.deletedByWeekId)) {
            const delSet = new Set(ids);
            teamMap[wId] = (teamMap[wId] ?? []).filter((e) => !delSet.has(e.id));
          }
          return { ...prev, [teamId]: teamMap };
        });

        updateTeamWorkspace(teamId, (ws) => ({
          ...ws,
          entries:
            deletedActiveIds.size > 0
              ? ws.entries.filter((e) => !deletedActiveIds.has(e.id))
              : ws.entries,
          schedules: ws.schedules
            .filter((s) => !deletedSchedSet.has(s.id))
            .map((s) => (clearedSummarySet.has(s.id) ? { ...s, summary: '' } : s)),
        }));
      }
      setClearModalState(null);
      queuePublicSync({ full: true });
    } catch (err) {
      setClearModalState((prev) =>
        prev
          ? {
              ...prev,
              clearing: false,
              errorMsg: err instanceof Error ? err.message : 'No se pudo vaciar el cuadrante.',
            }
          : prev
      );
    }
  };

  const handleLoadPreviousWeeks = async (teamId: string): Promise<PreviousWeekContext[]> => {
    if (!user) return [];
    const ws = workspacesByTeam[teamId];
    if (!ws) return [];
    const prior = ws.schedules
      .filter((s) => s.weekStart < weekStart)
      .sort((a, b) => b.weekStart.localeCompare(a.weekStart))
      .slice(0, 3)
      .reverse();

    const shiftNameMap = new Map(ws.shiftTypes.map((s) => [s.id, s.name]));
    const result: PreviousWeekContext[] = [];
    for (const sched of prior) {
      const weekEntries = await fetchWeekEntries(user.uid, sched.id, teamId);
      result.push({
        weekStart: sched.weekStart,
        label: sched.label,
        instructions: sched.instructions,
        entries: weekEntries.map((e) => ({
          dayIndex: e.dayIndex,
          dayKey: DAYS_META[e.dayIndex]?.key || 'lun',
          shiftName: shiftNameMap.get(e.shiftTypeId) || e.shiftTypeId,
          memberName: e.memberName,
        })),
      });
    }
    return result;
  };

  const handleApplyGeneratedSchedule = async (
    teamId: string,
    result: {
      instructions: string;
      summary: string;
      assignments: Array<{
        dayIndex: number;
        shiftTypeId: string;
        memberId: string;
        memberName: string;
        note: string;
      }>;
    },
    targetWeekStart?: string
  ) => {
    if (!user) return;
    const effectiveStart = targetWeekStart || weekStart;
    const effectiveWeekId = getWeekIdFromMonday(effectiveStart);
    const effectiveLabel = formatWeekLabel(effectiveStart);
    const ws = workspacesByTeam[teamId];
    const existingSched = ws?.schedules.find((s) => s.id === effectiveWeekId);

    const saved = await saveFullWeekSchedule(user.uid, {
      teamId,
      weekId: effectiveWeekId,
      weekStart: effectiveStart,
      label: effectiveLabel,
      instructions: result.instructions,
      summary: result.summary,
      ...(existingSched?.shiftOverrides ? { shiftOverrides: existingSched.shiftOverrides } : {}),
      assignments: result.assignments,
    });

    updateTeamWorkspace(teamId, (prev) => {
      const nextSchedules = [
        saved.schedule,
        ...prev.schedules.filter((s) => s.id !== saved.schedule.id),
      ].sort((a, b) => b.weekStart.localeCompare(a.weekStart));
      return {
        ...prev,
        schedules: nextSchedules,
        entries: effectiveWeekId === activeWeekId ? saved.entries : prev.entries,
      };
    });

    setMonthEntriesByTeam((prev) => {
      if (!prev[teamId]) return prev;
      return {
        ...prev,
        [teamId]: {
          ...prev[teamId],
          [effectiveWeekId]: saved.entries,
        },
      };
    });
    queuePublicSync({ teamId, weekId: effectiveWeekId });
  };

  const workerPersonFilter = useMemo(() => {
    if (workerSelectedMemberKey === 'all') return { teamId: null, memberId: 'all' };
    const idx = workerSelectedMemberKey.indexOf('::');
    if (idx < 0) return { teamId: null, memberId: 'all' };
    return {
      teamId: workerSelectedMemberKey.slice(0, idx),
      memberId: workerSelectedMemberKey.slice(idx + 2),
    };
  }, [workerSelectedMemberKey]);

  const workerPersonOptions = useMemo(() => {
    const list: Array<{ key: string; label: string; teamId: string; memberId: string }> = [];
    for (const t of teams) {
      const ws = workspacesByTeam[t.id];
      if (!ws) continue;
      for (const m of ws.teamMembers) {
        if (!m.active) continue;
        list.push({
          key: `${t.id}::${m.id}`,
          label: teams.length > 1 ? `${m.name} · ${t.name}` : m.name,
          teamId: t.id,
          memberId: m.id,
        });
      }
    }
    return list;
  }, [teams, workspacesByTeam]);

  const teamsToRenderInMap = useMemo(() => {
    if (teams.length <= 1 || planningViewMode === 'single') {
      return activeTeam ? [activeTeam] : [];
    }
    return teams;
  }, [teams, planningViewMode, activeTeam]);

  const workerTeamsToRender = useMemo(() => {
    if (workerPersonFilter.teamId) {
      const matched = teams.find((t) => t.id === workerPersonFilter.teamId);
      if (matched) return [matched];
    }
    return teamsToRenderInMap;
  }, [workerPersonFilter.teamId, teams, teamsToRenderInMap]);

  const renderScheduleNavBar = (compactForWorker = false) => (
    <div className={`bg-white border border-slate-200 rounded-xl shadow-2xs ${compactForWorker ? 'px-3 sm:px-4 py-2.5 sm:py-3 space-y-2' : 'px-4 py-3 space-y-2.5'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Semana / Mes completo Switcher */}
          <div className="flex items-center gap-1 border border-slate-200 rounded-lg p-1 bg-slate-100 text-xs font-medium">
            <button
              type="button"
              onClick={() => setCalendarScope('semana')}
              className={`px-2.5 py-1 rounded-md transition-colors whitespace-nowrap ${
                calendarScope === 'semana'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Semana
            </button>
            <button
              type="button"
              onClick={() => {
                const dt = parseIsoDate(weekStart);
                setMonthYear({ year: dt.getFullYear(), month: dt.getMonth() });
                setCalendarScope('mes');
              }}
              className={`px-2.5 py-1 rounded-md transition-colors whitespace-nowrap ${
                calendarScope === 'mes'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Mes<span className={compactForWorker ? 'hidden sm:inline' : ''}> completo</span>
            </button>
          </div>

          {calendarScope === 'semana' ? (
            <>
              <div className="flex items-center gap-1 border border-slate-200 rounded-lg p-1 bg-slate-50">
                <button
                  type="button"
                  onClick={() => handleSelectWeekStart(addDays(weekStart, -7))}
                  className="p-1.5 rounded-md hover:bg-white text-slate-600 hover:text-slate-900 transition-colors"
                  aria-label="Semana anterior"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="px-2.5 py-1 flex items-center gap-2 text-xs font-semibold text-slate-900 whitespace-nowrap">
                  <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                  <span>{activeWeekLabel}</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleSelectWeekStart(addDays(weekStart, 7))}
                  className="p-1.5 rounded-md hover:bg-white text-slate-600 hover:text-slate-900 transition-colors"
                  aria-label="Semana siguiente"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <label className={`${compactForWorker ? 'hidden sm:flex' : 'flex'} items-center gap-1.5 border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-xs text-slate-600 hover:border-slate-300`}>
                <span className="text-[11px] text-slate-500 whitespace-nowrap">Ir a fecha:</span>
                <input
                  type="date"
                  value={weekStart}
                  onChange={(e) => {
                    if (!e.target.value) return;
                    const picked = new Date(`${e.target.value}T12:00:00`);
                    handleSelectWeekStart(formatIsoDate(getMondayOfDate(picked)));
                  }}
                  className="text-xs font-mono-tabular text-slate-800 focus:outline-none bg-transparent"
                  aria-label="Elegir semana en calendario"
                />
              </label>
            </>
          ) : (
            <>
              <div className="flex items-center gap-1 border border-slate-200 rounded-lg p-1 bg-slate-50">
                <button
                  type="button"
                  onClick={() => setMonthYear((m) => shiftMonth(m.year, m.month, -1))}
                  className="p-1.5 rounded-md hover:bg-white text-slate-600 hover:text-slate-900 transition-colors"
                  aria-label="Mes anterior"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="px-3 py-1 flex items-center gap-2 text-xs font-semibold text-slate-900 whitespace-nowrap">
                  <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                  <span>{monthLabel}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMonthYear((m) => shiftMonth(m.year, m.month, 1))}
                  className="p-1.5 rounded-md hover:bg-white text-slate-600 hover:text-slate-900 transition-colors"
                  aria-label="Mes siguiente"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <label className={`${compactForWorker ? 'hidden sm:flex' : 'flex'} items-center gap-1.5 border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-xs text-slate-600 hover:border-slate-300`}>
                <span className="text-[11px] text-slate-500 whitespace-nowrap">Ir a fecha:</span>
                <input
                  type="date"
                  value={`${monthYear.year}-${String(monthYear.month + 1).padStart(2, '0')}-01`}
                  onChange={(e) => {
                    if (!e.target.value) return;
                    const picked = new Date(`${e.target.value}T12:00:00`);
                    setMonthYear({ year: picked.getFullYear(), month: picked.getMonth() });
                    setWeekStart(formatIsoDate(getMondayOfDate(picked)));
                  }}
                  className="text-xs font-mono-tabular text-slate-800 focus:outline-none bg-transparent"
                  aria-label="Ir a mes en calendario"
                />
              </label>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto">
          {compactForWorker && workerPersonOptions.length > 0 && (
            <select
              value={workerSelectedMemberKey}
              onChange={(e) => {
                const nextKey = e.target.value;
                setWorkerSelectedMemberKey(nextKey);
                if (nextKey !== 'all') {
                  const sep = nextKey.indexOf('::');
                  if (sep > 0) setActiveTeamId(nextKey.slice(0, sep));
                }
              }}
              aria-label="Ver solo una persona"
              className="flex-1 sm:flex-none rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1.5 text-xs font-semibold text-indigo-950 focus:outline-none focus:ring-2 focus:ring-indigo-500 max-w-full sm:max-w-[230px]"
            >
              <option value="all">Todas las personas</option>
              {workerPersonOptions.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>
          )}

          {calendarScope === 'semana' ? (
            <div className={`${compactForWorker ? 'hidden sm:flex' : 'flex'} items-center gap-1 border border-slate-200 rounded-lg p-1 bg-slate-50 text-[11px] font-medium`}>
              {[
                { label: 'Hoy', offset: 0 },
                { label: '+1 sem', offset: 7 },
                { label: '+2 sem', offset: 14 },
                { label: '+3 sem', offset: 21 },
              ].map((opt) => {
                const target = addDays(currentMondayIso, opt.offset);
                const isActive = weekStart === target;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => handleSelectWeekStart(target)}
                    className={`px-2 py-1 rounded transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-white text-indigo-700 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                const now = new Date();
                setMonthYear({ year: now.getFullYear(), month: now.getMonth() });
              }}
              className={`${compactForWorker ? 'hidden sm:inline-flex' : 'inline-flex'} px-2.5 py-1.5 text-[11px] font-medium border border-slate-200 rounded-lg bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap`}
            >
              Mes actual
            </button>
          )}

          {compactForWorker && (
            <div className="hidden sm:flex items-center gap-1 text-[11px] font-medium">
              <button
                type="button"
                onClick={() => {
                  setMonthYear({ year: 2026, month: 11 });
                  setWeekStart('2026-12-21');
                }}
                className="px-2 py-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Dic 2026
              </button>
              <button
                type="button"
                onClick={() => {
                  setMonthYear({ year: 2027, month: 0 });
                  setWeekStart('2027-01-04');
                }}
                className="px-2 py-1 rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Ene 2027
              </button>
            </div>
          )}
        </div>
      </div>

      {calendarScope === 'semana' && (
        <div className="border-t border-slate-100 pt-2 flex items-center gap-2 overflow-x-auto text-[11px]">
          <span className="text-slate-500 font-medium whitespace-nowrap shrink-0">
            Semanas de {monthLabel}:
          </span>
          <div className="flex items-center gap-1.5">
            {monthRows.map((row) => {
              const active = row.weekStart === weekStart;
              return (
                <button
                  key={row.weekId}
                  type="button"
                  onClick={() => handleSelectWeekStart(row.weekStart)}
                  className={`px-2.5 py-1 rounded-md border whitespace-nowrap transition-colors ${
                    active
                      ? 'border-indigo-500 bg-indigo-50 text-indigo-800 font-semibold'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-white hover:text-slate-900'
                  }`}
                >
                  {row.shortRange}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="bg-white border-b border-slate-200 px-3.5 sm:px-6 py-2.5 sm:py-3.5 flex items-center justify-between gap-3 sm:gap-8 sticky top-0 z-30">
        <a
          href="#cuadrante"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('cuadrante');
          }}
          className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 font-display"
        >
          TurnosPro
        </a>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          {user && !workerMode ? (
            (
              [
                { id: 'cuadrante', label: 'Cuadrante' },
                { id: 'equipo', label: 'Equipo' },
                { id: 'turnos', label: 'Turnos' },
                { id: 'historial', label: 'Historial' },
              ] as Array<{ id: ActiveTab; label: string }>
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                  activeTab === item.id
                    ? 'border-indigo-600 text-slate-900 font-semibold'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))
          ) : workerMode ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 bg-slate-100 border border-slate-200 rounded-md px-2.5 py-1">
              <Eye className="w-3.5 h-3.5 text-indigo-600" />
              <span>{workerBoardTitle} · Solo lectura</span>
            </span>
          ) : null}
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
          {user && !workerMode ? (
            <button
              type="button"
              onClick={() =>
                openPdfModal(
                  calendarScope === 'mes' && activeTab === 'cuadrante' ? 'mes' : 'semana'
                )
              }
              className="px-3.5 py-2 text-xs font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition-colors whitespace-nowrap shrink-0 flex items-center gap-2"
            >
              <Printer className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Generar PDF</span>
              <span className="sm:hidden">PDF</span>
            </button>
          ) : workerMode ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setWorkerMode(false);
                  try {
                    const url = new URL(window.location.href);
                    url.searchParams.delete('modo');
                    window.history.replaceState({}, '', url.toString());
                  } catch {}
                }}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                Salir
              </button>
              <button
                type="button"
                onClick={() => void handleSignIn()}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
              >
                <Lock className="w-3 h-3" />
                <span>Admin</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setWorkerMode(true)}
                className="px-3 py-1.5 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 whitespace-nowrap shrink-0 flex items-center gap-1.5"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Ver turnos</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSignIn()}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition-colors whitespace-nowrap shrink-0"
              >
                Acceso admin
              </button>
            </>
          )}
        </div>
      </header>

      {/* Mobile Nav */}
      {user && !workerMode && (
        <div className="md:hidden bg-white border-b border-slate-200 px-4 py-2 flex items-center gap-2 overflow-x-auto">
          {(
            [
              { id: 'cuadrante', label: 'Cuadrante' },
              { id: 'equipo', label: 'Equipo' },
              { id: 'turnos', label: 'Turnos' },
              { id: 'historial', label: 'Historial' },
            ] as Array<{ id: ActiveTab; label: string }>
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                activeTab === item.id
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {/* Main Content */}
      {!authReady ? (
        <main className="flex-1 flex items-center justify-center p-8">
          <div className="text-sm text-slate-500">Conectando con Firebase...</div>
        </main>
      ) : !isAdminUser && workerMode ? (
        <main
          className={`flex-1 w-full mx-auto px-2.5 sm:px-6 py-2.5 sm:py-3 space-y-2.5 sm:space-y-3 ${
            calendarScope === 'mes' ? 'max-w-[1640px]' : 'max-w-[1360px]'
          }`}
        >
          {/* Navigation bar + schedule placed immediately at the very top */}
          {renderScheduleNavBar(true)}

          {workerBoardError && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3">
              <span>{workerBoardError}</span>
              <button
                type="button"
                onClick={() => void handleSignIn(false)}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white font-semibold hover:bg-indigo-700 shrink-0"
              >
                Entrar como administrador
              </button>
            </div>
          )}

          {loadingWorkerBoard && teams.length === 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Cargando cuadrante publicado...
            </div>
          )}

          {calendarScope === 'mes' ? (
            <div className="space-y-6 sm:space-y-8">
              {workerTeamsToRender.map((team) => {
                const ws = workspacesByTeam[team.id] ?? createEmptyWorkspace(team);
                const selectedForTeam =
                  workerPersonFilter.teamId === team.id ? workerPersonFilter.memberId : 'all';
                return (
                  <MonthlyCalendarView
                    key={team.id}
                    teamId={team.id}
                    teamName={team.name}
                    year={monthYear.year}
                    activeMonthIndex0={monthYear.month}
                    monthLabel={monthLabel}
                    monthRows={monthRows}
                    baseShiftTypes={ws.shiftTypes}
                    schedules={ws.schedules}
                    teamMembers={ws.teamMembers}
                    entriesByWeekId={monthEntriesByTeam[team.id] ?? {}}
                    loading={loadingWorkerBoard}
                    readOnly
                    selectedMemberId={selectedForTeam}
                    onSelectedMemberIdChange={(mId) =>
                      setWorkerSelectedMemberKey(mId === 'all' ? 'all' : `${team.id}::${mId}`)
                    }
                    onActiveMonthChange={(y, m) => setMonthYear({ year: y, month: m })}
                    onOpenWeek={(wsMonday) => {
                      handleSelectWeekStart(wsMonday);
                      setCalendarScope('semana');
                    }}
                    onSetMemberDayInWeek={async () => {}}
                    onDeleteEntryFromWeek={async () => {}}
                    onPrintMonthPdf={() => openPdfModal('mes', [team.id])}
                    onSelectMemberStats={(member) => handleOpenMemberStats(team.id, member.id)}
                  />
                );
              })}
            </div>
          ) : (
            <div className="space-y-5 sm:space-y-8">
              {workerTeamsToRender.map((team, idx) => {
                const ws = workspacesByTeam[team.id] ?? createEmptyWorkspace(team);
                const teamSched = ws.schedules.find((s) => s.id === activeWeekId) ?? null;
                const teamEffectiveShifts = applyShiftOverrides(
                  ws.shiftTypes,
                  teamSched?.shiftOverrides
                );
                const selectedForTeam =
                  workerPersonFilter.teamId === team.id ? workerPersonFilter.memberId : 'all';
                return (
                  <section
                    key={team.id}
                    className="space-y-2.5 sm:space-y-3 pt-1 sm:pt-2 border-t first:border-t-0 border-slate-200"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3.5 sm:px-5 py-2 sm:py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="hidden sm:inline text-xs font-mono-tabular text-slate-400">#{idx + 1}</span>
                        <h2 className="text-sm sm:text-base font-bold text-slate-900 font-display">{team.name}</h2>
                        {team.description && (
                          <>
                            <span className="hidden sm:inline text-slate-300">·</span>
                            <span className="hidden sm:inline text-xs text-slate-500">{team.description}</span>
                          </>
                        )}
                        <span className="hidden sm:inline text-slate-300">·</span>
                        <span className="hidden sm:inline text-xs text-slate-500 tabular-nums">
                          {ws.teamMembers.filter((m) => m.active).length} personas
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyPlanningText(team.id)}
                        className="px-2.5 py-1 text-xs font-medium border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 flex items-center gap-1"
                      >
                        <Copy className="w-3 h-3 text-slate-400" />
                        <span>{copiedPlanningKey === team.id ? 'Copiado' : 'Copiar'}</span>
                      </button>
                    </div>

                    <ScheduleGrid
                      teamId={team.id}
                      weekStart={weekStart}
                      shiftTypes={teamEffectiveShifts}
                      teamMembers={ws.teamMembers}
                      entries={ws.entries}
                      loading={loadingWorkerBoard}
                      readOnly
                      selectedMemberId={selectedForTeam}
                      onSelectedMemberIdChange={(mId) =>
                        setWorkerSelectedMemberKey(mId === 'all' ? 'all' : `${team.id}::${mId}`)
                      }
                      onSetMemberDayShift={async () => {}}
                      onMoveEntry={async () => {}}
                      onDeleteEntry={async () => {}}
                      onSelectMemberStats={(member) => handleOpenMemberStats(team.id, member.id)}
                    />
                  </section>
                );
              })}
            </div>
          )}

          {/* Read-Only Worker Info, Teams & Actions Bar below the schedule */}
          <div className="bg-white border border-slate-200 rounded-xl px-5 py-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-800 text-[11px] font-semibold whitespace-nowrap">
                  <Eye className="w-3.5 h-3.5" />
                  <span>Vista trabajador · Solo consulta</span>
                </span>
                {teams.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {teams.map((team) => {
                      const isActive = activeTeam?.id === team.id;
                      const memberCount =
                        workspacesByTeam[team.id]?.teamMembers.filter((m) => m.active).length ?? 0;
                      return (
                        <button
                          key={team.id}
                          type="button"
                          onClick={() => setActiveTeamId(team.id)}
                          className={`px-2.5 py-1 rounded-lg border text-xs flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                            isActive
                              ? 'bg-indigo-50 border-indigo-300 text-indigo-950 font-semibold'
                              : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          <span>{team.name}</span>
                          <span className="text-[11px] font-mono-tabular opacity-65">· {memberCount}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                {teams.length > 1 && (
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
                    <button
                      type="button"
                      onClick={() => setPlanningViewMode('all')}
                      className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap ${
                        planningViewMode === 'all'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Ambos equipos
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlanningViewMode('single')}
                      className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap ${
                        planningViewMode === 'single'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Solo {activeTeam?.name || 'equipo'}
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => handleOpenMemberStats(activeTeamId)}
                  className="px-3 py-1.5 font-medium border border-indigo-200 bg-indigo-50 text-indigo-800 rounded-lg hover:bg-indigo-100 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <BarChart3 className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Conteo</span>
                </button>
                <button
                  type="button"
                  onClick={() => openPdfModal(calendarScope === 'mes' ? 'mes' : 'semana')}
                  className="px-3 py-1.5 font-medium border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5 text-indigo-600" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyPlanningText(
                      teams.length > 1 && planningViewMode === 'all' ? 'all' : activeTeamId
                    )
                  }
                  className="px-3 py-1.5 font-medium border border-slate-200 bg-white text-slate-700 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                  <span>{copiedPlanningKey ? 'Copiado' : 'Copiar'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyWorkerLink()}
                  className="px-3 py-1.5 font-medium border border-slate-200 bg-white text-slate-700 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Share2 className="w-3.5 h-3.5 text-slate-500" />
                  <span>{copiedWorkerLink ? 'Enlace copiado' : 'Compartir'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void loadWorkerBoard(activeWeekId)}
                  className="px-2.5 py-1.5 font-medium border border-slate-200 bg-white text-slate-600 rounded-lg hover:bg-slate-50 flex items-center gap-1 whitespace-nowrap"
                  title="Actualizar turnos"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingWorkerBoard ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>
          </div>
        </main>
      ) : !user ? (
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-xl w-full bg-white border border-slate-200 rounded-xl p-8 space-y-6">
            <div className="space-y-2">
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight font-display">
                Horarios Hotel Gran Meliá Don Pepe
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                Consulta los cuadrantes de <strong>Servicio Técnico</strong> y <strong>Piscineros</strong> sin contraseña en modo solo lectura, o entra con tu cuenta de Google para gestionar los turnos.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="border border-emerald-200 bg-emerald-50/60 rounded-xl p-4 space-y-2.5 flex flex-col justify-between">
                <div className="space-y-1">
                  <div className="font-semibold text-emerald-950 flex items-center gap-1.5 text-sm">
                    <Eye className="w-4 h-4 text-emerald-700" />
                    <span>Trabajadores</span>
                  </div>
                  <p className="text-emerald-900/80 leading-relaxed">
                    Sin contraseña ni registro. Solo lectura para ver semana, mes completo, conteo y PDF.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setWorkerMode(true);
                    try {
                      const url = new URL(window.location.href);
                      url.searchParams.set('modo', 'trabajador');
                      window.history.replaceState({}, '', url.toString());
                    } catch {}
                  }}
                  className="w-full py-2.5 px-3 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg transition-colors"
                >
                  Ver turnos (solo lectura)
                </button>
              </div>

              <div className="border border-indigo-200 bg-indigo-50/50 rounded-xl p-4 space-y-2.5 flex flex-col justify-between">
                <div className="space-y-1">
                  <div className="font-semibold text-indigo-950 flex items-center gap-1.5 text-sm">
                    <Lock className="w-4 h-4 text-indigo-700" />
                    <span>Administrador</span>
                  </div>
                  <p className="text-indigo-900/80 leading-relaxed">
                    Entra con tu cuenta de Google para editar equipos, personas, turnos y publicar cambios.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSignIn(false)}
                  className="w-full py-2.5 px-3 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg transition-colors"
                >
                  Entrar con Google
                </button>
              </div>
            </div>

            {authError && (
              <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2.5">
                {authError}
              </div>
            )}

            {!isEmbeddedInIframe() && (
              <button
                type="button"
                onClick={() => void handleSignIn(true)}
                className="w-full py-2 px-4 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-medium rounded-lg transition-colors"
              >
                ¿No abre Google en el móvil? Entrar por redirección directa
              </button>
            )}
          </div>
        </main>
      ) : (
        <main
          className={`flex-1 w-full mx-auto px-4 sm:px-6 ${
            activeTab === 'cuadrante' ? 'py-3 space-y-3' : 'py-5 space-y-4'
          } ${
            activeTab === 'cuadrante' && calendarScope === 'mes'
              ? 'max-w-[1640px]'
              : 'max-w-[1360px]'
          }`}
        >
          {(importingSeed || seedBannerMsg) && (
            <div className="bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-3 text-xs text-indigo-900 flex items-center gap-2.5">
              <RefreshCw className={`w-4 h-4 text-indigo-600 shrink-0 ${importingSeed ? 'animate-spin' : ''}`} />
              <span>{seedBannerMsg || 'Sincronizando cuadrante original...'}</span>
            </div>
          )}

          {authError && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 text-xs text-rose-800 flex flex-wrap items-center justify-between gap-3">
              <span>{authError}</span>
              <button
                type="button"
                onClick={() => {
                  setAuthError(null);
                  void loadWorkspaceData(user.uid, user, activeWeekId).catch((err) => {
                    setAuthError(
                      err instanceof Error ? err.message : 'Error al recargar los datos.'
                    );
                  });
                }}
                className="px-3 py-1.5 rounded-lg bg-white border border-rose-200 font-semibold text-rose-700 hover:bg-rose-100 shrink-0"
              >
                Reintentar carga
              </button>
            </div>
          )}

          {/* Navigation bar positioned right at the very top above the cuadrante */}
          {activeTab === 'cuadrante' && renderScheduleNavBar(false)}

          {/* Workspace Utility & Teams Toolbar (shown above secondary tabs, below the cuadrante) */}
          {activeTab !== 'cuadrante' && (
          <div className="bg-white border border-slate-200 rounded-xl px-5 py-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <button
                  type="button"
                  onClick={() => handleOpenMemberStats(activeTeamId)}
                  className="px-3 py-1.5 text-xs font-medium border border-indigo-200 bg-indigo-50 text-indigo-800 rounded-lg hover:bg-indigo-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <BarChart3 className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Conteo por persona</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenVacationModal(activeTeamId)}
                  className="px-3 py-1.5 text-xs font-medium border border-emerald-200 bg-emerald-50 text-emerald-800 rounded-lg hover:bg-emerald-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Palmtree className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Marcar vacaciones</span>
                </button>

                <button
                  type="button"
                  onClick={() => openPdfModal(calendarScope === 'mes' ? 'mes' : 'semana')}
                  className="px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Printer className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Generar PDF</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    void handleCopyPlanningText(
                      teams.length > 1 && planningViewMode === 'all' ? 'all' : activeTeamId
                    )
                  }
                  className="px-3 py-1.5 text-xs font-medium border border-slate-200 bg-white text-slate-700 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                  <span>
                    {copiedPlanningKey
                      ? 'Planning copiado'
                      : teams.length > 1 && planningViewMode === 'all'
                      ? 'Copiar planning completo'
                      : 'Copiar planning'}
                  </span>
                </button>

                {isAdminUser && (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleCopyWorkerLink()}
                      className="px-2.5 py-1.5 text-xs font-medium border border-emerald-200 bg-emerald-50 text-emerald-800 rounded-lg hover:bg-emerald-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                      title="Copiar enlace de solo lectura para los trabajadores (sin contraseña)"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{copiedWorkerLink ? 'Enlace copiado' : 'Enlace trabajadores'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowRestoreSeedConfirm(true)}
                      disabled={importingSeed}
                      className="flex items-center gap-1 text-slate-500 hover:text-amber-700 font-medium whitespace-nowrap shrink-0"
                      title="Restaurar el cuadrante original de las fotos (Servicio Técnico y Piscineros)"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span className="hidden lg:inline">Restaurar original</span>
                    </button>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-600">
                <span className="hidden sm:inline truncate max-w-[180px]" title={user.email || ''}>
                  {user.email || profile?.displayName}
                </span>
                <span className="hidden sm:inline text-slate-300" aria-hidden="true">
                  ·
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyShareLink()}
                  className="flex items-center gap-1 text-slate-600 hover:text-indigo-600 font-medium whitespace-nowrap shrink-0"
                  title="Copiar enlace para compartir esta aplicación"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>{copiedShareLink ? 'Enlace copiado' : 'Compartir app'}</span>
                </button>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <button
                  type="button"
                  onClick={() => void handleSwitchAccount()}
                  className="flex items-center gap-1 text-slate-600 hover:text-indigo-600 font-medium whitespace-nowrap shrink-0"
                  title="Entrar con otra cuenta de Google"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Cambiar cuenta</span>
                </button>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="flex items-center gap-1 text-slate-600 hover:text-slate-900 font-medium whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Salir</span>
                </button>
              </div>
            </div>

            {/* Multi-Team Strip */}
            <div className="border-t border-slate-100 pt-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-500 flex items-center gap-1.5 mr-1">
                  <Layers className="w-3.5 h-3.5 text-indigo-600" />
                  <span>Equipos:</span>
                </span>

                {teams.map((team) => {
                  const isActive = activeTeam?.id === team.id;
                  const ws = workspacesByTeam[team.id];
                  const memberCount = ws?.teamMembers.filter((m) => m.active).length ?? 0;

                  if (editingTeamId === team.id) {
                    return (
                      <div key={team.id} className="flex items-center gap-1">
                        <input
                          type="text"
                          maxLength={80}
                          value={teamNameDraft}
                          onChange={(e) => setTeamNameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleRenameTeam(team.id, teamNameDraft);
                            if (e.key === 'Escape') setEditingTeamId(null);
                          }}
                          className="rounded-md border border-indigo-300 px-2.5 py-1 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => void handleRenameTeam(team.id, teamNameDraft)}
                          className="p-1.5 rounded bg-indigo-600 text-white hover:bg-indigo-700"
                          title="Guardar nombre"
                        >
                          <Check className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingTeamId(null)}
                          className="p-1.5 rounded text-slate-500 hover:bg-slate-100"
                          title="Cancelar"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={team.id}
                      className={`inline-flex items-center rounded-lg border text-xs transition-colors ${
                        isActive
                          ? 'bg-indigo-50 border-indigo-300 text-indigo-950 font-semibold'
                          : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTeamId(team.id);
                          setEditingTeamId(null);
                          setConfirmDeleteTeamId(null);
                        }}
                        className="px-3 py-1.5 flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <span>{team.name}</span>
                        <span className="text-[11px] font-mono-tabular opacity-65">
                          · {memberCount}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setTeamNameDraft(team.name);
                          setEditingTeamId(team.id);
                        }}
                        className="pr-2 py-1.5 text-slate-400 hover:text-indigo-700"
                        title="Renombrar equipo"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>

                      {isActive && !team.isDefault && (
                        confirmDeleteTeamId === team.id ? (
                          <button
                            type="button"
                            onClick={() => void handleDeleteTeam(team.id)}
                            className="px-2 py-1 mr-1 rounded bg-rose-600 text-white text-[11px] font-medium hover:bg-rose-700"
                          >
                            Confirmar
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteTeamId(team.id)}
                            className="pr-2.5 py-1.5 text-slate-400 hover:text-rose-600"
                            title="Eliminar este equipo"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )
                      )}
                    </div>
                  );
                })}

                <button
                  type="button"
                  onClick={() => setShowNewTeamForm((v) => !v)}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-dashed border-indigo-300 text-indigo-700 hover:bg-indigo-50 flex items-center gap-1 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Nuevo equipo</span>
                </button>
              </div>
            </div>

            {/* Inline Create Team Form */}
            {showNewTeamForm && (
              <form
                onSubmit={handleCreateTeam}
                className="border-t border-slate-100 pt-3 flex flex-wrap items-end gap-3"
              >
                <div className="space-y-1 flex-1 min-w-[180px]">
                  <label className="block text-[11px] font-medium text-slate-700">
                    Nombre del nuevo equipo *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={newTeamName}
                    onChange={(e) => setNewTeamName(e.target.value)}
                    placeholder={`Ej.: Equipo ${teams.length + 1}`}
                    className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    autoFocus
                  />
                </div>
                <div className="space-y-1 flex-1 min-w-[200px]">
                  <label className="block text-[11px] font-medium text-slate-700">
                    Descripción / zona (opcional)
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    value={newTeamDesc}
                    onChange={(e) => setNewTeamDesc(e.target.value)}
                    placeholder="Ej.: Turnos rotativos mañana y tarde"
                    className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <label className="flex items-center gap-1.5 text-xs text-slate-700 py-2">
                  <input
                    type="checkbox"
                    checked={newTeamSeedShifts}
                    onChange={(e) => setNewTeamSeedShifts(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                  />
                  <span>Incluir turnos y estados iniciales (M, T, N, L, VAC, ENF...)</span>
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewTeamForm(false)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={creatingTeam || !newTeamName.trim()}
                    className="px-4 py-1.5 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {creatingTeam ? 'Creando...' : 'Crear equipo'}
                  </button>
                </div>
              </form>
            )}
          </div>
          )}

          {/* Tab Views */}

          {activeTab === 'cuadrante' && calendarScope === 'mes' && (
            <div className="space-y-8">
              {teamsToRenderInMap.map((team) => {
                const ws = workspacesByTeam[team.id] ?? createEmptyWorkspace(team);
                return (
                  <MonthlyCalendarView
                    key={team.id}
                    teamId={team.id}
                    teamName={team.name}
                    year={monthYear.year}
                    activeMonthIndex0={monthYear.month}
                    monthLabel={monthLabel}
                    monthRows={monthRows}
                    baseShiftTypes={ws.shiftTypes}
                    schedules={ws.schedules}
                    teamMembers={ws.teamMembers}
                    entriesByWeekId={monthEntriesByTeam[team.id] ?? {}}
                    loading={loadingWorkspace || loadingMonth}
                    onActiveMonthChange={(y, m) => setMonthYear({ year: y, month: m })}
                    onRenameTeam={(newName) => handleRenameTeam(team.id, newName)}
                    onOpenWeek={(wsMonday) => {
                      handleSelectWeekStart(wsMonday);
                      setCalendarScope('semana');
                    }}
                    onSetMemberDayInWeek={(wStart, wLabel, dayIdx, shiftId, member) =>
                      handleSetMemberDayInSpecificWeek(
                        team.id,
                        wStart,
                        wLabel,
                        dayIdx,
                        shiftId,
                        member
                      )
                    }
                    onDeleteEntryFromWeek={(wId, entryId) =>
                      handleDeleteEntryFromSpecificWeek(team.id, wId, entryId)
                    }
                    onQuickAddMember={(name, role) => handleQuickAddMember(team.id, name, role)}
                    onReorderMembers={(orderedIds) => handleReorderMembers(team.id, orderedIds)}
                    onPrintMonthPdf={() => openPdfModal('mes', [team.id])}
                    onClearMonth={() => void handleOpenClearModal(team.id, 'mes')}
                    onSelectMemberStats={(member) => handleOpenMemberStats(team.id, member.id)}
                  />
                );
              })}
            </div>
          )}

          {activeTab === 'cuadrante' && calendarScope === 'semana' && (
            <div className="space-y-8">
              {loadingWorkspace && teams.length === 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                  Cargando equipos, turnos y cuadrante semanal...
                </div>
              )}
              {/* Stacked Planning Map: each team rendered separately */}
              {teamsToRenderInMap.map((team, idx) => {
                const ws = workspacesByTeam[team.id] ?? createEmptyWorkspace(team);
                const teamSched = ws.schedules.find((s) => s.id === activeWeekId) ?? null;
                const teamEffectiveShifts = applyShiftOverrides(
                  ws.shiftTypes,
                  teamSched?.shiftOverrides
                );

                return (
                  <section
                    key={team.id}
                    className="space-y-4 pt-2 border-t first:border-t-0 border-slate-200"
                  >
                    {/* Team Section Header */}
                    <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-5 py-3.5">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-mono-tabular text-slate-400">
                            #{idx + 1}
                          </span>
                          {editingHeaderTeamId === team.id ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                maxLength={80}
                                value={teamNameDraft}
                                onChange={(e) => setTeamNameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    void handleRenameTeam(team.id, teamNameDraft);
                                  }
                                  if (e.key === 'Escape') setEditingHeaderTeamId(null);
                                }}
                                className="rounded-md border border-indigo-300 px-2.5 py-1 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                                autoFocus
                              />
                              <button
                                type="button"
                                onClick={() => void handleRenameTeam(team.id, teamNameDraft)}
                                className="p-1.5 rounded bg-indigo-600 text-white hover:bg-indigo-700"
                                title="Guardar nombre"
                              >
                                <Check className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingHeaderTeamId(null)}
                                className="p-1.5 rounded text-slate-500 hover:bg-slate-100"
                                title="Cancelar"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ) : (
                            <>
                              <h2 className="text-base font-bold text-slate-900 font-display">
                                {team.name}
                              </h2>
                              <button
                                type="button"
                                onClick={() => {
                                  setTeamNameDraft(team.name);
                                  setEditingHeaderTeamId(team.id);
                                }}
                                className="p-1 rounded-md text-slate-400 hover:bg-slate-100 hover:text-indigo-700"
                                title="Editar nombre del equipo"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          {team.description && (
                            <>
                              <span className="text-slate-300">·</span>
                              <span className="text-xs text-slate-500">{team.description}</span>
                            </>
                          )}
                          <span className="text-slate-300">·</span>
                          <span className="text-xs text-slate-500 tabular-nums">
                            {ws.teamMembers.filter((m) => m.active).length} personas
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {teamSched && (
                          <button
                            type="button"
                            onClick={() =>
                              void handleToggleScheduleStatus(
                                team.id,
                                teamSched.id,
                                teamSched.status === 'published' ? 'draft' : 'published'
                              )
                            }
                            className={`px-3 py-1.5 text-xs font-medium rounded-lg border flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                              teamSched.status === 'published'
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>
                              {teamSched.status === 'published' ? 'Publicada' : 'Borrador'}
                            </span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleOpenVacationModal(team.id)}
                          className="px-3 py-1.5 text-xs font-medium border border-emerald-200 bg-emerald-50 rounded-lg text-emerald-800 hover:bg-emerald-100 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <Palmtree className="w-3.5 h-3.5" />
                          <span>Vacaciones</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenMemberStats(team.id)}
                          className="px-3 py-1.5 text-xs font-medium border border-indigo-200 bg-indigo-50 rounded-lg text-indigo-800 hover:bg-indigo-100 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <BarChart3 className="w-3.5 h-3.5" />
                          <span>Conteo</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setActiveTeamId(team.id);
                            setActiveTab('equipo');
                          }}
                          className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          Personal
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setActiveTeamId(team.id);
                            setActiveTab('turnos');
                          }}
                          className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          Turnos
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleCopyPlanningText(team.id)}
                          className="px-3 py-1.5 text-xs font-medium border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <Copy className="w-3.5 h-3.5 text-slate-400" />
                          <span>
                            {copiedPlanningKey === team.id ? 'Copiado' : 'Copiar'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleOpenClearModal(team.id, 'semana')}
                          className="px-3 py-1.5 text-xs font-medium border border-rose-200 bg-rose-50/60 rounded-lg text-rose-700 hover:bg-rose-100 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Vaciar semana</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleOpenClearModal(team.id, 'mes')}
                          className="px-3 py-1.5 text-xs font-medium border border-rose-200 bg-white rounded-lg text-rose-700 hover:bg-rose-50 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Vaciar mes</span>
                        </button>
                      </div>
                    </div>

                    {/* Team Schedule Matrix right at the top */}
                    <ScheduleGrid
                      teamId={team.id}
                      weekStart={weekStart}
                      shiftTypes={teamEffectiveShifts}
                      teamMembers={ws.teamMembers}
                      entries={ws.entries}
                      loading={loadingWorkspace || loadingWeek}
                      onSetMemberDayShift={(dayIdx, shiftId, member) =>
                        handleSetMemberDayShift(team.id, dayIdx, shiftId, member)
                      }
                      onMoveEntry={(entryId, dayIdx, shiftId, targetMember) =>
                        handleMoveEntry(team.id, entryId, dayIdx, shiftId, targetMember)
                      }
                      onDeleteEntry={(entryId) => handleDeleteEntry(team.id, entryId)}
                      onQuickAddMember={(name, role) => handleQuickAddMember(team.id, name, role)}
                      onReorderMembers={(orderedIds) => handleReorderMembers(team.id, orderedIds)}
                      onQuickAddShift={(params) => handleQuickAddShift(team.id, params)}
                      onSelectMemberStats={(member) => handleOpenMemberStats(team.id, member.id)}
                    />

                    {/* Per-Week Shift Hours Bar */}
                    <WeekShiftHoursBar
                      teamName={team.name}
                      weekLabel={activeWeekLabel}
                      baseShiftTypes={ws.shiftTypes}
                      weekOverrides={teamSched?.shiftOverrides}
                      onSaveWeekOverrides={(ov) => handleSaveWeekOverrides(team.id, ov)}
                      onApplyBaseShiftTimes={(times) =>
                        handleApplyBaseShiftTimes(team.id, times)
                      }
                      onOpenShiftsTab={() => {
                        setActiveTeamId(team.id);
                        setActiveTab('turnos');
                      }}
                    />

                    {/* AI Criteria & Rotation Assistant (collapsed by default so schedule stays prominent) */}
                    <GeneratorPanel
                      teamName={team.name}
                      defaultExpanded={false}
                      weekStart={weekStart}
                      weekLabel={activeWeekLabel}
                      initialInstructions={teamSched?.instructions ?? ''}
                      previousWeekInstructions={
                        ws.schedules.find((s) => s.weekStart === addDays(weekStart, -7))?.instructions
                      }
                      currentSummary={teamSched?.summary ?? ''}
                      shiftTypes={teamEffectiveShifts}
                      getShiftsForWeek={(targetStart) => {
                        const targetId = getWeekIdFromMonday(targetStart);
                        const targetSched = ws.schedules.find((s) => s.id === targetId);
                        return applyShiftOverrides(ws.shiftTypes, targetSched?.shiftOverrides);
                      }}
                      teamMembers={ws.teamMembers}
                      onLoadPreviousWeeks={() => handleLoadPreviousWeeks(team.id)}
                      onApplyGeneratedSchedule={(res, targetStart) =>
                        handleApplyGeneratedSchedule(team.id, res, targetStart)
                      }
                    />
                  </section>
                );
              })}
            </div>
          )}

          {/* Secondary Utility & Teams Toolbar placed below the cuadrante */}
          {activeTab === 'cuadrante' && (
            <div className="bg-white border border-slate-200 rounded-xl px-5 py-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <button
                    type="button"
                    onClick={() => handleOpenMemberStats(activeTeamId)}
                    className="px-3 py-1.5 text-xs font-medium border border-indigo-200 bg-indigo-50 text-indigo-800 rounded-lg hover:bg-indigo-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <BarChart3 className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Conteo por persona</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenVacationModal(activeTeamId)}
                    className="px-3 py-1.5 text-xs font-medium border border-emerald-200 bg-emerald-50 text-emerald-800 rounded-lg hover:bg-emerald-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Palmtree className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Marcar vacaciones</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openPdfModal(calendarScope === 'mes' ? 'mes' : 'semana')}
                    className="px-3 py-1.5 text-xs font-medium border border-slate-300 bg-white text-slate-800 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Printer className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Generar PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopyPlanningText(
                        teams.length > 1 && planningViewMode === 'all' ? 'all' : activeTeamId
                      )
                    }
                    className="px-3 py-1.5 text-xs font-medium border border-slate-200 bg-white text-slate-700 rounded-lg hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5 text-slate-500" />
                    <span>
                      {copiedPlanningKey
                        ? 'Planning copiado'
                        : teams.length > 1 && planningViewMode === 'all'
                        ? 'Copiar planning completo'
                        : 'Copiar planning'}
                    </span>
                  </button>
                  {isAdminUser && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleCopyWorkerLink()}
                        className="px-2.5 py-1.5 text-xs font-medium border border-emerald-200 bg-emerald-50 text-emerald-800 rounded-lg hover:bg-emerald-100 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                        title="Copiar enlace de solo lectura para los trabajadores (sin contraseña)"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>{copiedWorkerLink ? 'Enlace copiado' : 'Enlace trabajadores'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowRestoreSeedConfirm(true)}
                        disabled={importingSeed}
                        className="flex items-center gap-1 text-slate-500 hover:text-amber-700 font-medium whitespace-nowrap shrink-0"
                        title="Restaurar el cuadrante original de las fotos (Servicio Técnico y Piscineros)"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span className="hidden lg:inline">Restaurar original</span>
                      </button>
                    </>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-600">
                  <span className="hidden sm:inline truncate max-w-[180px]" title={user.email || ''}>
                    {user.email || profile?.displayName}
                  </span>
                  <span className="hidden sm:inline text-slate-300" aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => void handleCopyShareLink()}
                    className="flex items-center gap-1 text-slate-600 hover:text-indigo-600 font-medium whitespace-nowrap shrink-0"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>{copiedShareLink ? 'Enlace copiado' : 'Compartir app'}</span>
                  </button>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => void handleSwitchAccount()}
                    className="flex items-center gap-1 text-slate-600 hover:text-indigo-600 font-medium whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Cambiar cuenta</span>
                  </button>
                  <span className="text-slate-300" aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    className="flex items-center gap-1 text-slate-600 hover:text-slate-900 font-medium whitespace-nowrap shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Salir</span>
                  </button>
                </div>
              </div>

              <div className="border-t border-slate-100 pt-2.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-slate-500 flex items-center gap-1.5 mr-1">
                    <Layers className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Equipos:</span>
                  </span>
                  {teams.map((team) => {
                    const isActive = activeTeam?.id === team.id;
                    const ws = workspacesByTeam[team.id];
                    const memberCount = ws?.teamMembers.filter((m) => m.active).length ?? 0;
                    return (
                      <button
                        key={team.id}
                        type="button"
                        onClick={() => {
                          setActiveTeamId(team.id);
                          setEditingTeamId(null);
                          setConfirmDeleteTeamId(null);
                        }}
                        className={`px-3 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                          isActive
                            ? 'bg-indigo-50 border-indigo-300 text-indigo-950 font-semibold'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                        }`}
                      >
                        <span>{team.name}</span>
                        <span className="text-[11px] font-mono-tabular opacity-65">· {memberCount}</span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setShowNewTeamForm((v) => !v)}
                    className="px-3 py-1.5 text-xs font-medium rounded-lg border border-dashed border-indigo-300 text-indigo-700 hover:bg-indigo-50 flex items-center gap-1 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Nuevo equipo</span>
                  </button>
                </div>

                {teams.length > 1 && (
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
                    <button
                      type="button"
                      onClick={() => setPlanningViewMode('all')}
                      className={`px-3 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                        planningViewMode === 'all'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Mapa completo ({teams.length} equipos)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlanningViewMode('single')}
                      className={`px-3 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                        planningViewMode === 'single'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Solo {activeTeam?.name || 'equipo activo'}
                    </button>
                  </div>
                )}
              </div>

              {showNewTeamForm && (
                <form
                  onSubmit={handleCreateTeam}
                  className="border-t border-slate-100 pt-3 flex flex-wrap items-end gap-3"
                >
                  <div className="space-y-1 flex-1 min-w-[180px]">
                    <label className="block text-[11px] font-medium text-slate-700">
                      Nombre del nuevo equipo *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={80}
                      value={newTeamName}
                      onChange={(e) => setNewTeamName(e.target.value)}
                      placeholder={`Ej.: Equipo ${teams.length + 1}`}
                      className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      autoFocus
                    />
                  </div>
                  <div className="space-y-1 flex-1 min-w-[200px]">
                    <label className="block text-[11px] font-medium text-slate-700">
                      Descripción / zona (opcional)
                    </label>
                    <input
                      type="text"
                      maxLength={200}
                      value={newTeamDesc}
                      onChange={(e) => setNewTeamDesc(e.target.value)}
                      placeholder="Ej.: Turnos rotativos mañana y tarde"
                      className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <label className="flex items-center gap-1.5 text-xs text-slate-700 py-2">
                    <input
                      type="checkbox"
                      checked={newTeamSeedShifts}
                      onChange={(e) => setNewTeamSeedShifts(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-indigo-600"
                    />
                    <span>Incluir turnos y estados iniciales</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowNewTeamForm(false)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={creatingTeam || !newTeamName.trim()}
                      className="px-4 py-1.5 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50"
                    >
                      {creatingTeam ? 'Creando...' : 'Crear equipo'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}

          {activeTab === 'equipo' && (
            <TeamManager
              teamName={activeTeam?.name}
              members={activeWorkspace.teamMembers}
              shiftTypes={activeWorkspace.shiftTypes}
              onRenameTeam={
                activeTeam ? (newName) => handleRenameTeam(activeTeam.id, newName) : undefined
              }
              onSaveMember={handleSaveMember}
              onReorderMembers={
                activeTeam
                  ? (orderedIds) => handleReorderMembers(activeTeam.id, orderedIds)
                  : undefined
              }
              onDeleteMember={handleDeleteMember}
              onInspectMember={(member) =>
                activeTeam && handleOpenMemberStats(activeTeam.id, member.id)
              }
              onAssignVacations={(member) =>
                activeTeam && handleOpenVacationModal(activeTeam.id, member.id)
              }
            />
          )}

          {activeTab === 'turnos' && (
            <ShiftTypesManager
              teamName={activeTeam?.name}
              shiftTypes={activeWorkspace.shiftTypes}
              onRenameTeam={
                activeTeam ? (newName) => handleRenameTeam(activeTeam.id, newName) : undefined
              }
              onSaveShift={handleSaveShift}
              onDeleteShift={handleDeleteShift}
              onRestoreDefaults={handleRestoreDefaults}
            />
          )}

          {activeTab === 'historial' && activeTeam && (
            <WeeklyHistory
              teamName={activeTeam.name}
              schedules={activeWorkspace.schedules}
              shiftTypes={activeWorkspace.shiftTypes}
              activeWeekId={activeWeekId}
              onOpenWeek={(ws) => {
                setWeekStart(ws);
                setActiveTab('cuadrante');
              }}
              onLoadWeekEntries={(wId) => fetchWeekEntries(user.uid, wId, activeTeam.id)}
              onToggleStatus={(wId, nextSt) =>
                handleToggleScheduleStatus(activeTeam.id, wId, nextSt)
              }
              onDeleteWeek={(wId) => handleDeleteWeek(activeTeam.id, wId)}
            />
          )}
        </main>
      )}

      {showPdfModal && (user || workerMode) && (
        <PdfExportModal
          teams={teams}
          activeTeamId={activeTeamId}
          workspacesByTeam={workspacesByTeam}
          currentWeekId={activeWeekId}
          currentWeekStart={weekStart}
          currentWeekLabel={activeWeekLabel}
          initialScope={pdfModalScope}
          initialSelectedTeamIds={pdfModalTeamIds ?? undefined}
          monthLabel={monthLabel}
          onGenerateMonthPdf={handleGenerateMonthPdfFromModal}
          onLoadWeekEntries={async (tId, wId) =>
            workerMode && !isAdminUser
              ? monthEntriesByTeam[tId]?.[wId] ?? []
              : fetchWeekEntries(user!.uid, wId, tId)
          }
          onClose={() => setShowPdfModal(false)}
        />
      )}
      {statsModalState && (user || workerMode) && (() => {
        const ws = workspacesByTeam[statsModalState.teamId];
        if (!ws) return null;
        return (
          <PersonStatsModal
            teamName={ws.team.name}
            members={ws.teamMembers}
            initialMemberId={statsModalState.memberId}
            shiftTypes={ws.shiftTypes}
            schedules={ws.schedules}
            activeWeekId={activeWeekId}
            activeWeekStart={weekStart}
            activeWeekLabel={activeWeekLabel}
            activeWeekEntries={ws.entries}
            monthLabel={monthLabel}
            monthRows={monthRows}
            cachedEntriesByWeekId={monthEntriesByTeam[statsModalState.teamId] ?? {}}
            onLoadWeeks={async (wIds) => {
              if (workerMode && !isAdminUser) {
                return monthEntriesByTeam[statsModalState.teamId] ?? {};
              }
              return handleLoadWeeksForTeam(statsModalState.teamId, wIds);
            }}
            onOpenShiftsTab={
              workerMode && !isAdminUser
                ? undefined
                : () => {
                    setActiveTeamId(statsModalState.teamId);
                    setActiveTab('turnos');
                  }
            }
            onAssignVacationRange={
              workerMode && !isAdminUser
                ? undefined
                : (member) => {
                    const tId = statsModalState.teamId;
                    setStatsModalState(null);
                    handleOpenVacationModal(tId, member.id);
                  }
            }
            onClose={() => setStatsModalState(null)}
          />
        );
      })()}
      {vacationModalState && user && !(workerMode && !isAdminUser) && (() => {
        const ws = workspacesByTeam[vacationModalState.teamId];
        if (!ws) return null;
        return (
          <AssignDateRangeModal
            teamName={ws.team.name}
            members={ws.teamMembers}
            shiftTypes={ws.shiftTypes}
            initialMemberId={vacationModalState.memberId}
            defaultStartDate={weekStart}
            onApply={(p) => handleApplyDateRange({ teamId: vacationModalState.teamId, ...p })}
            onClear={(p) => handleClearDateRange({ teamId: vacationModalState.teamId, ...p })}
            onClose={() => setVacationModalState(null)}
          />
        );
      })()}
      {clearModalState && (() => {
        const cTeam = teams.find((t) => t.id === clearModalState.teamId) ?? activeTeam;
        return (
          <ConfirmClearScheduleModal
            scope={clearModalState.scope}
            teamName={cTeam?.name || 'Equipo'}
            periodLabel={clearModalState.scope === 'mes' ? monthLabel : activeWeekLabel}
            entryCount={clearModalState.entryCount}
            loadingCount={clearModalState.loadingCount}
            clearing={clearModalState.clearing}
            errorMsg={clearModalState.errorMsg}
            onConfirm={handleConfirmClearModal}
            onClose={() => setClearModalState(null)}
          />
        );
      })()}
      {showRestoreSeedConfirm && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          onClick={() => setShowRestoreSeedConfirm(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-bold text-slate-900 font-display">
              ¿Restaurar el cuadrante original?
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Esta acción borrará todos los equipos, personas, turnos y semanas actuales en tu cuenta y volverá a cargar exactamente los datos de las dos fotos (<strong>Servicio Técnico</strong> y <strong>Piscineros</strong>, diciembre 2026 y enero 2027), actualizando también la vista de trabajadores.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowRestoreSeedConfirm(false)}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmRestoreGranMeliaSeed()}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-rose-600 text-white hover:bg-rose-700"
              >
                Sí, borrar y restaurar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <TurnosWorkspace />
    </ErrorBoundary>
  );
}
