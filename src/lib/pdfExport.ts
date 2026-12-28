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

export type PdfPaperFormat = 'a3' | 'a4';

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
  if (paperFormat === 'a4') {
    const pageW = 297;
    const marginX = 6;
    return {
      format: 'a4',
      label: 'A4 apaisado',
      pageW,
      pageH: 210,
      marginX,
      contentW: pageW - marginX * 2, // 285mm
      headerY: 10.5,
      dividerY: 12.6,
      safeBottomY: 201,
      footerY: 205.5,
    };
  }
  // Default: A3 landscape (420mm x 297mm)
  const pageW = 420;
  const marginX = 7;
  return {
    format: 'a3',
    label: 'A3 apaisado',
    pageW,
    pageH: 297,
    marginX,
    contentW: pageW - marginX * 2, // 406mm
    headerY: 12,
    dividerY: 14.8,
    safeBottomY: 284,
    footerY: 291,
  };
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
  lineHeightFactor = 1.2
): number {
  doc.setFontSize(headFontSize);
  doc.setFont('helvetica', 'bold');
  let headMaxLines = 1;
  head.forEach((cell, idx) => {
    const availW = Math.max(1.5, (colWidths[idx] ?? 10) - padX * 2);
    const lines = String(cell || '')
      .split('\n')
      .reduce((acc, part) => acc + Math.max(1, doc.splitTextToSize(part, availW).length), 0);
    if (lines > headMaxLines) headMaxLines = lines;
  });
  let total = headMaxLines * headFontSize * MM_PER_PT * lineHeightFactor + headPadY * 2 + 0.6;

  doc.setFontSize(fontSize);
  doc.setFont('helvetica', 'normal');
  for (const row of body) {
    let rowMaxLines = 1;
    row.forEach((cell, idx) => {
      const availW = Math.max(1.5, (colWidths[idx] ?? 10) - padX * 2);
      const lines = String(cell || '')
        .split('\n')
        .reduce((acc, part) => acc + Math.max(1, doc.splitTextToSize(part, availW).length), 0);
      if (lines > rowMaxLines) rowMaxLines = lines;
    });
    total += rowMaxLines * fontSize * MM_PER_PT * lineHeightFactor + padY * 2 + 0.4;
  }
  return total;
}

/**
 * Guarantees a table fits vertically within `maxHeight` mm by computing a tighter
 * fontSize / cellPadding if even the smallest preset would exceed it.
 */
function clampTableMetrics(
  doc: jsPDF,
  head: string[],
  body: string[][],
  colWidths: number[],
  maxHeight: number,
  initial: { font: number; padX: number; padY: number }
): { font: number; padX: number; padY: number } {
  let font = initial.font;
  let padX = initial.padX;
  let padY = initial.padY;

  for (let i = 0; i < 16; i++) {
    const h = estimateTableHeight(doc, head, body, colWidths, font, padX, padY);
    if (h <= maxHeight) {
      return { font, padX, padY };
    }
    font = Math.max(3.6, Number((font * 0.9).toFixed(2)));
    padY = Math.max(0.18, Number((padY * 0.78).toFixed(2)));
    padX = Math.max(0.25, Number((padX * 0.85).toFixed(2)));
  }

  return { font, padX, padY };
}

export function generateWeeklySchedulePdf(options: PdfExportOptions): void {
  const { pages, includeWorkerSummary, includeNotes, paperFormat = 'a3' } = options;

  const validPages = pages.filter((p) => p.selectedShiftTypes.length > 0);
  if (validPages.length === 0) return;

  const spec = getPageSpec(paperFormat);
  const isA3 = spec.format === 'a3';

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: spec.format,
  });

  validPages.forEach((page, pageIdx) => {
    if (pageIdx > 0) {
      doc.addPage(spec.format, 'landscape');
    }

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

    // Header exploiting full width
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isA3 ? 16 : 13.5);
    doc.text(`${page.teamName || 'Equipo'} — Cuadrante semanal`, spec.marginX, spec.headerY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(isA3 ? 10.5 : 8.8);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Semana: ${weekLabel}  ·  Estado: ${statusLabel}`,
      spec.pageW - spec.marginX,
      spec.headerY,
      { align: 'right' }
    );

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.35);
    doc.line(spec.marginX, spec.dividerY, spec.pageW - spec.marginX, spec.dividerY);

    let startY = isA3 ? 19.2 : 16;

    // Compact legend line showing diminutivos & hours across full width (max 2 lines)
    const legendText = sortedShifts
      .map((s) =>
        isAbsenceOrOffShift(s)
          ? `${s.code} = ${s.name}`
          : `${s.code} = ${s.name} (${s.startTime}–${s.endTime})`
      )
      .join('  ·  ');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(isA3 ? 8.1 : 6.9);
    doc.setTextColor(51, 65, 85);
    const wrappedLegend = doc.splitTextToSize(`Claves: ${legendText}`, spec.contentW);
    const maxLegendLines = allRowsMembers.length > 22 ? 2 : 3;
    doc.text(wrappedLegend.slice(0, maxLegendLines), spec.marginX, startY);
    startY += Math.min(wrappedLegend.length, maxLegendLines) * (isA3 ? 3.5 : 2.9) + (isA3 ? 1.8 : 1.4);

    if (includeNotes && page.summary) {
      doc.setFontSize(isA3 ? 8.2 : 7.1);
      doc.setTextColor(100, 116, 139);
      const wrappedNotes = doc.splitTextToSize(page.summary, spec.contentW);
      doc.text(wrappedNotes.slice(0, 2), spec.marginX, startY);
      startY += Math.min(wrappedNotes.length, 2) * (isA3 ? 3.5 : 3.0) + (isA3 ? 1.8 : 1.4);
    }

    const headRow = [
      'Persona',
      ...weekDates.map((d) => `${d.short} ${d.dayNumber}`),
      'Trab.',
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
          return e.note ? `${base} (${e.note})` : base;
        });
        return codes.join(' / ');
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

    // Full width column distribution:
    // A3 (406mm): 74 + 7*44 + 24 = 406mm
    // A4 (285mm): 60 + 7*29.5 + 18.5 = 285mm
    const mainNameW = isA3 ? 74 : 60;
    const mainWorkW = isA3 ? 24 : 18.5;
    const mainDayW = Math.floor(((spec.contentW - mainNameW - mainWorkW) / 7) * 100) / 100;
    const mainRemainderW = Number((spec.contentW - mainNameW - mainDayW * 7).toFixed(2));
    const mainColWidths = [
      mainNameW,
      mainDayW,
      mainDayW,
      mainDayW,
      mainDayW,
      mainDayW,
      mainDayW,
      mainDayW,
      mainRemainderW,
    ];

    const wantSummary =
      includeWorkerSummary && allRowsMembers.length > 0 && sortedShifts.length > 0;
    const includeNightCol = sortedShifts.some(
      (s) => s.hasNightHours && !isAbsenceOrOffShift(s)
    );
    const summaryHead = wantSummary
      ? [
          'Persona',
          ...sortedShifts.map((s) => s.code),
          ...(includeNightCol ? ['Noct.'] : []),
          'Trab.',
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

    const summaryNameW = isA3
      ? sortedShifts.length >= 20
        ? 64
        : 76
      : sortedShifts.length >= 16
      ? 50
      : 58;
    const summaryNightW = includeNightCol ? (isA3 ? 17 : 12.5) : 0;
    const summaryWorkW = isA3 ? 17 : 12.5;
    const summaryShiftW = wantSummary
      ? Math.max(
          4.5,
          Math.floor(
            ((spec.contentW - summaryNameW - summaryNightW - summaryWorkW) /
              sortedShifts.length) *
              100
          ) / 100
        )
      : 10;
    const summaryAdjustedWorkW = wantSummary
      ? Math.max(
          summaryWorkW - 1,
          Number(
            (
              spec.contentW -
              summaryNameW -
              summaryNightW -
              summaryShiftW * sortedShifts.length
            ).toFixed(2)
          )
        )
      : summaryWorkW;
    const summaryColWidths = wantSummary
      ? [
          summaryNameW,
          ...sortedShifts.map(() => summaryShiftW),
          ...(includeNightCol ? [summaryNightW] : []),
          summaryAdjustedWorkW,
        ]
      : [];

    const availH = spec.safeBottomY - startY;
    const fitPresets: Array<{
      mainFont: number;
      mainPadY: number;
      mainPadX: number;
      sumFont: number;
      sumPadY: number;
      sumPadX: number;
      gap: number;
    }> = isA3
      ? [
          { mainFont: 12.0, mainPadY: 4.0, mainPadX: 2.8, sumFont: 9.8, sumPadY: 2.5, sumPadX: 1.5, gap: 8 },
          { mainFont: 11.2, mainPadY: 3.4, mainPadX: 2.5, sumFont: 9.2, sumPadY: 2.2, sumPadX: 1.4, gap: 7 },
          { mainFont: 10.4, mainPadY: 2.9, mainPadX: 2.2, sumFont: 8.6, sumPadY: 1.85, sumPadX: 1.25, gap: 6 },
          { mainFont: 9.6, mainPadY: 2.4, mainPadX: 2.0, sumFont: 8.0, sumPadY: 1.55, sumPadX: 1.1, gap: 5.2 },
          { mainFont: 8.8, mainPadY: 1.95, mainPadX: 1.75, sumFont: 7.4, sumPadY: 1.25, sumPadX: 0.95, gap: 4.6 },
          { mainFont: 8.0, mainPadY: 1.55, mainPadX: 1.5, sumFont: 6.8, sumPadY: 1.0, sumPadX: 0.8, gap: 4.0 },
          { mainFont: 7.2, mainPadY: 1.2, mainPadX: 1.25, sumFont: 6.2, sumPadY: 0.78, sumPadX: 0.65, gap: 3.4 },
          { mainFont: 6.5, mainPadY: 0.9, mainPadX: 1.05, sumFont: 5.6, sumPadY: 0.6, sumPadX: 0.55, gap: 2.8 },
          { mainFont: 5.8, mainPadY: 0.65, mainPadX: 0.85, sumFont: 5.0, sumPadY: 0.42, sumPadX: 0.42, gap: 2.2 },
          { mainFont: 5.1, mainPadY: 0.45, mainPadX: 0.7, sumFont: 4.5, sumPadY: 0.3, sumPadX: 0.35, gap: 2.0 },
        ]
      : [
          { mainFont: 9.8, mainPadY: 3.1, mainPadX: 2.2, sumFont: 8.2, sumPadY: 2.0, sumPadX: 1.2, gap: 6 },
          { mainFont: 9.2, mainPadY: 2.6, mainPadX: 2.0, sumFont: 7.8, sumPadY: 1.7, sumPadX: 1.1, gap: 5 },
          { mainFont: 8.6, mainPadY: 2.2, mainPadX: 1.8, sumFont: 7.4, sumPadY: 1.4, sumPadX: 1.0, gap: 4.5 },
          { mainFont: 8.0, mainPadY: 1.8, mainPadX: 1.6, sumFont: 6.9, sumPadY: 1.15, sumPadX: 0.85, gap: 4 },
          { mainFont: 7.4, mainPadY: 1.4, mainPadX: 1.4, sumFont: 6.5, sumPadY: 0.95, sumPadX: 0.75, gap: 3.5 },
          { mainFont: 6.9, mainPadY: 1.1, mainPadX: 1.2, sumFont: 6.1, sumPadY: 0.8, sumPadX: 0.65, gap: 3 },
          { mainFont: 6.3, mainPadY: 0.85, mainPadX: 1.0, sumFont: 5.6, sumPadY: 0.6, sumPadX: 0.55, gap: 2.5 },
          { mainFont: 5.8, mainPadY: 0.65, mainPadX: 0.8, sumFont: 5.2, sumPadY: 0.45, sumPadX: 0.45, gap: 2 },
          { mainFont: 5.3, mainPadY: 0.45, mainPadX: 0.65, sumFont: 4.8, sumPadY: 0.35, sumPadX: 0.35, gap: 1.8 },
        ];

    let chosen = fitPresets[fitPresets.length - 1];
    let includeSummaryFits = wantSummary;

    for (const preset of fitPresets) {
      const mainH = estimateTableHeight(
        doc,
        headRow,
        bodyRows,
        mainColWidths,
        preset.mainFont,
        preset.mainPadX,
        preset.mainPadY
      );
      if (!wantSummary) {
        if (mainH <= availH - 2.5) {
          chosen = preset;
          includeSummaryFits = false;
          break;
        }
      } else {
        const sumTitleH = 4.6;
        const sumH = estimateTableHeight(
          doc,
          summaryHead,
          summaryBody,
          summaryColWidths,
          preset.sumFont,
          preset.sumPadX,
          preset.sumPadY
        );
        if (mainH + preset.gap + sumTitleH + sumH <= availH - 2.5) {
          chosen = preset;
          includeSummaryFits = true;
          break;
        }
      }
    }

    // Hard guarantee: if main + summary still exceed availH at the smallest preset,
    // drop summary on that overcrowded page and give main table full readable space on ONE page.
    if (wantSummary) {
      const minMainH = estimateTableHeight(
        doc,
        headRow,
        bodyRows,
        mainColWidths,
        chosen.mainFont,
        chosen.mainPadX,
        chosen.mainPadY
      );
      const minSumH = estimateTableHeight(
        doc,
        summaryHead,
        summaryBody,
        summaryColWidths,
        chosen.sumFont,
        chosen.sumPadX,
        chosen.sumPadY
      );
      if (minMainH + chosen.gap + 4.6 + minSumH > availH - 1) {
        includeSummaryFits = false;
        for (const preset of fitPresets) {
          const mainH = estimateTableHeight(
            doc,
            headRow,
            bodyRows,
            mainColWidths,
            preset.mainFont,
            preset.mainPadX,
            preset.mainPadY
          );
          if (mainH <= availH - 2.5) {
            chosen = preset;
            break;
          }
        }
      }
    }

    // Final dynamic clamp so even 40+ workers or long notes strictly stay inside ONE page
    const mainMaxH = includeSummaryFits ? availH * 0.62 : availH - 1.5;
    const clampedMain = clampTableMetrics(doc, headRow, bodyRows, mainColWidths, mainMaxH, {
      font: chosen.mainFont,
      padX: chosen.mainPadX,
      padY: chosen.mainPadY,
    });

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
      startY,
      head: [headRow],
      body: bodyRows,
      theme: 'grid',
      tableWidth: spec.contentW,
      margin: { left: spec.marginX, right: spec.marginX, bottom: spec.pageH - spec.safeBottomY },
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
        lineWidth: 0.25,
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

        if (memberRows.length > 0 && data.row.index === memberRows.length) {
          data.cell.styles.fillColor = [241, 245, 249];
          data.cell.styles.textColor = [71, 85, 105];
          data.cell.styles.fontSize = Math.max(4.4, clampedMain.font - 0.9);
          data.cell.styles.fontStyle = 'bold';
          return;
        }

        if (data.column.index >= 1 && data.column.index <= 7) {
          const shift = cellPrimaryShift[data.row.index]?.[data.column.index - 1];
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

    // Optional shift breakdown strictly constrained to remaining space on the SAME page
    if (includeSummaryFits) {
      const lastY =
        (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 120;
      const summaryLabelY = lastY + chosen.gap;
      const summaryTableY = summaryLabelY + 2.4;
      const remainingAfterMain = spec.safeBottomY - summaryTableY;

      if (remainingAfterMain >= 12) {
        const clampedSum = clampTableMetrics(
          doc,
          summaryHead,
          summaryBody,
          summaryColWidths,
          remainingAfterMain - 1.0,
          { font: chosen.sumFont, padX: chosen.sumPadX, padY: chosen.sumPadY }
        );
        const estimatedSumH = estimateTableHeight(
          doc,
          summaryHead,
          summaryBody,
          summaryColWidths,
          clampedSum.font,
          clampedSum.padX,
          clampedSum.padY
        );

        if (estimatedSumH <= remainingAfterMain + 0.5) {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(Math.min(isA3 ? 9.6 : 8.5, Math.max(6.4, clampedSum.font + 0.8)));
          doc.setTextColor(15, 23, 42);
          doc.text(`Desglose semanal por diminutivo · ${page.teamName}`, spec.marginX, summaryLabelY);

          const summaryColStyles: Record<
            number,
            { cellWidth: number; halign?: 'left' | 'center'; fontStyle?: 'bold'; fillColor?: [number, number, number] }
          > = {
            0: {
              cellWidth: summaryColWidths[0],
              halign: 'left',
              fontStyle: 'bold',
              fillColor: [248, 250, 252],
            },
          };
          for (let i = 1; i < summaryColWidths.length; i++) {
            const isTotalsCol = i >= summaryColWidths.length - (includeNightCol ? 2 : 1);
            summaryColStyles[i] = {
              cellWidth: summaryColWidths[i],
              halign: 'center',
              ...(isTotalsCol ? { fontStyle: 'bold' as const, fillColor: [248, 250, 252] as [number, number, number] } : {}),
            };
          }

          autoTable(doc, {
            startY: summaryTableY,
            head: [summaryHead],
            body: summaryBody,
            theme: 'grid',
            tableWidth: spec.contentW,
            margin: { left: spec.marginX, right: spec.marginX, bottom: spec.pageH - spec.safeBottomY },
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
              lineWidth: 0.2,
              valign: 'middle',
              halign: 'center',
              overflow: 'linebreak',
            },
            headStyles: {
              fillColor: [248, 250, 252],
              textColor: [51, 65, 85],
              fontStyle: 'bold',
            },
            columnStyles: summaryColStyles,
            didParseCell: (data) => {
              if (data.section === 'head' && data.column.index === 0) {
                data.cell.styles.halign = 'left';
              }
              if (
                data.section === 'head' &&
                data.column.index >= 1 &&
                data.column.index <= sortedShifts.length
              ) {
                const sh = sortedShifts[data.column.index - 1];
                if (sh) {
                  const rgb = hexToRgb(sh.color);
                  data.cell.styles.fillColor = blendWithWhite(rgb, 0.14);
                  data.cell.styles.textColor = rgb;
                }
              }
            },
          });
        }
      }
    }
  });

  const totalPages = doc.getNumberOfPages();
  const printDate = new Date().toLocaleDateString('es-ES');
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(isA3 ? 8.2 : 7.2);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `TurnosPro · ${spec.label} · Impreso el ${printDate} · Página ${i} de ${totalPages}`,
      spec.marginX,
      spec.footerY
    );
  }

  const uniqueWeeks = new Set(validPages.map((p) => p.weekStart));
  const uniqueTeams = new Set(validPages.map((p) => p.teamName));
  const fileSlug =
    uniqueWeeks.size === 1 && uniqueTeams.size === 1
      ? `cuadrante-${validPages[0].weekStart}-${spec.format}.pdf`
      : uniqueWeeks.size === 1
      ? `planning-equipos-${validPages[0].weekStart}-${spec.format}.pdf`
      : `cuadrantes-${validPages.length}-paginas-${spec.format}.pdf`;
  doc.save(fileSlug);
}

export function generateMonthlySchedulePdf(
  pages: MonthPdfTeamPage[],
  options: MonthPdfExportOptions = {}
): void {
  if (pages.length === 0) return;

  const { paperFormat = 'a3', includeLegend = true } = options;
  const spec = getPageSpec(paperFormat);
  const isA3 = spec.format === 'a3';

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: spec.format,
  });

  pages.forEach((page, pageIdx) => {
    if (pageIdx > 0) {
      doc.addPage(spec.format, 'landscape');
    }

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isA3 ? 16 : 13.5);
    doc.text(`${page.teamName} — Planning mensual · ${page.monthLabel}`, spec.marginX, spec.headerY);

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.35);
    doc.line(spec.marginX, spec.dividerY, spec.pageW - spec.marginX, spec.dividerY);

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

    const baseShifts = [...(page.selectedShiftTypes ?? page.baseShiftTypes ?? page.weeks[0]?.shiftTypes ?? [])]
      .filter((s) => s.active)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    let startY = isA3 ? 19.2 : 16;
    if (includeLegend && baseShifts.length > 0) {
      const legendText = baseShifts
        .map((s) =>
          isAbsenceOrOffShift(s)
            ? `${s.code} = ${s.name}`
            : `${s.code} = ${s.name} (${s.startTime}–${s.endTime})`
        )
        .join('  ·  ');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(isA3 ? 8.1 : 6.9);
      doc.setTextColor(51, 65, 85);
      const wrappedLegend = doc.splitTextToSize(`Claves: ${legendText}`, spec.contentW);
      doc.text(wrappedLegend.slice(0, 3), spec.marginX, startY);
      startY += Math.min(wrappedLegend.length, 3) * (isA3 ? 3.5 : 2.9) + (isA3 ? 1.8 : 1.5);
    }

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
      'Trab.',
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

    const dayCount = Math.max(1, monthDays.length);
    const nameColW = isA3 ? 56 : 40;
    const totColW = isA3 ? 15 : 11.5;
    const nightColW = isA3 ? 16 : 12.5;
    const dayColW =
      Math.floor(((spec.contentW - nameColW - totColW - nightColW) / dayCount) * 100) / 100;
    const adjustedNightColW = Number(
      (spec.contentW - nameColW - totColW - dayColW * dayCount).toFixed(2)
    );
    const colWidths = [
      nameColW,
      ...monthDays.map(() => dayColW),
      totColW,
      adjustedNightColW,
    ];

    const colStyles: Record<
      number,
      { cellWidth?: number; halign?: 'left' | 'center' | 'right'; fontStyle?: 'bold' | 'normal'; fillColor?: [number, number, number] }
    > = {
      0: { cellWidth: nameColW, halign: 'left', fontStyle: 'bold', fillColor: [248, 250, 252] },
    };
    for (let i = 1; i <= dayCount; i++) {
      colStyles[i] = { cellWidth: dayColW, halign: 'center' };
    }
    colStyles[dayCount + 1] = { cellWidth: totColW, halign: 'center', fontStyle: 'bold', fillColor: [248, 250, 252] };
    colStyles[dayCount + 2] = { cellWidth: adjustedNightColW, halign: 'center', fontStyle: 'bold', fillColor: [248, 250, 252] };

    const availH = spec.safeBottomY - startY;
    const initialMetrics = isA3
      ? {
          font: members.length >= 22 ? 6.8 : members.length >= 16 ? 7.6 : 8.4,
          padX: 0.7,
          padY: members.length >= 22 ? 1.1 : members.length >= 16 ? 1.5 : 2.1,
        }
      : {
          font: members.length >= 16 || dayCount >= 35 ? 5.6 : 6.4,
          padX: 0.45,
          padY: members.length >= 16 || dayCount >= 35 ? 0.65 : 1.05,
        };
    const clamped = clampTableMetrics(
      doc,
      headRow,
      bodyRows,
      colWidths,
      availH - 1.5,
      initialMetrics
    );

    autoTable(doc, {
      startY,
      head: [headRow],
      body: bodyRows,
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
        lineWidth: 0.2,
        valign: 'middle',
        halign: 'center',
      },
      headStyles: {
        fillColor: [241, 245, 249],
        textColor: [15, 23, 42],
        fontStyle: 'bold',
        fontSize: Math.min(isA3 ? 7.6 : 6.2, Math.max(4.5, clamped.font)),
        cellPadding: isA3 ? 1.0 : 0.7,
      },
      columnStyles: colStyles,
      didParseCell: (data) => {
        if (data.section === 'head' && data.column.index === 0) {
          data.cell.styles.halign = 'left';
        }
        if (data.section === 'head' && data.column.index >= 1 && data.column.index <= dayCount) {
          const d = monthDays[data.column.index - 1];
          if (d && !d.inMonth) {
            data.cell.styles.fillColor = [241, 245, 249];
            data.cell.styles.textColor = [148, 163, 184];
          } else if (d && (d.dayIndex === 5 || d.dayIndex === 6)) {
            data.cell.styles.fillColor = [226, 232, 240];
          }
        }
        if (data.section !== 'body') return;
        if (data.column.index >= 1 && data.column.index <= dayCount) {
          const shift = cellShiftColorMap[data.row.index]?.[data.column.index - 1];
          if (shift) {
            const rgb = hexToRgb(shift.color);
            data.cell.styles.fillColor = blendWithWhite(rgb, 0.16);
            data.cell.styles.textColor = rgb;
            data.cell.styles.fontStyle = 'bold';
          } else {
            const d = monthDays[data.column.index - 1];
            if (d && !d.inMonth) {
              data.cell.styles.fillColor = [241, 245, 249];
            } else if (d && (d.dayIndex === 5 || d.dayIndex === 6)) {
              data.cell.styles.fillColor = [248, 250, 252];
            }
          }
        }
      },
    });
  });

  const totalPages = doc.getNumberOfPages();
  const printDate = new Date().toLocaleDateString('es-ES');
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(isA3 ? 8.2 : 7.4);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `TurnosPro · Mes completo ${spec.label} · Impreso el ${printDate} · Página ${i} de ${totalPages}`,
      spec.marginX,
      spec.footerY
    );
  }

  const slugMonth = (pages[0]?.monthLabel || 'mes').toLowerCase().replace(/\s+/g, '-');
  doc.save(`planning-mensual-${slugMonth}-${spec.format}.pdf`);
}
