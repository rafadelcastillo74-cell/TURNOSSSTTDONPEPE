import {
  collection,
  CollectionReference,
  deleteDoc,
  doc,
  DocumentData,
  DocumentReference,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  ContractType,
  DayKey,
  HolidayMunicipality,
  ScheduleEntry,
  ShiftTimeOverride,
  ShiftType,
  TeamGroup,
  TeamMember,
  TeamWorkspaceState,
  UserProfile,
  WeeklySchedule,
} from '../types';
import {
  formatIsoDate,
  formatWeekLabel,
  getMondayOfDate,
  getWeekIdFromMonday,
  parseIsoDate,
  sanitizeId,
  sortTeamMembers,
} from './weekUtils';
import { expandIsoDateRange } from './malagaHolidays';
import {
  buildSeedWeeksForTeam,
  GRAN_MELIA_BOARD_ID,
  GRAN_MELIA_SEED_VERSION,
  GRAN_MELIA_SSTT_TEAM_ID,
  GRAN_MELIA_TEAMS,
} from './granMeliaSeedData';

function parseShiftOverrides(raw: unknown): Record<string, ShiftTimeOverride> | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const parsed = JSON.parse(raw) as Record<string, { startTime?: unknown; endTime?: unknown }>;
    if (!parsed || typeof parsed !== 'object') return undefined;
    const result: Record<string, ShiftTimeOverride> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (
        v &&
        typeof v.startTime === 'string' &&
        typeof v.endTime === 'string' &&
        /^\d{2}:\d{2}$/.test(v.startTime) &&
        /^\d{2}:\d{2}$/.test(v.endTime)
      ) {
        result[sanitizeId(k)] = { startTime: v.startTime, endTime: v.endTime };
      }
    }
    return Object.keys(result).length > 0 ? result : undefined;
  } catch {
    return undefined;
  }
}

function serializeShiftOverrides(overrides?: Record<string, ShiftTimeOverride>): string {
  if (!overrides || Object.keys(overrides).length === 0) return '';
  const clean: Record<string, ShiftTimeOverride> = {};
  for (const [k, v] of Object.entries(overrides)) {
    if (/^\d{2}:\d{2}$/.test(v.startTime) && /^\d{2}:\d{2}$/.test(v.endTime)) {
      clean[sanitizeId(k)] = { startTime: v.startTime, endTime: v.endTime };
    }
  }
  const str = JSON.stringify(clean);
  return Object.keys(clean).length > 0 && str.length <= 2000 ? str : '';
}

export const DEFAULT_TEAM_ID = 'default';

export const DEFAULT_ABSENCE_TEMPLATES: Array<Omit<ShiftType, 'ownerId'>> = [
  {
    id: 'estado_libre',
    name: 'Día libre',
    code: 'L',
    startTime: '00:00',
    endTime: '00:00',
    color: '#64748B',
    minStaff: 0,
    maxStaff: 50,
    sortOrder: 4,
    active: true,
  },
  {
    id: 'estado_vacaciones',
    name: 'Vacaciones',
    code: 'VAC',
    startTime: '00:00',
    endTime: '00:00',
    color: '#059669',
    minStaff: 0,
    maxStaff: 50,
    sortOrder: 5,
    active: true,
  },
  {
    id: 'estado_enfermo',
    name: 'Enfermo',
    code: 'ENF',
    startTime: '00:00',
    endTime: '00:00',
    color: '#E11D48',
    minStaff: 0,
    maxStaff: 50,
    sortOrder: 6,
    active: true,
  },
  {
    id: 'estado_asuntos',
    name: 'Asuntos propios',
    code: 'AP',
    startTime: '00:00',
    endTime: '00:00',
    color: '#7C3AED',
    minStaff: 0,
    maxStaff: 50,
    sortOrder: 7,
    active: true,
  },
  {
    id: 'estado_festivo',
    name: 'Día festivo',
    code: 'F',
    startTime: '00:00',
    endTime: '00:00',
    color: '#0D9488',
    minStaff: 0,
    maxStaff: 50,
    sortOrder: 8,
    active: true,
  },
];

export const DEFAULT_SHIFT_TEMPLATES: Array<Omit<ShiftType, 'ownerId'>> = [
  {
    id: 'turno_manana',
    name: 'Mañana',
    code: 'M',
    startTime: '08:00',
    endTime: '16:00',
    color: '#D97706',
    minStaff: 2,
    maxStaff: 4,
    sortOrder: 1,
    active: true,
  },
  {
    id: 'turno_tarde',
    name: 'Tarde',
    code: 'T',
    startTime: '16:00',
    endTime: '00:00',
    color: '#0284C7',
    minStaff: 2,
    maxStaff: 4,
    sortOrder: 2,
    active: true,
  },
  {
    id: 'turno_noche',
    name: 'Noche',
    code: 'N',
    startTime: '00:00',
    endTime: '08:00',
    color: '#4338CA',
    minStaff: 1,
    maxStaff: 2,
    sortOrder: 3,
    active: true,
    hasNightHours: true,
    nightStartTime: '22:00',
    nightEndTime: '06:00',
    nightHours: 6,
  },
  ...DEFAULT_ABSENCE_TEMPLATES,
];

function clampInt(val: number, min: number, max: number): number {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function clampNightHours(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  const rounded = Math.round(n * 100) / 100;
  return Math.max(0, Math.min(24, rounded));
}

function buildNightFields(shift: Pick<ShiftType, 'hasNightHours' | 'nightStartTime' | 'nightEndTime' | 'nightHours'>) {
  const hasNight = Boolean(shift.hasNightHours);
  if (!hasNight) {
    return {
      hasNightHours: false,
      nightStartTime: '00:00',
      nightEndTime: '00:00',
      nightHours: 0,
    };
  }
  const nightStartTime =
    shift.nightStartTime && /^([01]\d|2[0-3]):[0-5]\d$/.test(shift.nightStartTime)
      ? shift.nightStartTime
      : '22:00';
  const nightEndTime =
    shift.nightEndTime && /^([01]\d|2[0-3]):[0-5]\d$/.test(shift.nightEndTime)
      ? shift.nightEndTime
      : '06:00';
  return {
    hasNightHours: true,
    nightStartTime,
    nightEndTime,
    nightHours: clampNightHours(shift.nightHours),
  };
}

function teamSubCollection(
  uid: string,
  teamId: string,
  sub: 'shiftTypes' | 'teamMembers' | 'weeklySchedules'
): CollectionReference<DocumentData> {
  if (!teamId || teamId === DEFAULT_TEAM_ID) {
    return collection(db, 'users', uid, sub);
  }
  return collection(db, 'users', uid, 'teams', sanitizeId(teamId), sub);
}

function teamSubDoc(
  uid: string,
  teamId: string,
  sub: 'shiftTypes' | 'teamMembers' | 'weeklySchedules',
  docId: string
): DocumentReference<DocumentData> {
  if (!teamId || teamId === DEFAULT_TEAM_ID) {
    return doc(db, 'users', uid, sub, sanitizeId(docId));
  }
  return doc(db, 'users', uid, 'teams', sanitizeId(teamId), sub, sanitizeId(docId));
}

function entriesCollection(
  uid: string,
  teamId: string,
  weekId: string
): CollectionReference<DocumentData> {
  if (!teamId || teamId === DEFAULT_TEAM_ID) {
    return collection(db, 'users', uid, 'weeklySchedules', sanitizeId(weekId), 'entries');
  }
  return collection(
    db,
    'users',
    uid,
    'teams',
    sanitizeId(teamId),
    'weeklySchedules',
    sanitizeId(weekId),
    'entries'
  );
}

function entryDocRef(
  uid: string,
  teamId: string,
  weekId: string,
  entryId: string
): DocumentReference<DocumentData> {
  if (!teamId || teamId === DEFAULT_TEAM_ID) {
    return doc(
      db,
      'users',
      uid,
      'weeklySchedules',
      sanitizeId(weekId),
      'entries',
      sanitizeId(entryId)
    );
  }
  return doc(
    db,
    'users',
    uid,
    'teams',
    sanitizeId(teamId),
    'weeklySchedules',
    sanitizeId(weekId),
    'entries',
    sanitizeId(entryId)
  );
}

export async function ensureUserWorkspace(user: User): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);

  try {
    const snap = await getDoc(userRef);
    if (snap.exists()) {
      const data = snap.data();
      return {
        uid: user.uid,
        displayName: String(data.displayName ?? user.displayName ?? 'Responsable'),
        email: String(data.email ?? user.email ?? ''),
        teamTitle: String(data.teamTitle ?? 'Equipo 1'),
      };
    }

    const displayName = (
      user.displayName ||
      user.email?.split('@')[0] ||
      'Responsable'
    ).trim().slice(0, 100) || 'Responsable';
    const rawEmail = (user.email || '').trim();
    const email = (rawEmail.length >= 3 ? rawEmail : `${user.uid.slice(0, 12)}@google.local`).slice(0, 160);
    const teamTitle = 'Equipo 1';

    const batch = writeBatch(db);
    batch.set(userRef, {
      uid: user.uid,
      displayName,
      email,
      teamTitle,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (const tpl of DEFAULT_SHIFT_TEMPLATES) {
      const shiftRef = doc(db, 'users', user.uid, 'shiftTypes', tpl.id);
      batch.set(shiftRef, {
        ownerId: user.uid,
        name: tpl.name,
        code: tpl.code,
        startTime: tpl.startTime,
        endTime: tpl.endTime,
        color: tpl.color,
        minStaff: tpl.minStaff,
        maxStaff: tpl.maxStaff,
        sortOrder: tpl.sortOrder,
        active: tpl.active,
        ...buildNightFields(tpl),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return { uid: user.uid, displayName, email, teamTitle };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateTeamTitle(
  uid: string,
  displayName: string,
  teamTitle: string
): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      displayName: (displayName.trim() || 'Responsable').slice(0, 100),
      teamTitle: (teamTitle.trim() || 'Equipo 1').slice(0, 80),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// --- Multi-Team CRUD ---
export async function fetchTeams(uid: string, defaultTeamName: string): Promise<TeamGroup[]> {
  const path = `users/${uid}/teams`;
  try {
    const q = query(collection(db, 'users', uid, 'teams'), where('ownerId', '==', uid), limit(30));
    const snap = await getDocs(q);
    const extraTeams: TeamGroup[] = snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId),
          name: String(data.name),
          description: String(data.description ?? ''),
          isDefault: false,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));

    return [
      {
        id: DEFAULT_TEAM_ID,
        ownerId: uid,
        name: defaultTeamName || 'Equipo 1',
        description: 'Equipo principal',
        isDefault: true,
      },
      ...extraTeams,
    ];
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createTeamGroup(
  uid: string,
  name: string,
  description: string,
  seedDefaultShifts: boolean
): Promise<TeamGroup> {
  const safeId = sanitizeId(`eq_${Date.now()}`);
  const path = `users/${uid}/teams/${safeId}`;
  const cleanName = (name.trim() || 'Nuevo equipo').slice(0, 80);
  const cleanDesc = description.trim().slice(0, 200);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'users', uid, 'teams', safeId), {
      ownerId: uid,
      name: cleanName,
      description: cleanDesc,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (seedDefaultShifts) {
      for (const tpl of DEFAULT_SHIFT_TEMPLATES) {
        batch.set(doc(db, 'users', uid, 'teams', safeId, 'shiftTypes', tpl.id), {
          ownerId: uid,
          name: tpl.name,
          code: tpl.code,
          startTime: tpl.startTime,
          endTime: tpl.endTime,
          color: tpl.color,
          minStaff: tpl.minStaff,
          maxStaff: tpl.maxStaff,
          sortOrder: tpl.sortOrder,
          active: tpl.active,
          ...buildNightFields(tpl),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
    return {
      id: safeId,
      ownerId: uid,
      name: cleanName,
      description: cleanDesc,
      isDefault: false,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function renameTeamGroup(
  uid: string,
  teamId: string,
  displayName: string,
  newName: string,
  description = ''
): Promise<void> {
  const cleanName = (newName.trim() || 'Equipo').slice(0, 80);
  if (teamId === DEFAULT_TEAM_ID) {
    await updateTeamTitle(uid, displayName, cleanName);
    return;
  }
  const safeTeamId = sanitizeId(teamId);
  const path = `users/${uid}/teams/${safeTeamId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'teams', safeTeamId), {
      name: cleanName,
      description: description.trim().slice(0, 200),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTeamGroup(uid: string, teamId: string): Promise<void> {
  if (teamId === DEFAULT_TEAM_ID) return;
  const safeTeamId = sanitizeId(teamId);
  const path = `users/${uid}/teams/${safeTeamId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'teams', safeTeamId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Team-Scoped Data Operations ---
export async function fetchShiftTypes(
  uid: string,
  teamId = DEFAULT_TEAM_ID
): Promise<ShiftType[]> {
  const colRef = teamSubCollection(uid, teamId, 'shiftTypes');
  try {
    const q = query(colRef, where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId),
          name: String(data.name),
          code: String(data.code),
          startTime: String(data.startTime),
          endTime: String(data.endTime),
          color: String(data.color),
          minStaff: Number(data.minStaff ?? 1),
          maxStaff: Number(data.maxStaff ?? 3),
          sortOrder: Number(data.sortOrder ?? 1),
          active: Boolean(data.active),
          ...(typeof data.hasNightHours === 'boolean' ? { hasNightHours: data.hasNightHours } : {}),
          ...(typeof data.nightStartTime === 'string' ? { nightStartTime: data.nightStartTime } : {}),
          ...(typeof data.nightEndTime === 'string' ? { nightEndTime: data.nightEndTime } : {}),
          ...(typeof data.nightHours === 'number' ? { nightHours: data.nightHours } : {}),
        };
      })
      .sort((a, b) => a.sortOrder - b.sortOrder);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colRef.path);
  }
}

export async function saveShiftType(
  uid: string,
  shift: Omit<ShiftType, 'ownerId'>,
  isNew: boolean,
  teamId = DEFAULT_TEAM_ID
): Promise<ShiftType> {
  const safeId = sanitizeId(shift.id || `turno_${Date.now()}`);
  const ref = teamSubDoc(uid, teamId, 'shiftTypes', safeId);

  const minStaff = clampInt(shift.minStaff, 0, 50);
  const maxStaff = Math.max(minStaff, clampInt(shift.maxStaff, 1, 50));
  const payload = {
    name: (shift.name.trim() || 'Turno').slice(0, 60),
    code: (shift.code.trim().toUpperCase() || 'T').slice(0, 8),
    startTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(shift.startTime) ? shift.startTime : '08:00',
    endTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(shift.endTime) ? shift.endTime : '16:00',
    color: /^#[0-9a-fA-F]{6}$/.test(shift.color) ? shift.color : '#4F46E5',
    minStaff,
    maxStaff,
    sortOrder: clampInt(shift.sortOrder, 0, 100),
    active: Boolean(shift.active),
    ...buildNightFields(shift),
  };

  try {
    if (isNew) {
      await setDoc(ref, {
        ownerId: uid,
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    }
    return { id: safeId, ownerId: uid, ...payload };
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, ref.path);
  }
}

export async function removeShiftType(
  uid: string,
  shiftId: string,
  teamId = DEFAULT_TEAM_ID
): Promise<void> {
  const ref = teamSubDoc(uid, teamId, 'shiftTypes', shiftId);
  try {
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, ref.path);
  }
}

export async function restoreDefaultShifts(
  uid: string,
  teamId = DEFAULT_TEAM_ID
): Promise<ShiftType[]> {
  const colRef = teamSubCollection(uid, teamId, 'shiftTypes');
  try {
    const existingSnaps = await Promise.all(
      DEFAULT_SHIFT_TEMPLATES.map((tpl) =>
        getDoc(teamSubDoc(uid, teamId, 'shiftTypes', tpl.id))
      )
    );
    const batch = writeBatch(db);
    DEFAULT_SHIFT_TEMPLATES.forEach((tpl, idx) => {
      const ref = teamSubDoc(uid, teamId, 'shiftTypes', tpl.id);
      const fields = {
        name: tpl.name,
        code: tpl.code,
        startTime: tpl.startTime,
        endTime: tpl.endTime,
        color: tpl.color,
        minStaff: tpl.minStaff,
        maxStaff: tpl.maxStaff,
        sortOrder: tpl.sortOrder,
        active: tpl.active,
        ...buildNightFields(tpl),
        updatedAt: serverTimestamp(),
      };
      if (existingSnaps[idx].exists()) {
        batch.update(ref, fields);
      } else {
        batch.set(ref, {
          ownerId: uid,
          ...fields,
          createdAt: serverTimestamp(),
        });
      }
    });
    await batch.commit();
    return await fetchShiftTypes(uid, teamId);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, colRef.path);
  }
}

export async function ensureDefaultAbsenceShifts(
  uid: string,
  teamId = DEFAULT_TEAM_ID,
  currentShifts: ShiftType[]
): Promise<ShiftType[]> {
  const storageKey = `turnospro_absences_v1_${uid}_${sanitizeId(teamId)}`;
  try {
    if (typeof window !== 'undefined' && window.localStorage.getItem(storageKey)) {
      return currentShifts;
    }
  } catch {
    // ignore storage errors
  }

  const existingIds = new Set(currentShifts.map((s) => s.id));
  const missing = DEFAULT_ABSENCE_TEMPLATES.filter((tpl) => !existingIds.has(tpl.id));
  if (missing.length === 0 || currentShifts.some((s) => s.id.startsWith('estado_'))) {
    try {
      if (typeof window !== 'undefined') window.localStorage.setItem(storageKey, '1');
    } catch {}
    return currentShifts;
  }

  const colRef = teamSubCollection(uid, teamId, 'shiftTypes');
  try {
    const batch = writeBatch(db);
    for (const tpl of missing) {
      const ref = teamSubDoc(uid, teamId, 'shiftTypes', tpl.id);
      batch.set(ref, {
        ownerId: uid,
        name: tpl.name,
        code: tpl.code,
        startTime: tpl.startTime,
        endTime: tpl.endTime,
        color: tpl.color,
        minStaff: tpl.minStaff,
        maxStaff: tpl.maxStaff,
        sortOrder: tpl.sortOrder,
        active: tpl.active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    try {
      if (typeof window !== 'undefined') window.localStorage.setItem(storageKey, '1');
    } catch {}
    return await fetchShiftTypes(uid, teamId);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, colRef.path);
  }
}

export async function fetchTeamMembers(
  uid: string,
  teamId = DEFAULT_TEAM_ID
): Promise<TeamMember[]> {
  const colRef = teamSubCollection(uid, teamId, 'teamMembers');
  try {
    const q = query(colRef, where('ownerId', '==', uid), limit(100));
    const snap = await getDocs(q);
    const members = snap.docs.map((d) => {
      const data = d.data();
      const sortOrder =
        typeof data.sortOrder === 'number' && Number.isFinite(data.sortOrder)
          ? clampInt(data.sortOrder, 0, 10000)
          : undefined;
      const contractType: ContractType | undefined =
        data.contractType === 'fijo' || data.contractType === 'fijo_discontinuo'
          ? data.contractType
          : undefined;
      const contractStartDate =
        typeof data.contractStartDate === 'string' &&
        (data.contractStartDate === '' || /^\d{4}-\d{2}-\d{2}$/.test(data.contractStartDate))
          ? data.contractStartDate
          : undefined;
      const contractEndDate =
        typeof data.contractEndDate === 'string' &&
        (data.contractEndDate === '' || /^\d{4}-\d{2}-\d{2}$/.test(data.contractEndDate))
          ? data.contractEndDate
          : undefined;
      const holidayMunicipality: HolidayMunicipality | undefined =
        data.holidayMunicipality === 'marbella' || data.holidayMunicipality === 'malaga'
          ? data.holidayMunicipality
          : undefined;
      const vacationBaseDays =
        typeof data.vacationBaseDays === 'number' && Number.isFinite(data.vacationBaseDays)
          ? clampInt(data.vacationBaseDays, 0, 60)
          : undefined;
      const holidayRestDays =
        typeof data.holidayRestDays === 'number' && Number.isFinite(data.holidayRestDays)
          ? clampInt(data.holidayRestDays, 0, 30)
          : undefined;
      const extraVacationDays =
        typeof data.extraVacationDays === 'number' && Number.isFinite(data.extraVacationDays)
          ? Math.max(-60, Math.min(60, Math.round(data.extraVacationDays * 10) / 10))
          : undefined;
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        name: String(data.name),
        role: String(data.role ?? ''),
        allowedShiftIds: Array.isArray(data.allowedShiftIds)
          ? data.allowedShiftIds.map(String)
          : [],
        preferredShiftIds: Array.isArray(data.preferredShiftIds)
          ? data.preferredShiftIds.map(String)
          : [],
        unavailableDays: Array.isArray(data.unavailableDays)
          ? (data.unavailableDays as DayKey[])
          : [],
        maxWeeklyShifts: Number(data.maxWeeklyShifts ?? 5),
        notes: String(data.notes ?? ''),
        ...(sortOrder !== undefined ? { sortOrder } : {}),
        ...(contractType !== undefined ? { contractType } : {}),
        ...(contractStartDate !== undefined ? { contractStartDate } : {}),
        ...(contractEndDate !== undefined ? { contractEndDate } : {}),
        ...(holidayMunicipality !== undefined ? { holidayMunicipality } : {}),
        ...(vacationBaseDays !== undefined ? { vacationBaseDays } : {}),
        ...(holidayRestDays !== undefined ? { holidayRestDays } : {}),
        ...(extraVacationDays !== undefined ? { extraVacationDays } : {}),
        active: Boolean(data.active),
      };
    });
    return sortTeamMembers(members);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colRef.path);
  }
}

export async function saveTeamMember(
  uid: string,
  member: Omit<TeamMember, 'ownerId'>,
  isNew: boolean,
  teamId = DEFAULT_TEAM_ID
): Promise<TeamMember> {
  const safeId = sanitizeId(member.id || `persona_${Date.now()}`);
  const ref = teamSubDoc(uid, teamId, 'teamMembers', safeId);

  const hasSortOrder =
    typeof member.sortOrder === 'number' && Number.isFinite(member.sortOrder);
  const cleanSortOrder = hasSortOrder ? clampInt(member.sortOrder as number, 0, 10000) : undefined;

  const contractType: ContractType | undefined =
    member.contractType === 'fijo' || member.contractType === 'fijo_discontinuo'
      ? member.contractType
      : undefined;
  const contractStartDate =
    typeof member.contractStartDate === 'string'
      ? member.contractStartDate === '' || /^\d{4}-\d{2}-\d{2}$/.test(member.contractStartDate)
        ? member.contractStartDate
        : ''
      : undefined;
  const contractEndDate =
    typeof member.contractEndDate === 'string'
      ? member.contractEndDate === '' || /^\d{4}-\d{2}-\d{2}$/.test(member.contractEndDate)
        ? member.contractEndDate
        : ''
      : undefined;
  const holidayMunicipality: HolidayMunicipality | undefined =
    member.holidayMunicipality === 'marbella' || member.holidayMunicipality === 'malaga'
      ? member.holidayMunicipality
      : undefined;
  const vacationBaseDays =
    typeof member.vacationBaseDays === 'number' && Number.isFinite(member.vacationBaseDays)
      ? clampInt(member.vacationBaseDays, 0, 60)
      : undefined;
  const holidayRestDays =
    typeof member.holidayRestDays === 'number' && Number.isFinite(member.holidayRestDays)
      ? clampInt(member.holidayRestDays, 0, 30)
      : undefined;
  const extraVacationDays =
    typeof member.extraVacationDays === 'number' && Number.isFinite(member.extraVacationDays)
      ? Math.max(-60, Math.min(60, Math.round(member.extraVacationDays * 10) / 10))
      : undefined;

  const payload = {
    name: (member.name.trim() || 'Trabajador').slice(0, 80),
    role: member.role.trim().slice(0, 60),
    allowedShiftIds: member.allowedShiftIds.slice(0, 20).map((s) => sanitizeId(s)),
    preferredShiftIds: member.preferredShiftIds.slice(0, 20).map((s) => sanitizeId(s)),
    unavailableDays: member.unavailableDays.slice(0, 7),
    maxWeeklyShifts: clampInt(member.maxWeeklyShifts, 1, 7),
    notes: member.notes.trim().slice(0, 400),
    ...(cleanSortOrder !== undefined ? { sortOrder: cleanSortOrder } : {}),
    ...(contractType !== undefined ? { contractType } : {}),
    ...(contractStartDate !== undefined ? { contractStartDate } : {}),
    ...(contractEndDate !== undefined ? { contractEndDate } : {}),
    ...(holidayMunicipality !== undefined ? { holidayMunicipality } : {}),
    ...(vacationBaseDays !== undefined ? { vacationBaseDays } : {}),
    ...(holidayRestDays !== undefined ? { holidayRestDays } : {}),
    ...(extraVacationDays !== undefined ? { extraVacationDays } : {}),
    active: Boolean(member.active),
  };

  try {
    if (isNew) {
      await setDoc(ref, {
        ownerId: uid,
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    }
    return { id: safeId, ownerId: uid, ...payload };
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, ref.path);
  }
}

export async function reorderTeamMembers(
  uid: string,
  orderedIds: string[],
  teamId = DEFAULT_TEAM_ID
): Promise<void> {
  const colRef = teamSubCollection(uid, teamId, 'teamMembers');
  try {
    for (let i = 0; i < orderedIds.length; i += 400) {
      const chunk = orderedIds.slice(i, i + 400);
      const batch = writeBatch(db);
      chunk.forEach((memberId, offset) => {
        const ref = teamSubDoc(uid, teamId, 'teamMembers', memberId);
        batch.update(ref, {
          sortOrder: clampInt(i + offset, 0, 10000),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, colRef.path);
  }
}

export async function removeTeamMember(
  uid: string,
  memberId: string,
  teamId = DEFAULT_TEAM_ID
): Promise<void> {
  const ref = teamSubDoc(uid, teamId, 'teamMembers', memberId);
  try {
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, ref.path);
  }
}

export async function fetchWeeklySchedules(
  uid: string,
  teamId = DEFAULT_TEAM_ID
): Promise<WeeklySchedule[]> {
  const colRef = teamSubCollection(uid, teamId, 'weeklySchedules');
  try {
    const q = query(colRef, where('ownerId', '==', uid), limit(60));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        const shiftOverrides = parseShiftOverrides(data.shiftOverridesJson);
        return {
          id: d.id,
          ownerId: String(data.ownerId),
          weekStart: String(data.weekStart),
          label: String(data.label),
          instructions: String(data.instructions ?? ''),
          summary: String(data.summary ?? ''),
          status: (data.status === 'published' ? 'published' : 'draft') as 'draft' | 'published',
          ...(shiftOverrides ? { shiftOverrides } : {}),
        };
      })
      .sort((a, b) => b.weekStart.localeCompare(a.weekStart));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colRef.path);
  }
}

export async function fetchWeekEntries(
  uid: string,
  weekId: string,
  teamId = DEFAULT_TEAM_ID
): Promise<ScheduleEntry[]> {
  const safeWeekId = sanitizeId(weekId);
  const colRef = entriesCollection(uid, teamId, safeWeekId);
  try {
    const q = query(colRef, where('ownerId', '==', uid), limit(250));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId),
        weekId: String(data.weekId),
        dayIndex: Number(data.dayIndex),
        shiftTypeId: String(data.shiftTypeId),
        memberId: String(data.memberId),
        memberName: String(data.memberName),
        note: String(data.note ?? ''),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, colRef.path);
  }
}

export async function saveFullWeekSchedule(
  uid: string,
  params: {
    teamId?: string;
    weekId: string;
    weekStart: string;
    label: string;
    instructions: string;
    summary: string;
    shiftOverrides?: Record<string, ShiftTimeOverride>;
    assignments: Array<{
      dayIndex: number;
      shiftTypeId: string;
      memberId: string;
      memberName: string;
      note: string;
    }>;
  }
): Promise<{ schedule: WeeklySchedule; entries: ScheduleEntry[] }> {
  const teamId = params.teamId || DEFAULT_TEAM_ID;
  const safeWeekId = sanitizeId(params.weekId);
  const scheduleRef = teamSubDoc(uid, teamId, 'weeklySchedules', safeWeekId);

  try {
    const existingSnap = await getDoc(scheduleRef);
    const existingEntries = await fetchWeekEntries(uid, safeWeekId, teamId);

    const batch = writeBatch(db);
    const cleanLabel = (params.label || formatWeekLabel(params.weekStart)).slice(0, 80);
    const cleanInstructions = (params.instructions || '').slice(0, 1000);
    const cleanSummary = (params.summary || '').slice(0, 600);
    const existingOverrides = existingSnap.exists()
      ? parseShiftOverrides(existingSnap.data().shiftOverridesJson)
      : undefined;
    const effectiveOverrides = params.shiftOverrides ?? existingOverrides;
    const overridesJson = serializeShiftOverrides(effectiveOverrides);

    if (existingSnap.exists()) {
      batch.update(scheduleRef, {
        label: cleanLabel,
        instructions: cleanInstructions,
        summary: cleanSummary,
        ...(params.shiftOverrides !== undefined ? { shiftOverridesJson: overridesJson } : {}),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(scheduleRef, {
        ownerId: uid,
        weekStart: params.weekStart,
        label: cleanLabel,
        instructions: cleanInstructions,
        summary: cleanSummary,
        status: 'draft',
        ...(overridesJson ? { shiftOverridesJson: overridesJson } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    for (const old of existingEntries) {
      batch.delete(entryDocRef(uid, teamId, safeWeekId, old.id));
    }

    const createdEntries: ScheduleEntry[] = [];
    params.assignments.forEach((a, idx) => {
      const entryId = sanitizeId(`e_${Date.now()}_${idx}`);
      const entryRef = entryDocRef(uid, teamId, safeWeekId, entryId);
      const entryPayload = {
        ownerId: uid,
        weekId: safeWeekId,
        dayIndex: clampInt(a.dayIndex, 0, 6),
        shiftTypeId: sanitizeId(a.shiftTypeId),
        memberId: sanitizeId(a.memberId),
        memberName: (a.memberName || 'Trabajador').slice(0, 80),
        note: (a.note || '').slice(0, 160),
      };
      batch.set(entryRef, {
        ...entryPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      createdEntries.push({ id: entryId, ...entryPayload });
    });

    await batch.commit();

    const status =
      existingSnap.exists() && existingSnap.data().status === 'published' ? 'published' : 'draft';

    return {
      schedule: {
        id: safeWeekId,
        ownerId: uid,
        weekStart: params.weekStart,
        label: cleanLabel,
        instructions: cleanInstructions,
        summary: cleanSummary,
        status,
        ...(effectiveOverrides && Object.keys(effectiveOverrides).length > 0
          ? { shiftOverrides: effectiveOverrides }
          : {}),
      },
      entries: createdEntries,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, scheduleRef.path);
  }
}

export async function saveWeekShiftOverrides(
  uid: string,
  params: {
    teamId?: string;
    weekId: string;
    weekStart: string;
    label: string;
    shiftOverrides: Record<string, ShiftTimeOverride>;
  }
): Promise<WeeklySchedule> {
  const teamId = params.teamId || DEFAULT_TEAM_ID;
  const safeWeekId = sanitizeId(params.weekId);
  const scheduleRef = teamSubDoc(uid, teamId, 'weeklySchedules', safeWeekId);
  const overridesJson = serializeShiftOverrides(params.shiftOverrides);
  const cleanLabel = (params.label || formatWeekLabel(params.weekStart)).slice(0, 80);

  try {
    const existingSnap = await getDoc(scheduleRef);
    if (existingSnap.exists()) {
      await updateDoc(scheduleRef, {
        shiftOverridesJson: overridesJson,
        updatedAt: serverTimestamp(),
      });
      const d = existingSnap.data();
      return {
        id: safeWeekId,
        ownerId: uid,
        weekStart: String(d.weekStart || params.weekStart),
        label: String(d.label || cleanLabel),
        instructions: String(d.instructions ?? ''),
        summary: String(d.summary ?? ''),
        status: (d.status === 'published' ? 'published' : 'draft') as 'draft' | 'published',
        ...(overridesJson ? { shiftOverrides: params.shiftOverrides } : {}),
      };
    }

    const summary = overridesJson
      ? 'Horarios personalizados para esta semana.'
      : 'Semana preparada.';
    await setDoc(scheduleRef, {
      ownerId: uid,
      weekStart: params.weekStart,
      label: cleanLabel,
      instructions: '',
      summary,
      status: 'draft',
      shiftOverridesJson: overridesJson,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id: safeWeekId,
      ownerId: uid,
      weekStart: params.weekStart,
      label: cleanLabel,
      instructions: '',
      summary,
      status: 'draft',
      ...(overridesJson ? { shiftOverrides: params.shiftOverrides } : {}),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, scheduleRef.path);
  }
}

export async function addSingleEntry(
  uid: string,
  params: {
    teamId?: string;
    weekId: string;
    weekStart: string;
    label: string;
    dayIndex: number;
    shiftTypeId: string;
    memberId: string;
    memberName: string;
    note?: string;
  }
): Promise<ScheduleEntry> {
  const teamId = params.teamId || DEFAULT_TEAM_ID;
  const safeWeekId = sanitizeId(params.weekId);
  const entryId = sanitizeId(`e_${Date.now()}_${Math.floor(Math.random() * 1000)}`);
  const scheduleRef = teamSubDoc(uid, teamId, 'weeklySchedules', safeWeekId);
  const entryRef = entryDocRef(uid, teamId, safeWeekId, entryId);

  try {
    const schedSnap = await getDoc(scheduleRef);
    const batch = writeBatch(db);
    if (!schedSnap.exists()) {
      batch.set(scheduleRef, {
        ownerId: uid,
        weekStart: params.weekStart,
        label: (params.label || formatWeekLabel(params.weekStart)).slice(0, 80),
        instructions: '',
        summary: 'Cuadrante creado manualmente.',
        status: 'draft',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const entryPayload = {
      ownerId: uid,
      weekId: safeWeekId,
      dayIndex: clampInt(params.dayIndex, 0, 6),
      shiftTypeId: sanitizeId(params.shiftTypeId),
      memberId: sanitizeId(params.memberId),
      memberName: (params.memberName || 'Trabajador').slice(0, 80),
      note: (params.note || '').slice(0, 160),
    };

    batch.set(entryRef, {
      ...entryPayload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return { id: entryId, ...entryPayload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, entryRef.path);
  }
}

export async function moveScheduleEntry(
  uid: string,
  weekId: string,
  entryId: string,
  dayIndex: number,
  shiftTypeId: string,
  teamId = DEFAULT_TEAM_ID,
  targetMember?: { id: string; name: string }
): Promise<void> {
  const ref = entryDocRef(uid, teamId, weekId, entryId);
  try {
    const patch: Record<string, unknown> = {
      dayIndex: clampInt(dayIndex, 0, 6),
      shiftTypeId: sanitizeId(shiftTypeId),
      updatedAt: serverTimestamp(),
    };
    if (targetMember) {
      patch.memberId = sanitizeId(targetMember.id);
      patch.memberName = (targetMember.name.trim() || 'Trabajador').slice(0, 80);
    }
    await updateDoc(ref, patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, ref.path);
  }
}

export async function deleteScheduleEntry(
  uid: string,
  weekId: string,
  entryId: string,
  teamId = DEFAULT_TEAM_ID
): Promise<void> {
  const ref = entryDocRef(uid, teamId, weekId, entryId);
  try {
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, ref.path);
  }
}

export async function updateScheduleStatus(
  uid: string,
  weekId: string,
  status: 'draft' | 'published',
  teamId = DEFAULT_TEAM_ID
): Promise<void> {
  const ref = teamSubDoc(uid, teamId, 'weeklySchedules', weekId);
  try {
    await updateDoc(ref, {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, ref.path);
  }
}

export async function deleteWeeklySchedule(
  uid: string,
  weekId: string,
  teamId = DEFAULT_TEAM_ID
): Promise<void> {
  const schedRef = teamSubDoc(uid, teamId, 'weeklySchedules', weekId);
  try {
    const entries = await fetchWeekEntries(uid, weekId, teamId);
    const refs = [
      ...entries.map((e) => entryDocRef(uid, teamId, weekId, e.id)),
      schedRef,
    ];
    for (let i = 0; i < refs.length; i += 400) {
      const batch = writeBatch(db);
      for (const r of refs.slice(i, i + 400)) {
        batch.delete(r);
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, schedRef.path);
  }
}

export async function clearWeekEntries(
  uid: string,
  weekId: string,
  teamId = DEFAULT_TEAM_ID
): Promise<{ deletedCount: number; scheduleDeleted: boolean }> {
  const safeWeekId = sanitizeId(weekId);
  const schedRef = teamSubDoc(uid, teamId, 'weeklySchedules', safeWeekId);
  try {
    const [entries, schedSnap] = await Promise.all([
      fetchWeekEntries(uid, safeWeekId, teamId),
      getDoc(schedRef),
    ]);

    const deleteRefs = entries.map((e) => entryDocRef(uid, teamId, safeWeekId, e.id));
    let scheduleDeleted = false;

    if (schedSnap.exists()) {
      const data = schedSnap.data();
      const hasInstructions = typeof data.instructions === 'string' && data.instructions.trim().length > 0;
      const hasOverrides = typeof data.shiftOverridesJson === 'string' && data.shiftOverridesJson.trim().length > 0;
      if (!hasInstructions && !hasOverrides) {
        deleteRefs.push(schedRef);
        scheduleDeleted = true;
      }
    }

    for (let i = 0; i < deleteRefs.length; i += 400) {
      const batch = writeBatch(db);
      for (const r of deleteRefs.slice(i, i + 400)) {
        batch.delete(r);
      }
      await batch.commit();
    }

    if (schedSnap.exists() && !scheduleDeleted) {
      await updateDoc(schedRef, {
        summary: '',
        updatedAt: serverTimestamp(),
      });
    }

    return { deletedCount: entries.length, scheduleDeleted };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, schedRef.path);
  }
}

export async function clearMonthEntries(
  uid: string,
  teamId: string,
  weeks: Array<{ weekId: string; inMonthDayIndices: number[] }>
): Promise<{
  deletedCount: number;
  deletedByWeekId: Record<string, string[]>;
  deletedScheduleWeekIds: string[];
  clearedSummaryWeekIds: string[];
}> {
  const colPath =
    teamId === DEFAULT_TEAM_ID
      ? `users/${uid}/weeklySchedules`
      : `users/${uid}/teams/${sanitizeId(teamId)}/weeklySchedules`;

  try {
    const deleteRefs: DocumentReference<DocumentData>[] = [];
    const deletedByWeekId: Record<string, string[]> = {};
    const deletedScheduleWeekIds: string[] = [];
    const clearedSummaryWeekIds: string[] = [];
    let deletedCount = 0;

    const weekData = await Promise.all(
      weeks.map(async (w) => {
        const safeWeekId = sanitizeId(w.weekId);
        const schedRef = teamSubDoc(uid, teamId, 'weeklySchedules', safeWeekId);
        const [entries, schedSnap] = await Promise.all([
          fetchWeekEntries(uid, safeWeekId, teamId),
          getDoc(schedRef),
        ]);
        return { safeWeekId, inMonthSet: new Set(w.inMonthDayIndices), schedRef, entries, schedSnap };
      })
    );

    const summaryUpdateRefs: DocumentReference<DocumentData>[] = [];

    for (const w of weekData) {
      const toDelete = w.entries.filter((e) => w.inMonthSet.has(e.dayIndex));
      if (toDelete.length === 0) continue;

      deletedByWeekId[w.safeWeekId] = toDelete.map((e) => e.id);
      deletedCount += toDelete.length;
      for (const e of toDelete) {
        deleteRefs.push(entryDocRef(uid, teamId, w.safeWeekId, e.id));
      }

      const remainingCount = w.entries.length - toDelete.length;
      if (remainingCount === 0 && w.schedSnap.exists()) {
        const data = w.schedSnap.data();
        const hasInstructions = typeof data.instructions === 'string' && data.instructions.trim().length > 0;
        const hasOverrides = typeof data.shiftOverridesJson === 'string' && data.shiftOverridesJson.trim().length > 0;
        if (!hasInstructions && !hasOverrides) {
          deleteRefs.push(w.schedRef);
          deletedScheduleWeekIds.push(w.safeWeekId);
        } else {
          summaryUpdateRefs.push(w.schedRef);
          clearedSummaryWeekIds.push(w.safeWeekId);
        }
      }
    }

    for (let i = 0; i < deleteRefs.length; i += 400) {
      const batch = writeBatch(db);
      for (const r of deleteRefs.slice(i, i + 400)) {
        batch.delete(r);
      }
      await batch.commit();
    }

    if (summaryUpdateRefs.length > 0) {
      for (let i = 0; i < summaryUpdateRefs.length; i += 400) {
        const batch = writeBatch(db);
        for (const r of summaryUpdateRefs.slice(i, i + 400)) {
          batch.update(r, {
            summary: '',
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
    }

    return { deletedCount, deletedByWeekId, deletedScheduleWeekIds, clearedSummaryWeekIds };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, colPath);
  }
}

// --- Public Read-Only Worker Board (Zero PII, Admin-only Writes) ---

export interface PublicWorkerBoardPayload {
  boardTitle: string;
  seedVersion: string;
  teams: TeamGroup[];
  workspacesByTeam: Record<string, TeamWorkspaceState>;
  entriesByWeekIdByTeam: Record<string, Record<string, ScheduleEntry[]>>;
}

function buildPublicShiftPayload(shift: ShiftType | Omit<ShiftType, 'ownerId'>) {
  const minStaff = clampInt(shift.minStaff, 0, 50);
  const maxStaff = Math.max(minStaff, clampInt(shift.maxStaff, 1, 50));
  return {
    name: (shift.name.trim() || 'Turno').slice(0, 60),
    code: (shift.code.trim().toUpperCase() || 'T').slice(0, 8),
    startTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(shift.startTime) ? shift.startTime : '08:00',
    endTime: /^([01]\d|2[0-3]):[0-5]\d$/.test(shift.endTime) ? shift.endTime : '16:00',
    color: /^#[0-9a-fA-F]{6}$/.test(shift.color) ? shift.color : '#4F46E5',
    minStaff,
    maxStaff,
    sortOrder: clampInt(shift.sortOrder, 0, 100),
    active: Boolean(shift.active),
    ...buildNightFields(shift),
    updatedAt: serverTimestamp(),
  };
}

function buildCellsMapFromEntries(entries: ScheduleEntry[]): Record<string, string> {
  const cells: Record<string, string> = {};
  const memberDayCounts = new Map<string, string[]>();
  for (const e of entries) {
    const day = clampInt(e.dayIndex, 0, 6);
    const key = `${sanitizeId(e.memberId)}__${day}`;
    const list = memberDayCounts.get(key) ?? [];
    const safeShiftId = sanitizeId(e.shiftTypeId);
    if (!list.includes(safeShiftId)) {
      list.push(safeShiftId);
    }
    memberDayCounts.set(key, list);
  }
  let count = 0;
  for (const [key, shiftIds] of memberDayCounts.entries()) {
    if (count >= 400) break;
    cells[key] = shiftIds.join(',');
    count += 1;
  }
  return cells;
}

function parseCellsMapToEntries(
  weekId: string,
  cellsRaw: unknown,
  memberNameById: Map<string, string>
): ScheduleEntry[] {
  if (!cellsRaw || typeof cellsRaw !== 'object') return [];
  const entries: ScheduleEntry[] = [];
  for (const [key, val] of Object.entries(cellsRaw as Record<string, unknown>)) {
    if (typeof val !== 'string' || !val.trim()) continue;
    const sepIdx = key.lastIndexOf('__');
    if (sepIdx <= 0) continue;
    const memberId = key.slice(0, sepIdx);
    const dayIndex = Number(key.slice(sepIdx + 2));
    if (!Number.isInteger(dayIndex) || dayIndex < 0 || dayIndex > 6) continue;
    const shiftIds = val.split(',').map((s) => s.trim()).filter(Boolean);
    shiftIds.forEach((shiftTypeId, idx) => {
      entries.push({
        id: `pub_${weekId}_${memberId}_${dayIndex}_${idx}`,
        ownerId: 'public',
        weekId,
        dayIndex,
        shiftTypeId,
        memberId,
        memberName: memberNameById.get(memberId) ?? memberId,
        note: '',
      });
    });
  }
  return entries;
}

export async function fetchPublicBoardSeedVersion(
  boardId = GRAN_MELIA_BOARD_ID
): Promise<string | null> {
  const safeBoardId = sanitizeId(boardId);
  try {
    const snap = await getDoc(doc(db, 'publicBoards', safeBoardId));
    if (!snap.exists()) return null;
    const data = snap.data();
    return typeof data.seedVersion === 'string' ? data.seedVersion : '';
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `publicBoards/${safeBoardId}`);
  }
}

export async function fetchPublicWorkerBoard(
  boardId = GRAN_MELIA_BOARD_ID
): Promise<PublicWorkerBoardPayload | null> {
  const safeBoardId = sanitizeId(boardId);
  const boardPath = `publicBoards/${safeBoardId}`;
  try {
    const boardSnap = await getDoc(doc(db, 'publicBoards', safeBoardId));
    if (!boardSnap.exists()) return null;
    const boardData = boardSnap.data();

    const teamsSnap = await getDocs(
      query(collection(db, 'publicBoards', safeBoardId, 'teams'), limit(30))
    );
    const teamsWithOrder = teamsSnap.docs
      .map((d) => {
        const data = d.data();
        return {
          sortOrder: Number(data.sortOrder ?? 0),
          team: {
            id: d.id,
            ownerId: 'public',
            name: String(data.name ?? d.id),
            description: String(data.description ?? ''),
            isDefault: d.id === GRAN_MELIA_SSTT_TEAM_ID,
          } as TeamGroup,
        };
      })
      .sort((a, b) => a.sortOrder - b.sortOrder || a.team.name.localeCompare(b.team.name, 'es'));

    const teams = teamsWithOrder.map((t) => t.team);
    const workspacesByTeam: Record<string, TeamWorkspaceState> = {};
    const entriesByWeekIdByTeam: Record<string, Record<string, ScheduleEntry[]>> = {};

    await Promise.all(
      teams.map(async (team) => {
        const tRef = doc(db, 'publicBoards', safeBoardId, 'teams', team.id);
        const [shiftsSnap, membersSnap, weeksSnap] = await Promise.all([
          getDocs(query(collection(tRef, 'shiftTypes'), limit(50))),
          getDocs(query(collection(tRef, 'teamMembers'), limit(100))),
          getDocs(query(collection(tRef, 'weeks'), limit(120))),
        ]);

        const shiftTypes: ShiftType[] = shiftsSnap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ownerId: 'public',
              name: String(data.name ?? ''),
              code: String(data.code ?? '?'),
              startTime: String(data.startTime ?? '08:00'),
              endTime: String(data.endTime ?? '16:00'),
              color: String(data.color ?? '#4F46E5'),
              minStaff: Number(data.minStaff ?? 0),
              maxStaff: Number(data.maxStaff ?? 50),
              sortOrder: Number(data.sortOrder ?? 0),
              active: Boolean(data.active),
              ...(typeof data.hasNightHours === 'boolean' ? { hasNightHours: data.hasNightHours } : {}),
              ...(typeof data.nightStartTime === 'string' ? { nightStartTime: data.nightStartTime } : {}),
              ...(typeof data.nightEndTime === 'string' ? { nightEndTime: data.nightEndTime } : {}),
              ...(typeof data.nightHours === 'number' ? { nightHours: data.nightHours } : {}),
            };
          })
          .sort((a, b) => a.sortOrder - b.sortOrder);

        const teamMembers: TeamMember[] = sortTeamMembers(
          membersSnap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ownerId: 'public',
              name: String(data.name ?? ''),
              role: String(data.role ?? ''),
              allowedShiftIds: [],
              preferredShiftIds: [],
              unavailableDays: [],
              maxWeeklyShifts: 5,
              notes: '',
              sortOrder: clampInt(Number(data.sortOrder ?? 0), 0, 10000),
              active: Boolean(data.active),
            };
          })
        );

        const memberNameById = new Map(teamMembers.map((m) => [m.id, m.name]));
        const schedules: WeeklySchedule[] = [];
        const weekEntriesMap: Record<string, ScheduleEntry[]> = {};

        for (const wd of weeksSnap.docs) {
          const data = wd.data();
          const shiftOverrides = parseShiftOverrides(data.shiftOverridesJson);
          schedules.push({
            id: wd.id,
            ownerId: 'public',
            weekStart: String(data.weekStart ?? ''),
            label: String(data.label ?? wd.id),
            instructions: '',
            summary: '',
            status: (data.status === 'published' ? 'published' : 'draft') as 'draft' | 'published',
            ...(shiftOverrides ? { shiftOverrides } : {}),
          });
          weekEntriesMap[wd.id] = parseCellsMapToEntries(wd.id, data.cells, memberNameById);
        }
        schedules.sort((a, b) => b.weekStart.localeCompare(a.weekStart));

        workspacesByTeam[team.id] = {
          team,
          shiftTypes,
          teamMembers,
          schedules,
          entries: [],
        };
        entriesByWeekIdByTeam[team.id] = weekEntriesMap;
      })
    );

    return {
      boardTitle: String(boardData.title ?? 'Turnos Gran Meliá Don Pepe'),
      seedVersion: String(boardData.seedVersion ?? ''),
      teams,
      workspacesByTeam,
      entriesByWeekIdByTeam,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, boardPath);
  }
}

async function commitBatchedOps(
  ops: Array<{ type: 'set'; ref: DocumentReference<DocumentData>; data: DocumentData } | { type: 'delete'; ref: DocumentReference<DocumentData> }>
): Promise<void> {
  for (let i = 0; i < ops.length; i += 350) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + 350)) {
      if (op.type === 'set') {
        batch.set(op.ref, op.data);
      } else {
        batch.delete(op.ref);
      }
    }
    await batch.commit();
  }
}

export async function syncPublicWorkerBoard(params: {
  teams: TeamGroup[];
  workspacesByTeam: Record<string, TeamWorkspaceState>;
  entriesByWeekIdByTeam: Record<string, Record<string, ScheduleEntry[]>>;
  boardId?: string;
  boardTitle?: string;
  seedVersion?: string;
  // Optional: only sync specific weeks when known to minimize writes
  onlyWeekIdsByTeam?: Record<string, string[]>;
  // Optional: prune stale public teams/docs not present in current state
  pruneStale?: boolean;
}): Promise<void> {
  const safeBoardId = sanitizeId(params.boardId || GRAN_MELIA_BOARD_ID);
  const boardRef = doc(db, 'publicBoards', safeBoardId);

  try {
    // 1. Write root board doc + team docs first so parent existence checks pass
    const headerOps: Array<
      { type: 'set'; ref: DocumentReference<DocumentData>; data: DocumentData }
    > = [
      {
        type: 'set',
        ref: boardRef,
        data: {
          boardId: safeBoardId,
          title: (params.boardTitle || 'Horarios Hotel Gran Meliá Don Pepe').slice(0, 120),
          seedVersion: (params.seedVersion || GRAN_MELIA_SEED_VERSION).slice(0, 64),
          updatedAt: serverTimestamp(),
        },
      },
    ];

    params.teams.forEach((team, idx) => {
      const safeTeamId = sanitizeId(team.id);
      headerOps.push({
        type: 'set',
        ref: doc(boardRef, 'teams', safeTeamId),
        data: {
          name: (team.name.trim() || 'Equipo').slice(0, 80),
          description: team.description.trim().slice(0, 200),
          sortOrder: clampInt(idx, 0, 100),
          updatedAt: serverTimestamp(),
        },
      });
    });

    await commitBatchedOps(headerOps);

    // 2. Write sanitized shifts, members, and compact week cell maps
    const detailOps: Array<
      | { type: 'set'; ref: DocumentReference<DocumentData>; data: DocumentData }
      | { type: 'delete'; ref: DocumentReference<DocumentData> }
    > = [];

    for (const team of params.teams) {
      const safeTeamId = sanitizeId(team.id);
      const tRef = doc(boardRef, 'teams', safeTeamId);
      const ws = params.workspacesByTeam[team.id];
      if (!ws) continue;

      const weekFilter = params.onlyWeekIdsByTeam?.[team.id];
      const filterSet = weekFilter ? new Set(weekFilter) : null;

      if (!filterSet) {
        for (const shift of ws.shiftTypes) {
          detailOps.push({
            type: 'set',
            ref: doc(tRef, 'shiftTypes', sanitizeId(shift.id)),
            data: buildPublicShiftPayload(shift),
          });
        }
        const orderedMembers = sortTeamMembers(ws.teamMembers);
        orderedMembers.forEach((member, idx) => {
          detailOps.push({
            type: 'set',
            ref: doc(tRef, 'teamMembers', sanitizeId(member.id)),
            data: {
              name: (member.name.trim() || 'Trabajador').slice(0, 80),
              role: member.role.trim().slice(0, 60),
              sortOrder: clampInt(
                typeof member.sortOrder === 'number' ? member.sortOrder : idx,
                0,
                10000
              ),
              active: Boolean(member.active),
              updatedAt: serverTimestamp(),
            },
          });
        });
      }

      const teamWeeksMap = params.entriesByWeekIdByTeam[team.id] ?? {};
      const schedById = new Map(ws.schedules.map((s) => [s.id, s]));
      const weekIdsToSync = filterSet
        ? Array.from(filterSet)
        : Array.from(new Set([...ws.schedules.map((s) => s.id), ...Object.keys(teamWeeksMap)]));

      for (const rawWeekId of weekIdsToSync) {
        const safeWeekId = sanitizeId(rawWeekId);
        const sched = schedById.get(safeWeekId);
        const entries = teamWeeksMap[safeWeekId] ?? [];
        if (!sched && entries.length === 0) {
          if (filterSet) {
            detailOps.push({ type: 'delete', ref: doc(tRef, 'weeks', safeWeekId) });
          }
          continue;
        }
        const weekStart = sched?.weekStart || safeWeekId.replace(/^sem_/, '').replace(/_/g, '-');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) continue;
        const overridesJson = serializeShiftOverrides(sched?.shiftOverrides);
        detailOps.push({
          type: 'set',
          ref: doc(tRef, 'weeks', safeWeekId),
          data: {
            weekStart,
            label: (sched?.label || formatWeekLabel(weekStart)).slice(0, 80),
            status: sched?.status === 'published' ? 'published' : 'draft',
            ...(overridesJson ? { shiftOverridesJson: overridesJson } : {}),
            cells: buildCellsMapFromEntries(entries),
            updatedAt: serverTimestamp(),
          },
        });
      }

      if (params.pruneStale && !filterSet) {
        const [exShifts, exMembers, exWeeks] = await Promise.all([
          getDocs(query(collection(tRef, 'shiftTypes'), limit(100))),
          getDocs(query(collection(tRef, 'teamMembers'), limit(200))),
          getDocs(query(collection(tRef, 'weeks'), limit(200))),
        ]);
        const keepShiftIds = new Set(ws.shiftTypes.map((s) => sanitizeId(s.id)));
        const keepMemberIds = new Set(ws.teamMembers.map((m) => sanitizeId(m.id)));
        const keepWeekIds = new Set(weekIdsToSync.map((w) => sanitizeId(w)));
        for (const d of exShifts.docs) {
          if (!keepShiftIds.has(d.id)) detailOps.push({ type: 'delete', ref: d.ref });
        }
        for (const d of exMembers.docs) {
          if (!keepMemberIds.has(d.id)) detailOps.push({ type: 'delete', ref: d.ref });
        }
        for (const d of exWeeks.docs) {
          if (!keepWeekIds.has(d.id)) detailOps.push({ type: 'delete', ref: d.ref });
        }
      }
    }

    if (params.pruneStale) {
      const keepTeamIds = new Set(params.teams.map((t) => sanitizeId(t.id)));
      const exTeams = await getDocs(query(collection(boardRef, 'teams'), limit(50)));
      for (const td of exTeams.docs) {
        if (!keepTeamIds.has(td.id)) {
          const [subS, subM, subW] = await Promise.all([
            getDocs(query(collection(td.ref, 'shiftTypes'), limit(100))),
            getDocs(query(collection(td.ref, 'teamMembers'), limit(200))),
            getDocs(query(collection(td.ref, 'weeks'), limit(200))),
          ]);
          subS.docs.forEach((d) => detailOps.push({ type: 'delete', ref: d.ref }));
          subM.docs.forEach((d) => detailOps.push({ type: 'delete', ref: d.ref }));
          subW.docs.forEach((d) => detailOps.push({ type: 'delete', ref: d.ref }));
          detailOps.push({ type: 'delete', ref: td.ref });
        }
      }
    }

    if (detailOps.length > 0) {
      await commitBatchedOps(detailOps);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, boardRef.path);
  }
}

export async function replaceWorkspaceWithGranMeliaSeed(
  uid: string,
  displayName: string
): Promise<void> {
  const rootPath = `users/${uid}`;
  try {
    // 1. Gather ALL existing docs across primary team and extra teams to wipe cleanly
    const deleteRefs: DocumentReference<DocumentData>[] = [];

    const collectTeamSubtree = async (teamId: string, includeTeamDoc: boolean) => {
      const [shiftsSnap, membersSnap, schedsSnap] = await Promise.all([
        getDocs(query(teamSubCollection(uid, teamId, 'shiftTypes'), where('ownerId', '==', uid), limit(200))),
        getDocs(query(teamSubCollection(uid, teamId, 'teamMembers'), where('ownerId', '==', uid), limit(200))),
        getDocs(query(teamSubCollection(uid, teamId, 'weeklySchedules'), where('ownerId', '==', uid), limit(200))),
      ]);
      shiftsSnap.docs.forEach((d) => deleteRefs.push(d.ref));
      membersSnap.docs.forEach((d) => deleteRefs.push(d.ref));
      for (const sd of schedsSnap.docs) {
        const entSnap = await getDocs(
          query(entriesCollection(uid, teamId, sd.id), where('ownerId', '==', uid), limit(400))
        );
        entSnap.docs.forEach((ed) => deleteRefs.push(ed.ref));
        deleteRefs.push(sd.ref);
      }
      if (includeTeamDoc) {
        deleteRefs.push(doc(db, 'users', uid, 'teams', sanitizeId(teamId)));
      }
    };

    await collectTeamSubtree(DEFAULT_TEAM_ID, false);
    const extraTeamsSnap = await getDocs(
      query(collection(db, 'users', uid, 'teams'), where('ownerId', '==', uid), limit(50))
    );
    for (const td of extraTeamsSnap.docs) {
      await collectTeamSubtree(td.id, true);
    }

    if (deleteRefs.length > 0) {
      await commitBatchedOps(deleteRefs.map((ref) => ({ type: 'delete' as const, ref })));
    }

    // 2. Update profile teamTitle and create extra team container docs first
    const setupOps: Array<{ type: 'set'; ref: DocumentReference<DocumentData>; data: DocumentData }> = [];
    await updateDoc(doc(db, 'users', uid), {
      displayName: (displayName.trim() || 'Administrador').slice(0, 100),
      teamTitle: GRAN_MELIA_TEAMS[0].name,
      updatedAt: serverTimestamp(),
    });

    for (const teamDef of GRAN_MELIA_TEAMS) {
      if (!teamDef.isDefault) {
        setupOps.push({
          type: 'set',
          ref: doc(db, 'users', uid, 'teams', sanitizeId(teamDef.id)),
          data: {
            ownerId: uid,
            name: teamDef.name,
            description: teamDef.description,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
    }
    if (setupOps.length > 0) {
      await commitBatchedOps(setupOps);
    }

    // 3. Seed shiftTypes, teamMembers, and weeklySchedules first
    const metaOps: Array<{ type: 'set'; ref: DocumentReference<DocumentData>; data: DocumentData }> = [];
    const entryOps: Array<{ type: 'set'; ref: DocumentReference<DocumentData>; data: DocumentData }> = [];

    const teamsForPublic: TeamGroup[] = [];
    const workspacesForPublic: Record<string, TeamWorkspaceState> = {};
    const entriesByWeekIdByTeam: Record<string, Record<string, ScheduleEntry[]>> = {};

    for (const teamDef of GRAN_MELIA_TEAMS) {
      const teamGroup: TeamGroup = {
        id: teamDef.id,
        ownerId: uid,
        name: teamDef.name,
        description: teamDef.description,
        isDefault: teamDef.isDefault,
      };
      teamsForPublic.push(teamGroup);

      const shifts: ShiftType[] = teamDef.shiftTypes.map((tpl) => {
        const sRef = teamSubDoc(uid, teamDef.id, 'shiftTypes', tpl.id);
        metaOps.push({
          type: 'set',
          ref: sRef,
          data: {
            ownerId: uid,
            name: tpl.name,
            code: tpl.code,
            startTime: tpl.startTime,
            endTime: tpl.endTime,
            color: tpl.color,
            minStaff: tpl.minStaff,
            maxStaff: tpl.maxStaff,
            sortOrder: tpl.sortOrder,
            active: tpl.active,
            ...buildNightFields(tpl),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
        return { ...tpl, ownerId: uid };
      });

      const workShiftIds = shifts.filter((s) => s.minStaff > 0 || s.startTime !== '00:00' || s.endTime !== '00:00').map((s) => s.id);
      const members: TeamMember[] = teamDef.members.map((m) => {
        const mRef = teamSubDoc(uid, teamDef.id, 'teamMembers', m.id);
        metaOps.push({
          type: 'set',
          ref: mRef,
          data: {
            ownerId: uid,
            name: m.name,
            role: m.role,
            allowedShiftIds: workShiftIds.slice(0, 20),
            preferredShiftIds: [],
            unavailableDays: [],
            maxWeeklyShifts: 5,
            notes: m.notes,
            sortOrder: clampInt(m.sortOrder, 0, 10000),
            active: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
        return {
          id: m.id,
          ownerId: uid,
          name: m.name,
          role: m.role,
          allowedShiftIds: workShiftIds.slice(0, 20),
          preferredShiftIds: [],
          unavailableDays: [],
          maxWeeklyShifts: 5,
          notes: m.notes,
          sortOrder: m.sortOrder,
          active: true,
        };
      });

      const weekBundles = buildSeedWeeksForTeam(teamDef);
      const schedules: WeeklySchedule[] = [];
      const teamWeekEntries: Record<string, ScheduleEntry[]> = {};

      for (const wb of weekBundles) {
        const wRef = teamSubDoc(uid, teamDef.id, 'weeklySchedules', wb.weekId);
        metaOps.push({
          type: 'set',
          ref: wRef,
          data: {
            ownerId: uid,
            weekStart: wb.weekStart,
            label: wb.label.slice(0, 80),
            instructions: '',
            summary: 'Importado del cuadrante original Hotel Gran Meliá Don Pepe.',
            status: 'published',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
        schedules.push({
          id: wb.weekId,
          ownerId: uid,
          weekStart: wb.weekStart,
          label: wb.label,
          instructions: '',
          summary: 'Importado del cuadrante original Hotel Gran Meliá Don Pepe.',
          status: 'published',
        });

        const builtEntries: ScheduleEntry[] = [];
        for (const e of wb.entries) {
          const eRef = entryDocRef(uid, teamDef.id, wb.weekId, e.id);
          entryOps.push({
            type: 'set',
            ref: eRef,
            data: {
              ownerId: uid,
              weekId: wb.weekId,
              dayIndex: clampInt(e.dayIndex, 0, 6),
              shiftTypeId: sanitizeId(e.shiftTypeId),
              memberId: sanitizeId(e.memberId),
              memberName: e.memberName.slice(0, 80),
              note: e.note.slice(0, 160),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
          });
          builtEntries.push({
            id: e.id,
            ownerId: uid,
            weekId: wb.weekId,
            dayIndex: e.dayIndex,
            shiftTypeId: e.shiftTypeId,
            memberId: e.memberId,
            memberName: e.memberName,
            note: e.note,
          });
        }
        teamWeekEntries[wb.weekId] = builtEntries;
      }

      workspacesForPublic[teamDef.id] = {
        team: teamGroup,
        shiftTypes: shifts,
        teamMembers: members,
        schedules,
        entries: [],
      };
      entriesByWeekIdByTeam[teamDef.id] = teamWeekEntries;
    }

    await commitBatchedOps(metaOps);
    await commitBatchedOps(entryOps);

    // 4. Publish sanitized read-only snapshot to /publicBoards/gran_melia_don_pepe
    await syncPublicWorkerBoard({
      teams: teamsForPublic,
      workspacesByTeam: workspacesForPublic,
      entriesByWeekIdByTeam,
      boardId: GRAN_MELIA_BOARD_ID,
      boardTitle: 'Horarios Hotel Gran Meliá Don Pepe',
      seedVersion: GRAN_MELIA_SEED_VERSION,
      pruneStale: true,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, rootPath);
  }
}

function groupDatesByWeek(dates: string[]): Map<string, { weekStart: string; dayIndices: number[] }> {
  const byWeek = new Map<string, { weekStart: string; dayIndices: number[] }>();
  for (const iso of dates) {
    const parsed = parseIsoDate(iso);
    const monday = getMondayOfDate(parsed);
    const weekStart = formatIsoDate(monday);
    const weekId = getWeekIdFromMonday(weekStart);
    const jsDay = parsed.getDay();
    const dayIndex = jsDay === 0 ? 6 : jsDay - 1;
    let bucket = byWeek.get(weekId);
    if (!bucket) {
      bucket = { weekStart, dayIndices: [] };
      byWeek.set(weekId, bucket);
    }
    if (!bucket.dayIndices.includes(dayIndex)) {
      bucket.dayIndices.push(dayIndex);
    }
  }
  return byWeek;
}

export async function applyDateRangeEntries(
  uid: string,
  params: {
    teamId?: string;
    member: Pick<TeamMember, 'id' | 'name'>;
    shiftTypeId: string;
    startDate: string;
    endDate: string;
    replaceExisting?: boolean;
    note?: string;
  }
): Promise<{
  updatedSchedules: WeeklySchedule[];
  updatedEntriesByWeekId: Record<string, ScheduleEntry[]>;
  appliedCount: number;
  skippedCount: number;
}> {
  const teamId = params.teamId || DEFAULT_TEAM_ID;
  const safeShiftId = sanitizeId(params.shiftTypeId);
  const safeMemberId = sanitizeId(params.member.id);
  const safeMemberName = (params.member.name.trim() || 'Trabajador').slice(0, 80);
  const safeNote = (params.note || '').trim().slice(0, 160);
  const replaceExisting = params.replaceExisting !== false;

  const dates = expandIsoDateRange(params.startDate, params.endDate, 120);
  if (dates.length === 0) {
    return { updatedSchedules: [], updatedEntriesByWeekId: {}, appliedCount: 0, skippedCount: 0 };
  }

  const byWeek = groupDatesByWeek(dates);
  const ops: Array<
    | { type: 'set'; ref: DocumentReference<DocumentData>; data: DocumentData }
    | { type: 'delete'; ref: DocumentReference<DocumentData> }
  > = [];

  const updatedSchedules: WeeklySchedule[] = [];
  const updatedEntriesByWeekId: Record<string, ScheduleEntry[]> = {};
  let appliedCount = 0;
  let skippedCount = 0;

  try {
    for (const [weekId, info] of byWeek.entries()) {
      const safeWeekId = sanitizeId(weekId);
      const scheduleRef = teamSubDoc(uid, teamId, 'weeklySchedules', safeWeekId);
      const schedSnap = await getDoc(scheduleRef);
      if (!schedSnap.exists()) {
        const label = formatWeekLabel(info.weekStart).slice(0, 80);
        ops.push({
          type: 'set',
          ref: scheduleRef,
          data: {
            ownerId: uid,
            weekStart: info.weekStart,
            label,
            instructions: '',
            summary: 'Semana creada al marcar vacaciones/ausencias.',
            status: 'draft',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
        updatedSchedules.push({
          id: safeWeekId,
          ownerId: uid,
          weekStart: info.weekStart,
          label,
          instructions: '',
          summary: 'Semana creada al marcar vacaciones/ausencias.',
          status: 'draft',
        });
      }

      const entriesCol = entriesCollection(uid, teamId, safeWeekId);
      const existingSnap = await getDocs(
        query(entriesCol, where('ownerId', '==', uid), limit(400))
      );
      const existingEntries: ScheduleEntry[] = existingSnap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: String(data.ownerId),
          weekId: safeWeekId,
          dayIndex: Number(data.dayIndex),
          shiftTypeId: String(data.shiftTypeId),
          memberId: String(data.memberId),
          memberName: String(data.memberName),
          note: String(data.note ?? ''),
        };
      });

      const targetDaySet = new Set(info.dayIndices);
      const keptEntries: ScheduleEntry[] = [];
      const occupiedDays = new Set<number>();

      for (const entry of existingEntries) {
        if (entry.memberId === safeMemberId && targetDaySet.has(entry.dayIndex)) {
          if (replaceExisting) {
            ops.push({ type: 'delete', ref: entryDocRef(uid, teamId, safeWeekId, entry.id) });
          } else {
            occupiedDays.add(entry.dayIndex);
            keptEntries.push(entry);
          }
        } else {
          keptEntries.push(entry);
        }
      }

      for (const dayIndex of info.dayIndices) {
        if (!replaceExisting && occupiedDays.has(dayIndex)) {
          skippedCount += 1;
          continue;
        }
        const entryId = sanitizeId(
          `rng_${safeMemberId.slice(0, 20)}_${safeWeekId}_${dayIndex}_${Date.now().toString(36).slice(-4)}`
        );
        const entryPayload = {
          ownerId: uid,
          weekId: safeWeekId,
          dayIndex: clampInt(dayIndex, 0, 6),
          shiftTypeId: safeShiftId,
          memberId: safeMemberId,
          memberName: safeMemberName,
          note: safeNote,
        };
        ops.push({
          type: 'set',
          ref: entryDocRef(uid, teamId, safeWeekId, entryId),
          data: {
            ...entryPayload,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
        keptEntries.push({ id: entryId, ...entryPayload });
        appliedCount += 1;
      }

      updatedEntriesByWeekId[safeWeekId] = keptEntries;
    }

    await commitBatchedOps(ops);
    return { updatedSchedules, updatedEntriesByWeekId, appliedCount, skippedCount };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/teams/${teamId}/weeklySchedules`);
  }
}

export async function clearDateRangeEntriesForMember(
  uid: string,
  params: {
    teamId?: string;
    memberId: string;
    startDate: string;
    endDate: string;
    shiftTypeIdFilter?: string;
  }
): Promise<{
  updatedEntriesByWeekId: Record<string, ScheduleEntry[]>;
  deletedCount: number;
}> {
  const teamId = params.teamId || DEFAULT_TEAM_ID;
  const safeMemberId = sanitizeId(params.memberId);
  const safeShiftFilter = params.shiftTypeIdFilter ? sanitizeId(params.shiftTypeIdFilter) : undefined;

  const dates = expandIsoDateRange(params.startDate, params.endDate, 120);
  if (dates.length === 0) {
    return { updatedEntriesByWeekId: {}, deletedCount: 0 };
  }

  const byWeek = groupDatesByWeek(dates);
  const ops: Array<{ type: 'delete'; ref: DocumentReference<DocumentData> }> = [];
  const updatedEntriesByWeekId: Record<string, ScheduleEntry[]> = {};
  let deletedCount = 0;

  try {
    for (const [weekId, info] of byWeek.entries()) {
      const safeWeekId = sanitizeId(weekId);
      const scheduleRef = teamSubDoc(uid, teamId, 'weeklySchedules', safeWeekId);
      const schedSnap = await getDoc(scheduleRef);
      if (!schedSnap.exists()) continue;

      const entriesCol = entriesCollection(uid, teamId, safeWeekId);
      const existingSnap = await getDocs(
        query(entriesCol, where('ownerId', '==', uid), limit(400))
      );
      const targetDaySet = new Set(info.dayIndices);
      const keptEntries: ScheduleEntry[] = [];

      for (const d of existingSnap.docs) {
        const data = d.data();
        const entry: ScheduleEntry = {
          id: d.id,
          ownerId: String(data.ownerId),
          weekId: safeWeekId,
          dayIndex: Number(data.dayIndex),
          shiftTypeId: String(data.shiftTypeId),
          memberId: String(data.memberId),
          memberName: String(data.memberName),
          note: String(data.note ?? ''),
        };
        const matchesMember = entry.memberId === safeMemberId && targetDaySet.has(entry.dayIndex);
        const matchesShift = !safeShiftFilter || entry.shiftTypeId === safeShiftFilter;
        if (matchesMember && matchesShift) {
          ops.push({ type: 'delete', ref: entryDocRef(uid, teamId, safeWeekId, entry.id) });
          deletedCount += 1;
        } else {
          keptEntries.push(entry);
        }
      }

      updatedEntriesByWeekId[safeWeekId] = keptEntries;
    }

    await commitBatchedOps(ops);
    return { updatedEntriesByWeekId, deletedCount };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}/teams/${teamId}/weeklySchedules`);
  }
}


