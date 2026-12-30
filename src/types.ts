export type DayKey = 'lun' | 'mar' | 'mie' | 'jue' | 'vie' | 'sab' | 'dom';

export interface TeamGroup {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  isDefault?: boolean;
}

export interface ShiftType {
  id: string;
  ownerId: string;
  name: string;
  code: string;
  startTime: string;
  endTime: string;
  color: string;
  minStaff: number;
  maxStaff: number;
  sortOrder: number;
  active: boolean;
  hasNightHours?: boolean;
  nightStartTime?: string;
  nightEndTime?: string;
  nightHours?: number;
}

export type ContractType = 'fijo' | 'fijo_discontinuo';
export type HolidayMunicipality = 'marbella' | 'malaga';

export interface TeamMember {
  id: string;
  ownerId: string;
  name: string;
  role: string;
  allowedShiftIds: string[];
  preferredShiftIds: string[];
  unavailableDays: DayKey[];
  maxWeeklyShifts: number;
  notes: string;
  sortOrder?: number;
  active: boolean;
  contractType?: ContractType;
  contractStartDate?: string;
  contractEndDate?: string;
  holidayMunicipality?: HolidayMunicipality;
  vacationBaseDays?: number;
  holidayRestDays?: number;
  extraVacationDays?: number;
}

export type RotationMode =
  | 'auto'
  | 'weekly_same_shift'
  | 'balance_mixed'
  | 'fixed_shift_rotate_rest';

export interface RotationOptions {
  rotationMode: RotationMode;
  balanceTardes: boolean;
  balanceMorningNight: boolean;
  balanceWeekends: boolean;
  respectConstraints: boolean;
  avoidNightToMorning: boolean;
  consecutiveRestDays: boolean;
  markRestWithFreeCode: boolean;
  cargoCoverageRule: string;
  excludeFromTardesMemberIds: string[];
}

export interface ShiftTimeOverride {
  startTime: string;
  endTime: string;
}

export interface WeeklySchedule {
  id: string;
  ownerId: string;
  weekStart: string;
  label: string;
  instructions: string;
  summary: string;
  status: 'draft' | 'published';
  shiftOverrides?: Record<string, ShiftTimeOverride>;
}

export interface ScheduleEntry {
  id: string;
  ownerId: string;
  weekId: string;
  dayIndex: number;
  shiftTypeId: string;
  memberId: string;
  memberName: string;
  note: string;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  teamTitle: string;
}

export interface CriteriaQuestion {
  id: string;
  question: string;
  quickOptions: string[];
}

export type ActiveTab = 'cuadrante' | 'equipo' | 'turnos' | 'historial';

export interface TeamWorkspaceState {
  team: TeamGroup;
  shiftTypes: ShiftType[];
  teamMembers: TeamMember[];
  schedules: WeeklySchedule[];
  entries: ScheduleEntry[];
}
