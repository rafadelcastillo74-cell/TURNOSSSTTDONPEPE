import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { ScheduleEntry, ShiftType, TeamMember } from '../types';
import {
  computeShiftNightHours,
  DAYS_META,
  formatHoursLabel,
  formatWeekLabel,
  getWeekDates,
  isAbsenceOrOffShift,
  MonthWeekRow,
} from './weekUtils';

export type PdfPaperFormat = 'a4' | 'a3';
export type PdfScaleMode = 'auto' | 'compact' | 'large';

export interface WeekPdfPayload {
  teamName: string;
  weekId: string;
  weekStart: string;
  label: string;
  status: 'draft' | 'published';
  summary?: string;
  selectedShiftTypes: ShiftType[];
  teamMembers: TeamMember[];
  entries: ScheduleEntry[];
}

export interface PdfExportOptions {
  pages: WeekPdfPayload[];
  includeWorkerSummary: boolean;
  includeNotes: boolean;
  paperFormat?: PdfPaperFormat;
  scaleMode?: PdfScaleMode;
}

export interface MonthPdfTeamPage {
  teamName: string;
  monthLabel: string;
  teamMembers?: TeamMember[];
  baseShiftTypes?: ShiftType[];
  selectedShiftTypes?: ShiftType[];
  weeks: Array<{
    row: MonthWeekRow;
    shiftTypes: ShiftType[];
    entries: ScheduleEntry[];
  }>;
}

export interface MonthPdfExportOptions {
  paperFormat?: PdfPaperFormat;
  scaleMode?: PdfScaleMode;
  includeLegend?: boolean;
}

interface PageSpec {
  format: PdfPaperFormat;
  label: string;
  pageW: number;
  pageH: number;
  marginX: number;
  contentW: number;
  headerY: number;
  dividerY: number;
  safeBottomY: number;
  footerY: number;
}

const MM_PER_PT = 0.352778;

function getPageSpec(paperFormat: PdfPaperFormat): PageSpec {
  if (paperFormat === 'a3') {
    const pageW = 420;
    const marginX = 7;
    return {
      format: 'a3',
      label: 'A3 apaisado',
      pageW,
      pageH: 297,
      marginX,
      contentW: pageW - marginX * 2, // 406mm
      headerY: 11.5,
      dividerY: 14.2,
      safeBottomY: 285,
      footerY: 291,
    };
  }
  // Default: A4 landscape (297mm x 210mm)
  const pageW = 297;
  const marginX = 5;
  return {
    format: 'a4',
    label: 'A4 apaisado',
    pageW,
    pageH: 210,
    marginX,
    contentW: pageW - marginX * 2, // 287mm
    headerY: 9.2,
    dividerY: 11.2,
    safeBottomY: 201,
    footerY: 205.5,
  };
}

function getScaleMultiplier(scaleMode: PdfScaleMode): { maxCap: number; factor: number } {
  if (scaleMode === 'compact') return { maxCap: 0.84, factor: 0.84 };
  if (scaleMode === 'large') return { maxCap: 1.25, factor: 1.22 };
  return { maxCap: 1.0, factor: 1.0 };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [79, 70, 229];
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return [79, 70, 229];
  return [r, g, b];
}

function blendWithWhite(rgb: [number, number, number], ratio = 0.16): [number, number, number] {
  return [
    Math.round(255 - (255 - rgb[0]) * ratio),
    Math.round(255 - (255 - rgb[1]) * ratio),
    Math.round(255 - (255 - rgb[2]) * ratio),
  ];
}

function buildSharedLegendText(shiftLists: ShiftType[][]): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const list of shiftLists) {
    const sorted = [...list].sort((a, b) => a.sortOrder - b.sortOrder);
    for (const s of sorted) {
      const label = isAbsenceOrOffShift(s)
        ? `${s.code}=${s.name}`
        : `${s.code}=${s.name}(${s.startTime}-${s.endTime})`;
      const key = `${s.code}|${s.startTime}|${s.endTime}|${s.name}`;
      if (!seen.has(key)) {
        seen.add(key);
        parts.push(label);
      }
    }
  }
  return parts.join(' · ');
}

function estimateTableHeight(
  doc: jsPDF,
  head: string[],
  body: string[][],
  colWidths: number[],
  fontSize: number,
  padX: number,
  padY: number,
  headFontSize = fontSize,
  headPadY = padY,
  lineHeightFactor = 1.24
): number {
  doc.setFontSize(headFontSize);
  doc.setFont('helvetica', 'bold');
  let headMaxLines = 1;
  head.forEach((cell, idx) => {
    const availW = Math.max(1.2, (colWidths[idx] ?? 10) - padX * 2);
    const lines = String(cell || '')
      .split('\n')
      .reduce((acc, part) => acc + Math.max(1, doc.splitTextToSize(part, availW).length), 0);
    if (lines > headMaxLines) headMaxLines = lines;
  });
  let total = headMaxLines * headFontSize * MM_PER_PT * lineHeightFactor + headPadY * 2 + 0.45;

  doc.setFontSize(fontSize);
  doc.setFont('helvetica', 'normal');
  for (const row of body) {
    let rowMaxLines = 1;
    row.forEach((cell, idx) => {
      const availW = Math.max(1.2, (colWidths[idx] ?? 10) - padX * 2);
      const lines = String(cell || '')
        .split('\n')
        .reduce((acc, part) => acc + Math.max(1, doc.splitTextToSize(part, availW).length), 0);
      if (lines > rowMaxLines) rowMaxLines = lines;
    });
    total += rowMaxLines * fontSize * MM_PER_PT * lineHeightFactor + padY * 2 + 0.32;
  }
  return total;
}

function makeExactWidths(totalW: number, raw: number[]): number[] {
  const sumRaw = raw.reduce((a, b) => a + b, 0) || 1;
  const scaled = raw.map((w) => Math.floor(((w / sumRaw) * totalW) * 100) / 100);
  const used = scaled.slice(0, -1).reduce((a, b) => a + b, 0);
  scaled[scaled.length - 1] = Math.max(2, Number((totalW - used).toFixed(2)));
  return scaled;
}

function clampTableMetrics(
  doc: jsPDF,
  head: string[],
  body: string[][],
  colWidths: number[],
  maxHeight: number,
  initial: { font: number; padX: number; padY: number },
  minFont = 2.8
): { font: number; padX: number; padY: number; height: number } {
  let font = initial.font;
  let padX = initial.padX;
  let padY = initial.padY;

  for (let i = 0; i < 28; i++) {
    const h = estimateTableHeight(doc, head, body, colWidths, font, padX, padY);
    if (h <= maxHeight) {
      return { font, padX, padY, height: h };
    }
    font = Math.max(minFont, Number((font * 0.9).toFixed(2)));
    padY = Math.max(0.12, Number((padY * 0.78).toFixed(2)));
    padX = Math.max(0.18, Number((padX * 0.88).toFixed(2)));
  }

  return {
    font,
    padX,
    padY,
    height: estimateTableHeight(doc, head, body, colWidths, font, padX, padY),
  };
}

interface BuiltWeekBlock {
  page: WeekPdfPayload;
  weekLabel: string;
  statusLabel: string;
  sortedShifts: ShiftType[];
  allRowsMembers: TeamMember[];
  headRow: string[];
  bodyRows: string[][];
  memberRowsCount: number;
  cellPrimaryShift: Array<Array<ShiftType | null>>;
  wantSummary: boolean;
  includeNightCol: boolean;
  summaryHead: string[];
  summaryBody: string[][];
}

function buildWeekBlock(
  page: WeekPdfPayload,
  includeWorkerSummary: boolean
): BuiltWeekBlock {
  const sortedShifts = [...page.selectedShiftTypes].sort((a, b) => a.sortOrder - b.sortOrder);
  const shiftById = new Map(sortedShifts.map((s) => [s.id, s]));
  const selectedShiftIds = new Set(sortedShifts.map((s) => s.id));
  const workShifts = sortedShifts.filter((s) => !isAbsenceOrOffShift(s));

  const activeMembers = page.teamMembers.filter((m) => m.active);
  const knownMemberIds = new Set(activeMembers.map((m) => m.id));
  const extraMembers: TeamMember[] = [];
  for (const entry of page.entries) {
    if (!knownMemberIds.has(entry.memberId)) {
      knownMemberIds.add(entry.memberId);
      extraMembers.push({
        id: entry.memberId,
        ownerId: entry.ownerId,
        name: entry.memberName,
        role: '',
        allowedShiftIds: [],
        preferredShiftIds: [],
        unavailableDays: [],
        maxWeeklyShifts: 5,
        notes: '',
        active: true,
      });
    }
  }
  const allRowsMembers = [...activeMembers, ...extraMembers];
  const weekDates = getWeekDates(page.weekStart);
  const weekLabel = page.label || formatWeekLabel(page.weekStart);
  const statusLabel = page.status === 'published' ? 'Publicada' : 'Borrador';

  const headRow = [
    'Persona',
    ...weekDates.map((d) => `${d.short.slice(0, 2)} ${d.dayNumber}`),
    'Tr.',
  ];

  const cellPrimaryShift: Array<Array<ShiftType | null>> = [];
  const memberRows = allRowsMembers.map((member) => {
    const memberShiftRefs: Array<ShiftType | null> = [];
    let workCount = 0;

    const dayCells = weekDates.map((day) => {
      const cellEntries = page.entries.filter(
        (e) =>
          e.memberId === member.id &&
          e.dayIndex === day.dayIndex &&
          selectedShiftIds.has(e.shiftTypeId)
      );
      if (cellEntries.length === 0) {
        memberShiftRefs.push(null);
        return '—';
      }
      const firstShift = shiftById.get(cellEntries[0].shiftTypeId) ?? null;
      memberShiftRefs.push(firstShift);
      const codes = cellEntries.map((e) => {
        const s = shiftById.get(e.shiftTypeId);
        if (s && !isAbsenceOrOffShift(s)) workCount += 1;
        const base = s ? s.code : e.shiftTypeId;
        return e.note ? `${base}(${e.note})` : base;
      });
      return codes.join('/');
    });

    cellPrimaryShift.push(memberShiftRefs);
    const nameLabel = member.role ? `${member.name} (${member.role})` : member.name;
    return [nameLabel, ...dayCells, `${workCount}/${member.maxWeeklyShifts}`];
  });

  const coverageRow = [
    'Cobertura',
    ...weekDates.map((day) => {
      const parts = workShifts
        .map((s) => {
          const count = page.entries.filter(
            (e) => e.dayIndex === day.dayIndex && e.shiftTypeId === s.id
          ).length;
          return count > 0 ? `${s.code}:${count}` : '';
        })
        .filter(Boolean);
      return parts.length > 0 ? parts.join(' ') : '0';
    }),
    '',
  ];

  const bodyRows =
    memberRows.length > 0
      ? [...memberRows, coverageRow]
      : [['Sin personal activo', '—', '—', '—', '—', '—', '—', '—', '0/0']];

  const wantSummary =
    includeWorkerSummary && allRowsMembers.length > 0 && sortedShifts.length > 0;
  const includeNightCol = sortedShifts.some((s) => s.hasNightHours && !isAbsenceOrOffShift(s));
  const summaryHead = wantSummary
    ? [
        'Persona',
        ...sortedShifts.map((s) => s.code),
        ...(includeNightCol ? ['Noct.'] : []),
        'Tr.',
      ]
    : [];
  const summaryBody = wantSummary
    ? allRowsMembers.map((member) => {
        const mEntries = page.entries.filter((e) => e.memberId === member.id);
        const counts = sortedShifts.map(
          (s) => mEntries.filter((e) => e.shiftTypeId === s.id).length
        );
        const workTotal = workShifts.reduce(
          (acc, s) => acc + mEntries.filter((e) => e.shiftTypeId === s.id).length,
          0
        );
        const nightTotal = mEntries.reduce((acc, e) => {
          const sh = shiftById.get(e.shiftTypeId);
          return acc + (sh ? computeShiftNightHours(sh) : 0);
        }, 0);
        const summaryLabel = member.role ? `${member.name} (${member.role})` : member.name;
        return [
          summaryLabel,
          ...counts.map((c) => (c > 0 ? String(c) : '—')),
          ...(includeNightCol ? [nightTotal > 0 ? formatHoursLabel(nightTotal) : '—'] : []),
          `${workTotal}/${member.maxWeeklyShifts}`,
        ];
      })
    : [];

  return {
    page,
    weekLabel,
    statusLabel,
    sortedShifts,
    allRowsMembers,
    headRow,
    bodyRows,
    memberRowsCount: memberRows.length,
    cellPrimaryShift,
    wantSummary,
    includeNightCol,
    summaryHead,
    summaryBody,
  };
}

function getMainColWidths(blockW: number): number[] {
  const nameRatio = blockW >= 220 ? 0.22 : blockW >= 130 ? 0.27 : 0.30;
  const workRatio = blockW >= 220 ? 0.065 : 0.085;
  const nameW = Math.max(22, Math.min(72, Math.floor(blockW * nameRatio * 100) / 100));
  const workW = Math.max(8, Math.min(22, Math.floor(blockW * workRatio * 100) / 100));
  const dayW = Math.floor(((blockW - nameW - workW) / 7) * 100) / 100;
  const adjustedWorkW = Number((blockW - nameW - dayW * 7).toFixed(2));
  return [nameW, dayW, dayW, dayW, dayW, dayW, dayW, dayW, adjustedWorkW];
}

function getSummaryColWidths(
  blockW: number,
  shiftCount: number,
  includeNightCol: boolean
): number[] {
  const nameW = Math.max(
    18,
    Math.min(blockW >= 220 ? 64 : 42, Math.floor(blockW * (shiftCount >= 18 ? 0.2 : 0.24) * 100) / 100)
  );
  const nightW = includeNightCol ? Math.max(7.5, Math.min(16, blockW * 0.055)) : 0;
  const workW = Math.max(7.5, Math.min(16, blockW * 0.055));
  const shiftArea = Math.max(shiftCount * 3.2, blockW - nameW - nightW - workW);
  const raw = [
    nameW,
    ...Array.from({ length: shiftCount }, () => shiftArea / Math.max(1, shiftCount)),
    ...(includeNightCol ? [nightW] : []),
    workW,
  ];
  return makeExactWidths(blockW, raw);
}

interface SinglePageGridPlan {
  cols: number;
  colW: number;
  colGap: number;
  rowGap: number;
  mainFont: number;
  mainPadX: number;
  mainPadY: number;
  sumFont: number;
  sumPadX: number;
  sumPadY: number;
  showSummary: boolean;
  blockHeaderH: number;
  noteLinesPerBlock: number[];
  effectiveRowHeights: number[];
  score: number;
}

function evaluateGridPlan(params: {
  doc: jsPDF;
  blocks: BuiltWeekBlock[];
  cols: number;
  contentW: number;
  availH: number;
  includeNotes: boolean;
  allowSummary: boolean;
  scaleMode: PdfScaleMode;
  isA3: boolean;
}): SinglePageGridPlan {
  const { doc, blocks, cols, contentW, availH, includeNotes, allowSummary, scaleMode, isA3 } = params;
  const colGap = cols === 1 ? 0 : cols === 2 ? (isA3 ? 6 : 4) : isA3 ? 4.5 : 3;
  const rowGap = blocks.length > cols ? (blocks.length > 4 ? 2.4 : 3.2) : 0;
  const colW = Math.floor(((contentW - colGap * (cols - 1)) / cols) * 100) / 100;
  const rowsCount = Math.ceil(blocks.length / cols);

  const mainColWidths = getMainColWidths(colW);
  const mult = getScaleMultiplier(scaleMode);

  // Header height for each block (single line title when multi-block)
  const blockHeaderH = blocks.length === 1 ? 0 : isA3 ? 4.4 : 3.8;
  const totalRowGaps = Math.max(0, rowsCount - 1) * rowGap;
  const availForRows = Math.max(18, availH - totalRowGaps);

  // Pre-compute optional note line counts for this column width
  const noteFontSize = isA3 ? 6.6 : cols === 1 ? 6.2 : 5.0;
  doc.setFontSize(noteFontSize);
  const noteLinesPerBlock = blocks.map((b) => {
    if (!includeNotes || !b.page.summary?.trim()) return 0;
    const maxL = blocks.length >= 3 ? 1 : 2;
    return Math.min(maxL, doc.splitTextToSize(b.page.summary.trim(), colW).length);
  });

  // Base candidate font sizes from largest readable down to ultra-compact
  const baseMaxMain =
    cols === 1
      ? isA3
        ? 12.2
        : 10.6
      : cols === 2
      ? isA3
        ? 9.2
        : 7.4
      : isA3
      ? 7.2
      : 5.8;
  const topFont = Number((baseMaxMain * mult.factor).toFixed(2));
  const minFont = 2.9;

  const tryFit = (withSummary: boolean) => {
    const steps = 28;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const mainFont = Number((topFont * Math.pow(minFont / topFont, t)).toFixed(2));
      const mainPadY = Number(
        Math.max(0.14, (mainFont / (isA3 ? 10 : 8.5)) * (cols === 1 ? 2.6 : 1.55) * mult.maxCap).toFixed(2)
      );
      const mainPadX = Number(Math.max(0.22, (mainFont / 9) * (cols === 1 ? 1.8 : 0.9)).toFixed(2));
      const sumFont = Number(Math.max(2.6, mainFont * 0.82).toFixed(2));
      const sumPadY = Number(Math.max(0.12, mainPadY * 0.65).toFixed(2));
      const sumPadX = Number(Math.max(0.18, mainPadX * 0.62).toFixed(2));
      const subGap = Math.max(1.2, Math.min(4.2, mainFont * 0.35));

      let totalH = 0;
      const rowHeights: number[] = [];

      for (let r = 0; r < rowsCount; r++) {
        let maxInRow = 0;
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          if (idx >= blocks.length) continue;
          const b = blocks[idx];
          const noteH =
            noteLinesPerBlock[idx] > 0
              ? noteLinesPerBlock[idx] * (noteFontSize * MM_PER_PT * 1.18) + 0.8
              : 0;
          const mainH = estimateTableHeight(
            doc,
            b.headRow,
            b.bodyRows,
            mainColWidths,
            mainFont,
            mainPadX,
            mainPadY
          );
          let blockH = blockHeaderH + noteH + mainH;
          if (withSummary && b.wantSummary) {
            const sumCols = getSummaryColWidths(colW, b.sortedShifts.length, b.includeNightCol);
            const sumLabelH = Math.max(2.3, sumFont * MM_PER_PT * 1.45);
            const sumH = estimateTableHeight(
              doc,
              b.summaryHead,
              b.summaryBody,
              sumCols,
              sumFont,
              sumPadX,
              sumPadY
            );
            blockH += subGap + sumLabelH + sumH;
          }
          if (blockH > maxInRow) maxInRow = blockH;
        }
        rowHeights.push(maxInRow);
        totalH += maxInRow;
      }

      if (totalH <= availForRows - 0.8) {
        return {
          mainFont,
          mainPadX,
          mainPadY,
          sumFont,
          sumPadX,
          sumPadY,
          effectiveRowHeights: rowHeights,
          score: mainFont + (withSummary ? 0.35 : 0),
        };
      }
    }
    return null;
  };

  if (allowSummary) {
    const withSum = tryFit(true);
    if (withSum) {
      return {
        cols,
        colW,
        colGap,
        rowGap,
        showSummary: true,
        blockHeaderH,
        noteLinesPerBlock,
        ...withSum,
      };
    }
  }

  const withoutSum = tryFit(false);
  if (withoutSum) {
    return {
      cols,
      colW,
      colGap,
      rowGap,
      showSummary: false,
      blockHeaderH,
      noteLinesPerBlock,
      ...withoutSum,
    };
  }

  // Fallback ultra-tight metrics guaranteed to fit inside availForRows
  const rowHeights = Array.from({ length: rowsCount }, () => availForRows / rowsCount);
  return {
    cols,
    colW,
    colGap,
    rowGap,
    mainFont: 2.8,
    mainPadX: 0.18,
    mainPadY: 0.12,
    sumFont: 2.5,
    sumPadX: 0.15,
    sumPadY: 0.1,
    showSummary: false,
    blockHeaderH,
    noteLinesPerBlock,
    effectiveRowHeights: rowHeights,
    score: 2.0,
  };
}

/**
 * Generates a weekly schedule PDF where ALL selected teams & weeks ALWAYS fit
 * onto ONE SINGLE landscape page (default A4 apaisado), scaling up or down automatically.
 */
export function generateWeeklySchedulePdf(options: PdfExportOptions): void {
  const {
    pages,
    includeWorkerSummary,
    includeNotes,
    paperFormat = 'a4',
    scaleMode = 'auto',
  } = options;

  const validPages = pages.filter((p) => p.selectedShiftTypes.length > 0);
  if (validPages.length === 0) return;

  const spec = getPageSpec(paperFormat);
  const isA3 = spec.format === 'a3';
  const blocks = validPages.map((p) => buildWeekBlock(p, includeWorkerSummary));

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: spec.format,
  });

  const uniqueWeeks = Array.from(new Set(blocks.map((b) => b.weekLabel)));
  const uniqueTeams = Array.from(new Set(blocks.map((b) => b.page.teamName)));

  // Single document header
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isA3 ? 14.5 : 11.8);
  const titleText =
    blocks.length === 1
      ? `${blocks[0].page.teamName || 'Equipo'} — Cuadrante semanal`
      : uniqueTeams.length === 1
      ? `${uniqueTeams[0]} — ${blocks.length} semanas`
      : `Planning semanal · ${uniqueTeams.join(' · ')}`;
  doc.text(titleText, spec.marginX, spec.headerY, {
    maxWidth: spec.contentW * 0.66,
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isA3 ? 9.5 : 8.0);
  doc.setTextColor(71, 85, 105);
  const rightMeta =
    blocks.length === 1
      ? `${blocks[0].weekLabel} · ${blocks[0].statusLabel}`
      : uniqueWeeks.length === 1
      ? `${uniqueWeeks[0]} · ${blocks.length} equipos`
      : `${uniqueWeeks.length} semanas · ${uniqueTeams.length} equipos`;
  doc.text(rightMeta, spec.pageW - spec.marginX, spec.headerY, { align: 'right' });

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.line(spec.marginX, spec.dividerY, spec.pageW - spec.marginX, spec.dividerY);

  let startY = spec.dividerY + (isA3 ? 3.8 : 3.2);

  // Shared deduplicated legend (saves lots of vertical height when printing all teams!)
  const sharedLegend = buildSharedLegendText(blocks.map((b) => b.sortedShifts));
  if (sharedLegend) {
    const legFont = isA3 ? 7.2 : blocks.length >= 3 ? 5.2 : 6.1;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(legFont);
    doc.setTextColor(51, 65, 85);
    const wrappedLegend = doc.splitTextToSize(`Claves: ${sharedLegend}`, spec.contentW);
    const maxLegLines = blocks.length >= 4 ? 1 : 2;
    doc.text(wrappedLegend.slice(0, maxLegLines), spec.marginX, startY);
    startY +=
      Math.min(wrappedLegend.length, maxLegLines) * (legFont * MM_PER_PT * 1.25) +
      (isA3 ? 1.8 : 1.4);
  }

  const availH = spec.safeBottomY - startY;
  const allowSummary = includeWorkerSummary && blocks.some((b) => b.wantSummary);

  // Pick optimal column layout (1, 2, or 3 cols) maximizing readable font on ONE page
  const candidateCols =
    blocks.length === 1
      ? [1]
      : blocks.length === 2
      ? [1, 2]
      : blocks.length <= 4
      ? [1, 2]
      : [2, 3];

  let bestPlan = evaluateGridPlan({
    doc,
    blocks,
    cols: candidateCols[0],
    contentW: spec.contentW,
    availH,
    includeNotes,
    allowSummary,
    scaleMode,
    isA3,
  });

  for (let i = 1; i < candidateCols.length; i++) {
    const cand = evaluateGridPlan({
      doc,
      blocks,
      cols: candidateCols[i],
      contentW: spec.contentW,
      availH,
      includeNotes,
      allowSummary,
      scaleMode,
      isA3,
    });
    if (cand.score > bestPlan.score) {
      bestPlan = cand;
    }
  }

  const rowsCount = Math.ceil(blocks.length / bestPlan.cols);
  let cursorY = startY;

  for (let r = 0; r < rowsCount; r++) {
    const remainingBudget = spec.safeBottomY - cursorY - Math.max(0, rowsCount - 1 - r) * bestPlan.rowGap;
    const plannedRowH = bestPlan.effectiveRowHeights[r] ?? remainingBudget;
    const rowBoxH = Math.max(10, Math.min(remainingBudget, plannedRowH));
    let actualRowBottom = cursorY;

    for (let c = 0; c < bestPlan.cols; c++) {
      const idx = r * bestPlan.cols + c;
      if (idx >= blocks.length) continue;
      const b = blocks[idx];

      const blockX = spec.marginX + c * (bestPlan.colW + bestPlan.colGap);
      const rightMargin = spec.pageW - (blockX + bestPlan.colW);
      let blockY = cursorY;

      // Mini block header when showing >1 block on the single page
      if (blocks.length > 1) {
        doc.setFillColor(241, 245, 249);
        doc.roundedRect(blockX, blockY, bestPlan.colW, bestPlan.blockHeaderH - 0.5, 0.8, 0.8, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(isA3 ? 7.6 : bestPlan.cols >= 3 ? 5.6 : 6.6);
        doc.setTextColor(15, 23, 42);
        const hdrLeft = `${b.page.teamName} · ${b.weekLabel}`;
        doc.text(hdrLeft, blockX + 1.5, blockY + bestPlan.blockHeaderH - 1.45, {
          maxWidth: bestPlan.colW * 0.78,
        });
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(isA3 ? 6.6 : 5.3);
        doc.setTextColor(100, 116, 139);
        doc.text(b.statusLabel, blockX + bestPlan.colW - 1.5, blockY + bestPlan.blockHeaderH - 1.45, {
          align: 'right',
        });
        blockY += bestPlan.blockHeaderH;
      }

      // Optional notes inside block
      const noteLineCount = bestPlan.noteLinesPerBlock[idx] ?? 0;
      if (includeNotes && b.page.summary?.trim() && noteLineCount > 0) {
        const noteFont = isA3 ? 6.6 : bestPlan.cols === 1 ? 6.2 : 5.0;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(noteFont);
        doc.setTextColor(100, 116, 139);
        const lines = doc.splitTextToSize(b.page.summary.trim(), bestPlan.colW).slice(0, noteLineCount);
        doc.text(lines, blockX, blockY + noteFont * MM_PER_PT);
        blockY += lines.length * (noteFont * MM_PER_PT * 1.18) + 0.8;
      }

      const mainColWidths = getMainColWidths(bestPlan.colW);
      const blockBottomLimit = cursorY + rowBoxH;
      const availInBlock = Math.max(8, blockBottomLimit - blockY);
      const mainMaxH =
        bestPlan.showSummary && b.wantSummary ? availInBlock * 0.64 : availInBlock - 0.5;

      const clampedMain = clampTableMetrics(
        doc,
        b.headRow,
        b.bodyRows,
        mainColWidths,
        mainMaxH,
        {
          font: bestPlan.mainFont,
          padX: bestPlan.mainPadX,
          padY: bestPlan.mainPadY,
        },
        2.6
      );

      const mainColStyles: Record<
        number,
        { cellWidth: number; fontStyle?: 'bold'; halign?: 'left' | 'center'; fillColor?: [number, number, number] }
      > = {
        0: { cellWidth: mainColWidths[0], fontStyle: 'bold', halign: 'left', fillColor: [248, 250, 252] },
        1: { cellWidth: mainColWidths[1] },
        2: { cellWidth: mainColWidths[2] },
        3: { cellWidth: mainColWidths[3] },
        4: { cellWidth: mainColWidths[4] },
        5: { cellWidth: mainColWidths[5] },
        6: { cellWidth: mainColWidths[6] },
        7: { cellWidth: mainColWidths[7] },
        8: { cellWidth: mainColWidths[8], fontStyle: 'bold', fillColor: [248, 250, 252] },
      };

      autoTable(doc, {
        startY: blockY,
        head: [b.headRow],
        body: b.bodyRows,
        theme: 'grid',
        tableWidth: bestPlan.colW,
        margin: { left: blockX, right: rightMargin, bottom: spec.pageH - spec.safeBottomY },
        rowPageBreak: 'avoid',
        pageBreak: 'avoid',
        styles: {
          font: 'helvetica',
          fontSize: clampedMain.font,
          cellPadding: {
            top: clampedMain.padY,
            bottom: clampedMain.padY,
            left: clampedMain.padX,
            right: clampedMain.padX,
          },
          textColor: [15, 23, 42],
          lineColor: [203, 213, 225],
          lineWidth: 0.2,
          valign: 'middle',
          halign: 'center',
          overflow: 'linebreak',
        },
        headStyles: {
          fillColor: [241, 245, 249],
          textColor: [15, 23, 42],
          fontStyle: 'bold',
          fontSize: clampedMain.font,
          halign: 'center',
        },
        columnStyles: mainColStyles,
        didParseCell: (data) => {
          if (data.section === 'head' && data.column.index === 0) {
            data.cell.styles.halign = 'left';
          }
          if (data.section !== 'body') return;
          if (b.memberRowsCount > 0 && data.row.index === b.memberRowsCount) {
            data.cell.styles.fillColor = [241, 245, 249];
            data.cell.styles.textColor = [71, 85, 105];
            data.cell.styles.fontSize = Math.max(2.6, clampedMain.font - 0.7);
            data.cell.styles.fontStyle = 'bold';
            return;
          }
          if (data.column.index >= 1 && data.column.index <= 7) {
            const shift = b.cellPrimaryShift[data.row.index]?.[data.column.index - 1];
            if (shift) {
              const rgb = hexToRgb(shift.color);
              data.cell.styles.fillColor = blendWithWhite(rgb, 0.14);
              data.cell.styles.textColor = rgb;
              data.cell.styles.fontStyle = 'bold';
            } else {
              data.cell.styles.textColor = [148, 163, 184];
            }
          }
        },
      });

      let blockEndY =
        (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? blockY + 20;

      // Optional shift breakdown strictly constrained inside the SAME block box
      if (bestPlan.showSummary && b.wantSummary) {
        const subGap = Math.max(1.2, Math.min(3.8, clampedMain.font * 0.35));
        const sumLabelY = blockEndY + subGap;
        const sumLabelFont = Math.min(isA3 ? 8.2 : 6.9, Math.max(4.4, bestPlan.sumFont + 0.5));
        const sumTableY = sumLabelY + Math.max(1.4, sumLabelFont * MM_PER_PT * 0.75);
        const remainingForSum = spec.safeBottomY - sumTableY - Math.max(0, rowsCount - 1 - r) * bestPlan.rowGap;

        if (remainingForSum >= 8) {
          const sumCols = getSummaryColWidths(bestPlan.colW, b.sortedShifts.length, b.includeNightCol);
          const clampedSum = clampTableMetrics(
            doc,
            b.summaryHead,
            b.summaryBody,
            sumCols,
            remainingForSum - 0.4,
            {
              font: bestPlan.sumFont,
              padX: bestPlan.sumPadX,
              padY: bestPlan.sumPadY,
            },
            2.4
          );

          if (clampedSum.height <= remainingForSum + 0.4) {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(sumLabelFont);
            doc.setTextColor(15, 23, 42);
            doc.text(`Desglose · ${b.page.teamName}`, blockX, sumLabelY);

            const sumColStyles: Record<
              number,
              { cellWidth: number; halign?: 'left' | 'center'; fontStyle?: 'bold'; fillColor?: [number, number, number] }
            > = {
              0: {
                cellWidth: sumCols[0],
                halign: 'left',
                fontStyle: 'bold',
                fillColor: [248, 250, 252],
              },
            };
            for (let i = 1; i < sumCols.length; i++) {
              const isTotalsCol = i >= sumCols.length - (b.includeNightCol ? 2 : 1);
              sumColStyles[i] = {
                cellWidth: sumCols[i],
                halign: 'center',
                ...(isTotalsCol
                  ? { fontStyle: 'bold' as const, fillColor: [248, 250, 252] as [number, number, number] }
                  : {}),
              };
            }

            autoTable(doc, {
              startY: sumTableY,
              head: [b.summaryHead],
              body: b.summaryBody,
              theme: 'grid',
              tableWidth: bestPlan.colW,
              margin: { left: blockX, right: rightMargin, bottom: spec.pageH - spec.safeBottomY },
              rowPageBreak: 'avoid',
              pageBreak: 'avoid',
              styles: {
                font: 'helvetica',
                fontSize: clampedSum.font,
                cellPadding: {
                  top: clampedSum.padY,
                  bottom: clampedSum.padY,
                  left: clampedSum.padX,
                  right: clampedSum.padX,
                },
                textColor: [30, 41, 59],
                lineColor: [226, 232, 240],
                lineWidth: 0.18,
                valign: 'middle',
                halign: 'center',
                overflow: 'linebreak',
              },
              headStyles: {
                fillColor: [248, 250, 252],
                textColor: [51, 65, 85],
                fontStyle: 'bold',
              },
              columnStyles: sumColStyles,
              didParseCell: (data) => {
                if (data.section === 'head' && data.column.index === 0) {
                  data.cell.styles.halign = 'left';
                }
                if (
                  data.section === 'head' &&
                  data.column.index >= 1 &&
                  data.column.index <= b.sortedShifts.length
                ) {
                  const sh = b.sortedShifts[data.column.index - 1];
                  if (sh) {
                    const rgb = hexToRgb(sh.color);
                    data.cell.styles.fillColor = blendWithWhite(rgb, 0.14);
                    data.cell.styles.textColor = rgb;
                  }
                }
              },
            });

            blockEndY =
              (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? blockEndY;
          }
        }
      }

      if (blockEndY > actualRowBottom) actualRowBottom = blockEndY;
    }

    cursorY = actualRowBottom + bestPlan.rowGap;
  }

  // Always stamp footer on page 1 (single-page output)
  const totalPages = doc.getNumberOfPages();
  const printDate = new Date().toLocaleDateString('es-ES');
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(isA3 ? 7.8 : 6.8);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `TurnosPro · ${spec.label} (ajuste 1 hoja) · Impreso el ${printDate} · Página ${i} de ${totalPages}`,
      spec.marginX,
      spec.footerY
    );
  }

  const fileSlug =
    uniqueWeeks.length === 1 && uniqueTeams.length === 1
      ? `cuadrante-${blocks[0].page.weekStart}-${spec.format}.pdf`
      : uniqueWeeks.length === 1
      ? `planning-equipos-${blocks[0].page.weekStart}-${spec.format}.pdf`
      : `cuadrante-completo-${spec.format}-1hoja.pdf`;
  doc.save(fileSlug);
}

/**
 * Generates a monthly schedule PDF where ALL selected teams ALWAYS fit
 * onto ONE SINGLE landscape page (default A4 apaisado), scaling up or down automatically.
 */
export function generateMonthlySchedulePdf(
  pages: MonthPdfTeamPage[],
  options: MonthPdfExportOptions = {}
): void {
  if (pages.length === 0) return;

  const { paperFormat = 'a4', scaleMode = 'auto', includeLegend = true } = options;
  const spec = getPageSpec(paperFormat);
  const isA3 = spec.format === 'a3';
  const mult = getScaleMultiplier(scaleMode);

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: spec.format,
  });

  const monthLabel = pages[0]?.monthLabel || 'Mes';
  const teamNames = pages.map((p) => p.teamName);

  // Single document header
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isA3 ? 14.5 : 11.8);
  const title =
    pages.length === 1
      ? `${pages[0].teamName} — Planning mensual · ${monthLabel}`
      : `Planning mensual · ${monthLabel} (${teamNames.join(' · ')})`;
  doc.text(title, spec.marginX, spec.headerY, { maxWidth: spec.contentW });

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.line(spec.marginX, spec.dividerY, spec.pageW - spec.marginX, spec.dividerY);

  let startY = spec.dividerY + (isA3 ? 3.8 : 3.2);

  // Build team data upfront so we can share a deduplicated legend and compute proportional heights
  const preparedTeams = pages.map((page) => {
    const allowedShiftIds =
      page.selectedShiftTypes && page.selectedShiftTypes.length > 0
        ? new Set(page.selectedShiftTypes.map((s) => s.id))
        : null;

    const monthDays: Array<{
      weekId: string;
      dayIndex: number;
      dayNumber: number;
      shortDay: string;
      iso: string;
      inMonth: boolean;
      shiftTypes: ShiftType[];
      entries: ScheduleEntry[];
    }> = [];

    for (const w of page.weeks) {
      w.row.dates.forEach((d) => {
        monthDays.push({
          weekId: w.row.weekId,
          dayIndex: d.dayIndex,
          dayNumber: d.dayNumber,
          shortDay: (DAYS_META[d.dayIndex]?.short || '').slice(0, 2),
          iso: d.iso,
          inMonth: d.inMonth,
          shiftTypes: w.shiftTypes,
          entries: w.entries,
        });
      });
    }

    const baseShifts = [
      ...(page.selectedShiftTypes ?? page.baseShiftTypes ?? page.weeks[0]?.shiftTypes ?? []),
    ]
      .filter((s) => s.active)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    const activeMembers = (page.teamMembers ?? []).filter((m) => m.active);
    const knownIds = new Set(activeMembers.map((m) => m.id));
    const extras: TeamMember[] = [];
    for (const d of monthDays) {
      for (const e of d.entries) {
        if (e.dayIndex === d.dayIndex && !knownIds.has(e.memberId)) {
          knownIds.add(e.memberId);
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
            active: true,
          });
        }
      }
    }
    const members = [...activeMembers, ...extras];

    const headRow = [
      'Persona',
      ...monthDays.map((d) => `${d.shortDay}\n${d.dayNumber}`),
      'Tr.',
      'Noct.',
    ];

    const cellShiftColorMap: Array<Array<ShiftType | null>> = [];
    const memberRows = members.map((member) => {
      const rowShiftRefs: Array<ShiftType | null> = [];
      let workCount = 0;
      let nightHours = 0;

      const dayCells = monthDays.map((d) => {
        const shiftById = new Map(d.shiftTypes.map((s) => [s.id, s]));
        const cellEntries = d.entries.filter(
          (e) =>
            e.memberId === member.id &&
            e.dayIndex === d.dayIndex &&
            (!allowedShiftIds || allowedShiftIds.has(e.shiftTypeId))
        );
        if (cellEntries.length === 0) {
          rowShiftRefs.push(null);
          return '';
        }
        const firstShift = shiftById.get(cellEntries[0].shiftTypeId) ?? null;
        rowShiftRefs.push(firstShift);
        const codes = cellEntries.map((e) => {
          const sh = shiftById.get(e.shiftTypeId);
          if (sh) {
            if (!isAbsenceOrOffShift(sh)) workCount += 1;
            nightHours += computeShiftNightHours(sh);
            return sh.code;
          }
          return '?';
        });
        return codes.join('/');
      });

      cellShiftColorMap.push(rowShiftRefs);
      const monthNameLabel = member.role ? `${member.name} (${member.role})` : member.name;
      return [
        monthNameLabel,
        ...dayCells,
        String(workCount),
        nightHours > 0 ? formatHoursLabel(nightHours) : '—',
      ];
    });

    const bodyRows =
      memberRows.length > 0
        ? memberRows
        : [['Sin personal activo', ...monthDays.map(() => ''), '0', '—']];

    return {
      teamName: page.teamName,
      baseShifts,
      monthDays,
      members,
      headRow,
      bodyRows,
      cellShiftColorMap,
      weight: bodyRows.length + 2.4,
    };
  });

  if (includeLegend) {
    const legendText = buildSharedLegendText(preparedTeams.map((t) => t.baseShifts));
    if (legendText) {
      const legFont = isA3 ? 7.2 : preparedTeams.length > 1 ? 5.2 : 6.1;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(legFont);
      doc.setTextColor(51, 65, 85);
      const wrappedLegend = doc.splitTextToSize(`Claves: ${legendText}`, spec.contentW);
      const maxLegLines = preparedTeams.length > 1 ? 1 : 2;
      doc.text(wrappedLegend.slice(0, maxLegLines), spec.marginX, startY);
      startY +=
        Math.min(wrappedLegend.length, maxLegLines) * (legFont * MM_PER_PT * 1.25) +
        (isA3 ? 1.8 : 1.4);
    }
  }

  const teamGap = preparedTeams.length > 1 ? (isA3 ? 4.5 : 3.2) : 0;
  const totalGapH = Math.max(0, preparedTeams.length - 1) * teamGap;
  const totalWeight = preparedTeams.reduce((acc, t) => acc + t.weight, 0) || 1;
  const availH = Math.max(20, spec.safeBottomY - startY - totalGapH);

  let cursorY = startY;

  preparedTeams.forEach((teamData, idx) => {
    const titleH = preparedTeams.length > 1 ? (isA3 ? 4.4 : 3.7) : 0;
    const targetBoxH = (teamData.weight / totalWeight) * availH;
    const remainingForThis =
      spec.safeBottomY - cursorY - Math.max(0, preparedTeams.length - 1 - idx) * teamGap;
    const maxTableH = Math.max(10, Math.min(targetBoxH, remainingForThis) - titleH - 0.5);

    if (preparedTeams.length > 1) {
      doc.setFillColor(241, 245, 249);
      doc.roundedRect(spec.marginX, cursorY, spec.contentW, titleH - 0.4, 0.7, 0.7, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(isA3 ? 7.8 : 6.5);
      doc.setTextColor(15, 23, 42);
      doc.text(
        `${teamData.teamName} (${teamData.members.length} pers.)`,
        spec.marginX + 1.5,
        cursorY + titleH - 1.25
      );
      cursorY += titleH;
    }

    const dayCount = Math.max(1, teamData.monthDays.length);
    const nameColW = isA3 ? 54 : 38;
    const totColW = isA3 ? 14 : 9.5;
    const nightColW = isA3 ? 15 : 10.5;
    const dayColW =
      Math.floor(((spec.contentW - nameColW - totColW - nightColW) / dayCount) * 100) / 100;
    const adjustedNightColW = Number(
      (spec.contentW - nameColW - totColW - dayColW * dayCount).toFixed(2)
    );
    const colWidths = [
      nameColW,
      ...teamData.monthDays.map(() => dayColW),
      totColW,
      adjustedNightColW,
    ];

    const colStyles: Record<
      number,
      { cellWidth: number; halign?: 'left' | 'center'; fontStyle?: 'bold'; fillColor?: [number, number, number] }
    > = {
      0: { cellWidth: nameColW, halign: 'left', fontStyle: 'bold', fillColor: [248, 250, 252] },
    };
    for (let i = 1; i <= dayCount; i++) {
      colStyles[i] = { cellWidth: dayColW, halign: 'center' };
    }
    colStyles[dayCount + 1] = {
      cellWidth: totColW,
      halign: 'center',
      fontStyle: 'bold',
      fillColor: [248, 250, 252],
    };
    colStyles[dayCount + 2] = {
      cellWidth: adjustedNightColW,
      halign: 'center',
      fontStyle: 'bold',
      fillColor: [248, 250, 252],
    };

    const baseFont = isA3
      ? preparedTeams.length === 1 && teamData.members.length <= 14
        ? 8.8
        : 7.0
      : preparedTeams.length === 1 && teamData.members.length <= 12
      ? 7.2
      : 5.8;
    const basePadY = isA3 ? 1.8 : preparedTeams.length === 1 ? 1.5 : 0.9;

    const clamped = clampTableMetrics(
      doc,
      teamData.headRow,
      teamData.bodyRows,
      colWidths,
      maxTableH,
      {
        font: Number((baseFont * mult.factor).toFixed(2)),
        padX: Number((0.42 * mult.maxCap).toFixed(2)),
        padY: Number((basePadY * mult.factor).toFixed(2)),
      },
      2.6
    );

    autoTable(doc, {
      startY: cursorY,
      head: [teamData.headRow],
      body: teamData.bodyRows,
      theme: 'grid',
      tableWidth: spec.contentW,
      margin: { left: spec.marginX, right: spec.marginX, bottom: spec.pageH - spec.safeBottomY },
      rowPageBreak: 'avoid',
      pageBreak: 'avoid',
      styles: {
        font: 'helvetica',
        fontSize: clamped.font,
        cellPadding: {
          top: clamped.padY,
          bottom: clamped.padY,
          left: clamped.padX,
          right: clamped.padX,
        },
        textColor: [15, 23, 42],
        lineColor: [203, 213, 225],
        lineWidth: 0.18,
        valign: 'middle',
        halign: 'center',
      },
      headStyles: {
        fillColor: [241, 245, 249],
        textColor: [15, 23, 42],
        fontStyle: 'bold',
        fontSize: Math.min(isA3 ? 7.4 : 6.0, Math.max(3.6, clamped.font)),
        cellPadding: { top: Math.max(0.3, clamped.padY * 0.65), bottom: Math.max(0.3, clamped.padY * 0.65), left: 0.25, right: 0.25 },
      },
      columnStyles: colStyles,
      didParseCell: (data) => {
        if (data.section === 'head' && data.column.index === 0) {
          data.cell.styles.halign = 'left';
        }
        if (data.section === 'head' && data.column.index >= 1 && data.column.index <= dayCount) {
          const d = teamData.monthDays[data.column.index - 1];
          if (d && !d.inMonth) {
            data.cell.styles.fillColor = [241, 245, 249];
            data.cell.styles.textColor = [148, 163, 184];
          } else if (d && (d.dayIndex === 5 || d.dayIndex === 6)) {
            data.cell.styles.fillColor = [226, 232, 240];
          }
        }
        if (data.section !== 'body') return;
        if (data.column.index >= 1 && data.column.index <= dayCount) {
          const shift = teamData.cellShiftColorMap[data.row.index]?.[data.column.index - 1];
          if (shift) {
            const rgb = hexToRgb(shift.color);
            data.cell.styles.fillColor = blendWithWhite(rgb, 0.16);
            data.cell.styles.textColor = rgb;
            data.cell.styles.fontStyle = 'bold';
          } else {
            const d = teamData.monthDays[data.column.index - 1];
            if (d && !d.inMonth) {
              data.cell.styles.fillColor = [241, 245, 249];
            } else if (d && (d.dayIndex === 5 || d.dayIndex === 6)) {
              data.cell.styles.fillColor = [248, 250, 252];
            }
          }
        }
      },
    });

    const endY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? cursorY + 20;
    cursorY = endY + teamGap;
  });

  const totalPages = doc.getNumberOfPages();
  const printDate = new Date().toLocaleDateString('es-ES');
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(isA3 ? 7.8 : 6.8);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `TurnosPro · Mes completo ${spec.label} (ajuste 1 hoja) · Impreso el ${printDate} · Página ${i} de ${totalPages}`,
      spec.marginX,
      spec.footerY
    );
  }

  const slugMonth = monthLabel.toLowerCase().replace(/\s+/g, '-');
  doc.save(`planning-mensual-${slugMonth}-${spec.format}-1hoja.pdf`);
}
