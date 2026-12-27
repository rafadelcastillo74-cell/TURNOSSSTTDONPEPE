import { ShiftType } from '../types';
import { formatWeekLabel, getMondayOfDate, getWeekIdFromMonday, formatIsoDate } from './weekUtils';

export const GRAN_MELIA_BOARD_ID = 'gran_melia_don_pepe';
export const GRAN_MELIA_SEED_VERSION = 'gran_melia_2026_12_v1';
export const GRAN_MELIA_ADMIN_EMAIL = 'rafamalmo74@gmail.com';
export const GRAN_MELIA_SSTT_TEAM_ID = 'default';
export const GRAN_MELIA_PISCINEROS_TEAM_ID = 'piscineros';

export interface SeedMember {
  id: string;
  name: string;
  role: string;
  sortOrder: number;
  notes: string;
}

export interface SeedTeamDef {
  id: string;
  name: string;
  description: string;
  isDefault: boolean;
  sortOrder: number;
  shiftTypes: Array<Omit<ShiftType, 'ownerId'>>;
  members: SeedMember[];
  // memberId -> { [YYYY-MM-DD]: shiftCode }
  dayCodes: Record<string, Record<string, string>>;
}

const ABSENCE_SHIFTS: Array<Omit<ShiftType, 'ownerId'>> = [
  {
    id: 'estado_descanso',
    name: 'Descanso',
    code: 'D',
    startTime: '00:00',
    endTime: '00:00',
    color: '#64748B',
    minStaff: 0,
    maxStaff: 50,
    sortOrder: 10,
    active: true,
    hasNightHours: false,
    nightStartTime: '00:00',
    nightEndTime: '00:00',
    nightHours: 0,
  },
  {
    id: 'estado_libre',
    name: 'Liberado',
    code: 'L',
    startTime: '00:00',
    endTime: '00:00',
    color: '#2563EB',
    minStaff: 0,
    maxStaff: 50,
    sortOrder: 11,
    active: true,
    hasNightHours: false,
    nightStartTime: '00:00',
    nightEndTime: '00:00',
    nightHours: 0,
  },
  {
    id: 'estado_vacaciones',
    name: 'Vacaciones',
    code: 'V',
    startTime: '00:00',
    endTime: '00:00',
    color: '#16A34A',
    minStaff: 0,
    maxStaff: 50,
    sortOrder: 12,
    active: true,
    hasNightHours: false,
    nightStartTime: '00:00',
    nightEndTime: '00:00',
    nightHours: 0,
  },
  {
    id: 'estado_baja_medica',
    name: 'Baja médica',
    code: 'IT',
    startTime: '00:00',
    endTime: '00:00',
    color: '#DC2626',
    minStaff: 0,
    maxStaff: 50,
    sortOrder: 13,
    active: true,
    hasNightHours: false,
    nightStartTime: '00:00',
    nightEndTime: '00:00',
    nightHours: 0,
  },
  {
    id: 'estado_baja_empresa',
    name: 'Baja empresa',
    code: 'BE',
    startTime: '00:00',
    endTime: '00:00',
    color: '#991B1B',
    minStaff: 0,
    maxStaff: 50,
    sortOrder: 14,
    active: true,
    hasNightHours: false,
    nightStartTime: '00:00',
    nightEndTime: '00:00',
    nightHours: 0,
  },
  {
    id: 'estado_permiso',
    name: 'Permiso retribuido',
    code: 'P',
    startTime: '00:00',
    endTime: '00:00',
    color: '#9333EA',
    minStaff: 0,
    maxStaff: 50,
    sortOrder: 15,
    active: true,
    hasNightHours: false,
    nightStartTime: '00:00',
    nightEndTime: '00:00',
    nightHours: 0,
  },
  {
    id: 'estado_asuntos',
    name: 'Asuntos propios',
    code: 'AP',
    startTime: '00:00',
    endTime: '00:00',
    color: '#4F46E5',
    minStaff: 0,
    maxStaff: 50,
    sortOrder: 16,
    active: true,
    hasNightHours: false,
    nightStartTime: '00:00',
    nightEndTime: '00:00',
    nightHours: 0,
  },
  {
    id: 'estado_curso',
    name: 'Curso de formación',
    code: 'C',
    startTime: '00:00',
    endTime: '00:00',
    color: '#0891B2',
    minStaff: 0,
    maxStaff: 50,
    sortOrder: 17,
    active: true,
    hasNightHours: false,
    nightStartTime: '00:00',
    nightEndTime: '00:00',
    nightHours: 0,
  },
  {
    id: 'estado_sfd',
    name: 'Salida F. discontinuo',
    code: 'SFD',
    startTime: '00:00',
    endTime: '00:00',
    color: '#475569',
    minStaff: 0,
    maxStaff: 50,
    sortOrder: 18,
    active: true,
    hasNightHours: false,
    nightStartTime: '00:00',
    nightEndTime: '00:00',
    nightHours: 0,
  },
  {
    id: 'estado_festivo',
    name: 'Festivo',
    code: 'F',
    startTime: '00:00',
    endTime: '00:00',
    color: '#DB2777',
    minStaff: 0,
    maxStaff: 50,
    sortOrder: 19,
    active: true,
    hasNightHours: false,
    nightStartTime: '00:00',
    nightEndTime: '00:00',
    nightHours: 0,
  },
  {
    id: 'estado_ausencia_inj',
    name: 'Ausencia injustificada',
    code: 'AI',
    startTime: '00:00',
    endTime: '00:00',
    color: '#BE123C',
    minStaff: 0,
    maxStaff: 50,
    sortOrder: 20,
    active: true,
    hasNightHours: false,
    nightStartTime: '00:00',
    nightEndTime: '00:00',
    nightHours: 0,
  },
];

const SSTT_SHIFTS: Array<Omit<ShiftType, 'ownerId'>> = [
  {
    id: 'sstt_m',
    name: 'Mañana',
    code: 'M',
    startTime: '08:00',
    endTime: '16:00',
    color: '#0284C7',
    minStaff: 1,
    maxStaff: 15,
    sortOrder: 1,
    active: true,
    hasNightHours: false,
    nightStartTime: '00:00',
    nightEndTime: '00:00',
    nightHours: 0,
  },
  {
    id: 'sstt_m49',
    name: 'Mañana Hab. 2049',
    code: 'M49',
    startTime: '08:00',
    endTime: '16:00',
    color: '#0369A1',
    minStaff: 0,
    maxStaff: 6,
    sortOrder: 2,
    active: true,
    hasNightHours: false,
    nightStartTime: '00:00',
    nightEndTime: '00:00',
    nightHours: 0,
  },
  {
    id: 'sstt_m63',
    name: 'Mañana Z. Com. 2063',
    code: 'M63',
    startTime: '08:00',
    endTime: '16:00',
    color: '#0EA5E9',
    minStaff: 0,
    maxStaff: 6,
    sortOrder: 3,
    active: true,
    hasNightHours: false,
    nightStartTime: '00:00',
    nightEndTime: '00:00',
    nightHours: 0,
  },
  {
    id: 'sstt_t',
    name: 'Tarde',
    code: 'T',
    startTime: '16:00',
    endTime: '00:00',
    color: '#D97706',
    minStaff: 0,
    maxStaff: 8,
    sortOrder: 4,
    active: true,
    hasNightHours: true,
    nightStartTime: '22:00',
    nightEndTime: '06:00',
    nightHours: 2,
  },
  {
    id: 'sstt_t49',
    name: 'Tarde Hab. 2049',
    code: 'T49',
    startTime: '16:00',
    endTime: '00:00',
    color: '#B45309',
    minStaff: 0,
    maxStaff: 6,
    sortOrder: 5,
    active: true,
    hasNightHours: true,
    nightStartTime: '22:00',
    nightEndTime: '06:00',
    nightHours: 2,
  },
  {
    id: 'sstt_t63',
    name: 'Tarde Z. Com. 2063',
    code: 'T63',
    startTime: '16:00',
    endTime: '00:00',
    color: '#EA580C',
    minStaff: 0,
    maxStaff: 6,
    sortOrder: 6,
    active: true,
    hasNightHours: true,
    nightStartTime: '22:00',
    nightEndTime: '06:00',
    nightHours: 2,
  },
  {
    id: 'sstt_tn',
    name: 'Tarde-Noche',
    code: 'TN',
    startTime: '20:00',
    endTime: '04:00',
    color: '#7C3AED',
    minStaff: 0,
    maxStaff: 4,
    sortOrder: 7,
    active: true,
    hasNightHours: true,
    nightStartTime: '22:00',
    nightEndTime: '06:00',
    nightHours: 6,
  },
  {
    id: 'sstt_n',
    name: 'Noche',
    code: 'N',
    startTime: '00:00',
    endTime: '08:00',
    color: '#0F766E',
    minStaff: 0,
    maxStaff: 4,
    sortOrder: 8,
    active: true,
    hasNightHours: true,
    nightStartTime: '22:00',
    nightEndTime: '06:00',
    nightHours: 6,
  },
  ...ABSENCE_SHIFTS,
];

const PISCINEROS_SHIFTS: Array<Omit<ShiftType, 'ownerId'>> = [
  {
    id: 'pisc_m',
    name: 'Piscina Mañana',
    code: 'M',
    startTime: '08:00',
    endTime: '16:00',
    color: '#0284C7',
    minStaff: 1,
    maxStaff: 6,
    sortOrder: 1,
    active: true,
    hasNightHours: false,
    nightStartTime: '00:00',
    nightEndTime: '00:00',
    nightHours: 0,
  },
  {
    id: 'pisc_ms',
    name: 'Piscina Mañana Solo',
    code: 'MS',
    startTime: '09:00',
    endTime: '17:00',
    color: '#0D9488',
    minStaff: 0,
    maxStaff: 4,
    sortOrder: 2,
    active: true,
    hasNightHours: false,
    nightStartTime: '00:00',
    nightEndTime: '00:00',
    nightHours: 0,
  },
  {
    id: 'pisc_mt',
    name: 'Piscina Tarde MT',
    code: 'MT',
    startTime: '10:00',
    endTime: '18:00',
    color: '#D97706',
    minStaff: 0,
    maxStaff: 6,
    sortOrder: 3,
    active: true,
    hasNightHours: false,
    nightStartTime: '00:00',
    nightEndTime: '00:00',
    nightHours: 0,
  },
  {
    id: 'pisc_t',
    name: 'Piscina Tarde T',
    code: 'T',
    startTime: '15:00',
    endTime: '23:00',
    color: '#EA580C',
    minStaff: 0,
    maxStaff: 4,
    sortOrder: 4,
    active: true,
    hasNightHours: true,
    nightStartTime: '22:00',
    nightEndTime: '06:00',
    nightHours: 1,
  },
  ...ABSENCE_SHIFTS,
];

function expandMonth(year: number, month1: number, tokens: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const mm = String(month1).padStart(2, '0');
  tokens.forEach((tok, idx) => {
    const clean = tok.trim();
    if (!clean || clean === '-') return;
    const dd = String(idx + 1).padStart(2, '0');
    out[`${year}-${mm}-${dd}`] = clean;
  });
  return out;
}

function mergeRows(...maps: Array<Record<string, string>>): Record<string, string> {
  return Object.assign({}, ...maps);
}

// Diciembre 2026 (Mar 1 .. Jue 31)
// Enero 2027 (Vie 1 .. Dom 31 — el encabezado del papel ponía 2026 por errata, pero 1=V, 2=S, 3=D corresponde a enero 2027 y continúa del 31/12/2026)

const SSTT_MEMBERS: SeedMember[] = [
  { id: 'sstt_angel_perez', name: 'Ángel Pérez', role: 'Responsable', sortOrder: 0, notes: '' },
  { id: 'sstt_jm_notario', name: 'José Manuel Notario', role: 'Servicio Técnico', sortOrder: 1, notes: '' },
  { id: 'sstt_antonio_ruiz', name: 'Antonio Ruiz', role: 'Servicio Técnico', sortOrder: 2, notes: '' },
  { id: 'sstt_pedro_garcia', name: 'Pedro J. García', role: 'Servicio Técnico', sortOrder: 3, notes: '' },
  { id: 'sstt_mhamed_hamdany', name: 'Mhamed Hamdany', role: 'Servicio Técnico', sortOrder: 4, notes: '' },
  { id: 'sstt_salvador_camino', name: 'Salvador Camino', role: 'Servicio Técnico', sortOrder: 5, notes: '' },
  { id: 'sstt_fj_larrondo', name: 'F. Javier Larrondo', role: 'Servicio Técnico', sortOrder: 6, notes: '' },
  { id: 'sstt_marcos_crosio', name: 'Marcos David Crosio', role: 'Servicio Técnico', sortOrder: 7, notes: '' },
  { id: 'sstt_fj_martin', name: 'F. Javier Martín', role: 'Servicio Técnico', sortOrder: 8, notes: '' },
  { id: 'sstt_jm_chinchilla', name: 'José M. Chinchilla', role: 'Servicio Técnico', sortOrder: 9, notes: '' },
  { id: 'sstt_carlos_luna', name: 'Carlos Luna', role: 'Servicio Técnico', sortOrder: 10, notes: '' },
  { id: 'sstt_isidoro_mena', name: 'Isidoro Mena', role: 'Servicio Técnico', sortOrder: 11, notes: '' },
];

const SSTT_DAY_CODES: Record<string, Record<string, string>> = {
  sstt_angel_perez: mergeRows(
    expandMonth(2026, 12, [
      'M','M','M','M','D','D','M','M','M','M','M','D','D','M','M','M','M','M','D','D','M','M','M','D','D','M','M','M','M','M','M',
    ]),
    expandMonth(2027, 1, [
      'D','D','D','M','M','M','M','M','D','D',
    ])
  ),
  sstt_jm_notario: mergeRows(
    expandMonth(2026, 12, [
      'L','M','M','M','D','D','M','M','M','L','L','D','D','L','L','L','M','M','D','D','M','M','L','D','D','M','M','M','L','L','D',
    ]),
    expandMonth(2027, 1, [
      'M','M','M',
    ])
  ),
  sstt_antonio_ruiz: mergeRows(
    expandMonth(2026, 12, [
      'M','M','M','L','D','D','M','M','M','M','L','D','D','M','M','M','M','M','D','D','M','M','M','D','D','M49','M49','M49','D','D','M49',
    ]),
    expandMonth(2027, 1, [
      'M63','M63','M63','M63','D','D','M63','M63','M63','M63',
    ])
  ),
  sstt_pedro_garcia: mergeRows(
    expandMonth(2026, 12, [
      'M','M','M','M','D','D','M','M','M','M','M','D','D','M','M','M','M','M','D','D','M','M','M','D','D','M','M','M','M','M','M',
    ]),
    expandMonth(2027, 1, [
      'L','D','D','M','M63','M63','M','M','D','D',
    ])
  ),
  sstt_mhamed_hamdany: mergeRows(
    expandMonth(2026, 12, [
      'M','M','M','M','D','D','M','M','M','M','M','D','D','M','M','M','M','M','D','D','M','M','M','D','D','T63','T63','T63','T63','T63','T63',
    ]),
    expandMonth(2027, 1, [
      'D','D','M49','M63','D','D','T63','T63','T63','T63',
    ])
  ),
  sstt_salvador_camino: mergeRows(
    expandMonth(2026, 12, [
      'V','V','AP','M','D','D','M','M','M','M','M','D','D','M','M','M','M','M','D','D','M','M','M','D','D','T49','T49','T49','T49','D','D',
    ]),
    expandMonth(2027, 1, [
      'M49','M49','M49','M49','M49','M49','D','D','N','N',
    ])
  ),
  sstt_fj_larrondo: mergeRows(
    expandMonth(2026, 12, [
      'M','M','M','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','M','M','M','D','D','N','N','N','N',
    ]),
    expandMonth(2027, 1, [
      'N','D','D','N','N','N','N','N','D','D',
    ])
  ),
  sstt_marcos_crosio: mergeRows(
    expandMonth(2026, 12, [
      'M','M','M','M','D','D','M','M','M','M','M','D','D','M','M','M','M','M','D','D','M','M','M','D','D','M63','M63','M63','M63','M63','D',
    ]),
    expandMonth(2027, 1, [
      'D','N','N','V','V','V','V','V','V','V',
    ])
  ),
  sstt_fj_martin: mergeRows(
    expandMonth(2026, 12, [
      'IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT','IT',
    ]),
    expandMonth(2027, 1, [
      'IT','IT','IT','IT','IT','IT','IT','IT','IT','IT',
    ])
  ),
  sstt_jm_chinchilla: mergeRows(
    expandMonth(2026, 12, [
      '-','-','-','-','-','-','-','-','-','-','-','-','-','-','-','-','-','-','-','-','M','M','M','D','D','M','M','D','D','T49','T49',
    ]),
    expandMonth(2027, 1, [
      'T63','T63','T63','T63','T63','T63','D','D','M49','M49',
    ])
  ),
  sstt_carlos_luna: mergeRows(
    expandMonth(2026, 12, [
      'M','M','M','M','D','D','M','M','M','M','M','D','D','M','M','M','M','M','D','D','M','M','M','D','D','M','M','D','D','M','M',
    ]),
    expandMonth(2027, 1, [
      'M','M','M','M','D','D','T49','T49','T49','T49',
    ])
  ),
  sstt_isidoro_mena: mergeRows(
    expandMonth(2026, 12, [
      'M','M','M','M','D','D','M','M','M','M','M','D','D','M','M','M','M','M','D','D','M','M','M','D','D','M','M','M','D','D','M',
    ]),
    expandMonth(2027, 1, [
      'T49','T49','T49','T49','T49','T49','D','D','M','M',
    ])
  ),
};

const PISCINEROS_MEMBERS: SeedMember[] = [
  { id: 'pisc_rafael_castillo', name: 'Rafael del Castillo', role: 'Piscinero', sortOrder: 0, notes: '' },
  { id: 'pisc_raul_gutierrez', name: 'Raúl Gutiérrez', role: 'Piscinero', sortOrder: 1, notes: '' },
  { id: 'pisc_adrian_cabello', name: 'Adrián F. Cabello', role: 'Piscinero', sortOrder: 2, notes: '' },
  { id: 'pisc_alvaro_pena', name: 'Álvaro Peña', role: 'Piscinero', sortOrder: 3, notes: '' },
];

const PISCINEROS_DAY_CODES: Record<string, Record<string, string>> = {
  pisc_rafael_castillo: mergeRows(
    expandMonth(2026, 12, [
      'M','M','M','M','D','D','M','M','M','M','M','D','D','AP','M','M','M','M','D','D','M','M','M','D','D','M','M','M','M','M','M',
    ]),
    expandMonth(2027, 1, [
      'M','D','D','D','D','MT','MT','MT','MT','MT','MT','MT','D','D','M','M','M','M','M','M','D','D',
    ])
  ),
  pisc_raul_gutierrez: mergeRows(
    expandMonth(2026, 12, [
      'M','M','M','M','D','D','M','M','M','M','M','D','D','M','M','M','M','M','D','D','M','M','AP','D','D','M','M','MT','MT','D','D',
    ]),
    expandMonth(2027, 1, [
      'M','M','M','M','M','M','D','D','M','M','M','M','M','M',
    ])
  ),
  pisc_adrian_cabello: mergeRows(
    expandMonth(2026, 12, [
      'M','M','M','M','D','D','M','M','M','M','M','D','D','M','M','AP','M','M','D','D','M','M','M','D','D','M','M','MT','MT','MT','D',
    ]),
    expandMonth(2027, 1, [
      'D','MT','MT','MT','MT','MT','MT','MT','D','D',
    ])
  ),
  pisc_alvaro_pena: mergeRows(
    expandMonth(2026, 12, [
      'M','M','M','M','D','D','M','M','M','M','M','D','D','V','AP','M','M','M','D','D','M','M','M','D','D','M','M','D','D','MT','MT',
    ]),
    expandMonth(2027, 1, [
      'MT','MT','MT','MT','D','D','M','M','M','M',
    ])
  ),
};

export const GRAN_MELIA_TEAMS: SeedTeamDef[] = [
  {
    id: GRAN_MELIA_SSTT_TEAM_ID,
    name: 'Servicio Técnico',
    description: 'SS.TT — Hotel Gran Meliá Don Pepe (Ext. 2049 / 2063)',
    isDefault: true,
    sortOrder: 0,
    shiftTypes: SSTT_SHIFTS,
    members: SSTT_MEMBERS,
    dayCodes: SSTT_DAY_CODES,
  },
  {
    id: GRAN_MELIA_PISCINEROS_TEAM_ID,
    name: 'Piscineros',
    description: 'Socorristas / Pool Concierge — Ext. 2035',
    isDefault: false,
    sortOrder: 1,
    shiftTypes: PISCINEROS_SHIFTS,
    members: PISCINEROS_MEMBERS,
    dayCodes: PISCINEROS_DAY_CODES,
  },
];

export interface SeedWeekBundle {
  weekId: string;
  weekStart: string;
  label: string;
  entries: Array<{
    id: string;
    dayIndex: number;
    shiftTypeId: string;
    memberId: string;
    memberName: string;
    note: string;
  }>;
}

export function buildSeedWeeksForTeam(team: SeedTeamDef): SeedWeekBundle[] {
  const shiftIdByCode = new Map(team.shiftTypes.map((s) => [s.code.toUpperCase(), s.id]));
  const memberById = new Map(team.members.map((m) => [m.id, m]));
  const weeks = new Map<string, SeedWeekBundle>();

  for (const [memberId, datesMap] of Object.entries(team.dayCodes)) {
    const member = memberById.get(memberId);
    if (!member) continue;
    for (const [iso, rawCode] of Object.entries(datesMap)) {
      const code = rawCode.trim().toUpperCase();
      const shiftTypeId = shiftIdByCode.get(code);
      if (!shiftTypeId) continue;

      const [y, m, d] = iso.split('-').map(Number);
      const dt = new Date(y, m - 1, d);
      const jsDay = dt.getDay();
      const dayIndex = jsDay === 0 ? 6 : jsDay - 1;
      const mondayIso = formatIsoDate(getMondayOfDate(dt));
      const weekId = getWeekIdFromMonday(mondayIso);

      let bundle = weeks.get(weekId);
      if (!bundle) {
        bundle = {
          weekId,
          weekStart: mondayIso,
          label: formatWeekLabel(mondayIso),
          entries: [],
        };
        weeks.set(weekId, bundle);
      }

      bundle.entries.push({
        id: `e_${memberId}_${iso.replace(/-/g, '')}`,
        dayIndex,
        shiftTypeId,
        memberId,
        memberName: member.name,
        note: '',
      });
    }
  }

  return Array.from(weeks.values()).sort((a, b) => a.weekStart.localeCompare(b.weekStart));
}
