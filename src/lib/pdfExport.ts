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
}

export interface MonthPdfTeamPage {
  teamName: string;
  monthLabel: string;
  teamMembers?: TeamMember[];
  baseShiftTypes?: ShiftType[];
  weeks: Array<{
    row: MonthWeekRow;
    shiftTypes: ShiftType[];
    entries: ScheduleEntry[];
  }>;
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

export function generateWeeklySchedulePdf(options: PdfExportOptions): void {
  const { pages, includeWorkerSummary, includeNotes } = options;

  const validPages = pages.filter((p) => p.selectedShiftTypes.length > 0);
  if (validPages.length === 0) return;

  // A4 Landscape: 297mm x 210mm. Using 6mm left/right margins gives 285mm usable width.
  const PAGE_W = 297;
  const MARGIN_X = 6;
  const CONTENT_W = PAGE_W - MARGIN_X * 2; // 285mm
  const SAFE_BOTTOM_Y = 201; // Footer drawn at 205.5mm
  const FOOTER_Y = 205.5;
  const MM_PER_PT = 0.352778;

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const estimateTableHeight = (
    head: string[],
    body: string[][],
    colWidths: number[],
    fontSize: number,
    padX: number,
    padY: number,
    headFontSize = fontSize,
    headPadY = padY,
    lineHeightFactor = 1.18
  ): number => {
    doc.setFontSize(headFontSize);
    doc.setFont('helvetica', 'bold');
    let headMaxLines = 1;
    head.forEach((cell, idx) => {
      const availW = Math.max(2, (colWidths[idx] ?? 10) - padX * 2);
      const lines = doc.splitTextToSize(cell || '', availW);
      if (lines.length > headMaxLines) headMaxLines = lines.length;
    });
    let total = headMaxLines * headFontSize * MM_PER_PT * lineHeightFactor + headPadY * 2 + 0.6;

    doc.setFontSize(fontSize);
    doc.setFont('helvetica', 'normal');
    for (const row of body) {
      let rowMaxLines = 1;
      row.forEach((cell, idx) => {
        const availW = Math.max(2, (colWidths[idx] ?? 10) - padX * 2);
        const lines = doc.splitTextToSize(cell || '', availW);
        if (lines.length > rowMaxLines) rowMaxLines = lines.length;
      });
      total += rowMaxLines * fontSize * MM_PER_PT * lineHeightFactor + padY * 2 + 0.35;
    }
    return total;
  };

  validPages.forEach((page, pageIdx) => {
    if (pageIdx > 0) {
      doc.addPage('a4', 'landscape');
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

    // Compact single-line header exploiting full 285mm width
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13.5);
    doc.text(`${page.teamName || 'Equipo'} — Cuadrante semanal`, MARGIN_X, 10.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Semana: ${weekLabel}  ·  Estado: ${statusLabel}`,
      PAGE_W - MARGIN_X,
      10.5,
      { align: 'right' }
    );

    // Subtle accent divider
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.line(MARGIN_X, 12.6, PAGE_W - MARGIN_X, 12.6);

    let startY = 16;

    // Compact legend line showing diminutivos & hours across full 285mm
    const legendText = sortedShifts
      .map((s) =>
        isAbsenceOrOffShift(s)
          ? `${s.code} = ${s.name}`
          : `${s.code} = ${s.name} (${s.startTime}–${s.endTime})`
      )
      .join('  ·  ');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.9);
    doc.setTextColor(51, 65, 85);
    const wrappedLegend = doc.splitTextToSize(`Claves: ${legendText}`, CONTENT_W);
    doc.text(wrappedLegend.slice(0, 2), MARGIN_X, startY);
    startY += Math.min(wrappedLegend.length, 2) * 2.9 + 1.4;

    if (includeNotes && page.summary) {
      doc.setFontSize(7.1);
      doc.setTextColor(100, 116, 139);
      const wrappedNotes = doc.splitTextToSize(page.summary, CONTENT_W);
      doc.text(wrappedNotes.slice(0, 2), MARGIN_X, startY);
      startY += Math.min(wrappedNotes.length, 2) * 3.0 + 1.4;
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

    // Full 285mm width: 60 + 7 * 29.5 + 18.5 = 285mm
    const mainColWidths = [60, 29.5, 29.5, 29.5, 29.5, 29.5, 29.5, 29.5, 18.5];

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

    const summaryNameW = sortedShifts.length >= 16 ? 50 : 58;
    const summaryNightW = includeNightCol ? 12.5 : 0;
    const summaryWorkW = 12.5;
    const summaryShiftW = wantSummary
      ? Math.max(
          7.5,
          Number(
            (
              (CONTENT_W - summaryNameW - summaryNightW - summaryWorkW) /
              sortedShifts.length
            ).toFixed(2)
          )
        )
      : 10;
    const summaryColWidths = wantSummary
      ? [
          summaryNameW,
          ...sortedShifts.map(() => summaryShiftW),
          ...(includeNightCol ? [summaryNightW] : []),
          summaryWorkW,
        ]
      : [];

    // Choose largest readable preset so BOTH main table and optional summary fit on ONE A4 page
    const availH = SAFE_BOTTOM_Y - startY;
    const fitPresets: Array<{
      mainFont: number;
      mainPadY: number;
      mainPadX: number;
      sumFont: number;
      sumPadY: number;
      sumPadX: number;
      gap: number;
    }> = [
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
        headRow,
        bodyRows,
        mainColWidths,
        preset.mainFont,
        preset.mainPadX,
        preset.mainPadY
      );
      if (!wantSummary) {
        if (mainH <= availH - 2) {
          chosen = preset;
          includeSummaryFits = false;
          break;
        }
      } else {
        const sumTitleH = 4.2;
        const sumH = estimateTableHeight(
          summaryHead,
          summaryBody,
          summaryColWidths,
          preset.sumFont,
          preset.sumPadX,
          preset.sumPadY
        );
        if (mainH + preset.gap + sumTitleH + sumH <= availH - 2) {
          chosen = preset;
          includeSummaryFits = true;
          break;
        }
      }
    }

    // Fallback: if team is so large that main + summary cannot fit even at tiniest preset,
    // maximize readability of main grid alone so it NEVER overflows onto a 2nd page.
    if (wantSummary) {
      const minMainH = estimateTableHeight(
        headRow,
        bodyRows,
        mainColWidths,
        chosen.mainFont,
        chosen.mainPadX,
        chosen.mainPadY
      );
      const minSumH = estimateTableHeight(
        summaryHead,
        summaryBody,
        summaryColWidths,
        chosen.sumFont,
        chosen.sumPadX,
        chosen.sumPadY
      );
      if (minMainH + chosen.gap + 4.2 + minSumH > availH - 0.5) {
        includeSummaryFits = false;
        for (const preset of fitPresets) {
          const mainH = estimateTableHeight(
            headRow,
            bodyRows,
            mainColWidths,
            preset.mainFont,
            preset.mainPadX,
            preset.mainPadY
          );
          if (mainH <= availH - 2) {
            chosen = preset;
            break;
          }
        }
      }
    }

    const mainColStyles: Record<number, { cellWidth: number; fontStyle?: 'bold'; halign?: 'left' | 'center'; fillColor?: [number, number, number] }> = {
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
      tableWidth: CONTENT_W,
      margin: { left: MARGIN_X, right: MARGIN_X, bottom: 9 },
      rowPageBreak: 'avoid',
      styles: {
        font: 'helvetica',
        fontSize: chosen.mainFont,
        cellPadding: {
          top: chosen.mainPadY,
          bottom: chosen.mainPadY,
          left: chosen.mainPadX,
          right: chosen.mainPadX,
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
        fontSize: chosen.mainFont,
        halign: 'center',
      },
      columnStyles: mainColStyles,
      didParseCell: (data) => {
        if (data.section === 'head' && data.column.index === 0) {
          data.cell.styles.halign = 'left';
        }
        if (data.section !== 'body') return;

        // Coverage row styling
        if (memberRows.length > 0 && data.row.index === memberRows.length) {
          data.cell.styles.fillColor = [241, 245, 249];
          data.cell.styles.textColor = [71, 85, 105];
          data.cell.styles.fontSize = Math.max(5.2, chosen.mainFont - 0.9);
          data.cell.styles.fontStyle = 'bold';
          return;
        }

        // Day cell coloring from shift hex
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

    // Optional shift breakdown strictly constrained to remaining space on the SAME A4 page
    if (includeSummaryFits) {
      const lastY =
        (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 120;
      const summaryLabelY = lastY + chosen.gap;
      const summaryTableY = summaryLabelY + 2;
      const remainingAfterMain = SAFE_BOTTOM_Y - summaryTableY;

      // Re-verify actual remaining height after jsPDF laid out the main table
      const sumCandidates = fitPresets.map((p) => ({
        font: p.sumFont,
        padY: p.sumPadY,
        padX: p.sumPadX,
      }));
      const pickedSum = sumCandidates.find(
        (c) =>
          estimateTableHeight(summaryHead, summaryBody, summaryColWidths, c.font, c.padX, c.padY) <=
          remainingAfterMain - 0.5
      );

      if (pickedSum && remainingAfterMain >= 12) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(Math.min(8.5, Math.max(6.8, pickedSum.font + 0.8)));
        doc.setTextColor(15, 23, 42);
        doc.text(`Desglose semanal por diminutivo · ${page.teamName}`, MARGIN_X, summaryLabelY);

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
          tableWidth: CONTENT_W,
          margin: { left: MARGIN_X, right: MARGIN_X, bottom: 8 },
          rowPageBreak: 'avoid',
          pageBreak: 'avoid',
          styles: {
            font: 'helvetica',
            fontSize: pickedSum.font,
            cellPadding: {
              top: pickedSum.padY,
              bottom: pickedSum.padY,
              left: pickedSum.padX,
              right: pickedSum.padX,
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
  });

  // Page numbers footer
  const totalPages = doc.getNumberOfPages();
  const printDate = new Date().toLocaleDateString('es-ES');
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `TurnosPro · A4 apaisado · Impreso el ${printDate} · Página ${i} de ${totalPages}`,
      MARGIN_X,
      FOOTER_Y
    );
  }

  const uniqueWeeks = new Set(validPages.map((p) => p.weekStart));
  const uniqueTeams = new Set(validPages.map((p) => p.teamName));
  const fileSlug =
    uniqueWeeks.size === 1 && uniqueTeams.size === 1
      ? `cuadrante-${validPages[0].weekStart}.pdf`
      : uniqueWeeks.size === 1
      ? `planning-equipos-${validPages[0].weekStart}.pdf`
      : `cuadrantes-${validPages.length}-paginas.pdf`;
  doc.save(fileSlug);
}

export function generateMonthlySchedulePdf(pages: MonthPdfTeamPage[]): void {
  if (pages.length === 0) return;

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  pages.forEach((page, pageIdx) => {
    if (pageIdx > 0) {
      doc.addPage('a4', 'landscape');
    }

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13.5);
    doc.text(`${page.teamName} — Planning mensual · ${page.monthLabel}`, 10, 12);

    // Collect all calendar days of the month's complete weeks (Monday -> Sunday)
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

    const baseShifts = [...(page.baseShiftTypes ?? page.weeks[0]?.shiftTypes ?? [])]
      .filter((s) => s.active)
      .sort((a, b) => a.sortOrder - b.sortOrder);

    const legendText = baseShifts
      .map((s) =>
        isAbsenceOrOffShift(s)
          ? `${s.code} = ${s.name}`
          : `${s.code} = ${s.name} (${s.startTime}–${s.endTime})`
      )
      .join('  ·  ');

    let startY = 16;
    if (legendText) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.4);
      doc.setTextColor(51, 65, 85);
      const wrappedLegend = doc.splitTextToSize(`Claves: ${legendText}`, 277);
      doc.text(wrappedLegend, 10, startY);
      startY += wrappedLegend.length * 3.2 + 1.5;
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
          (e) => e.memberId === member.id && e.dayIndex === d.dayIndex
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
    const nameColW = 40;
    const totColW = 11.5;
    const nightColW = 12.5;
    const dayColW = Number(((277 - nameColW - totColW - nightColW) / dayCount).toFixed(2));

    const colStyles: Record<number, { cellWidth?: number; halign?: 'left' | 'center' | 'right'; fontStyle?: 'bold' | 'normal'; fillColor?: [number, number, number] }> = {
      0: { cellWidth: nameColW, halign: 'left', fontStyle: 'bold', fillColor: [248, 250, 252] },
    };
    for (let i = 1; i <= dayCount; i++) {
      colStyles[i] = { cellWidth: dayColW, halign: 'center' };
    }
    colStyles[dayCount + 1] = { cellWidth: totColW, halign: 'center', fontStyle: 'bold', fillColor: [248, 250, 252] };
    colStyles[dayCount + 2] = { cellWidth: nightColW, halign: 'center', fontStyle: 'bold', fillColor: [248, 250, 252] };

    const dense = members.length >= 16 || dayCount >= 35;

    autoTable(doc, {
      startY,
      head: [headRow],
      body: bodyRows,
      theme: 'grid',
      tableWidth: 277,
      margin: { left: 10, right: 10, bottom: 11 },
      rowPageBreak: 'avoid',
      styles: {
        font: 'helvetica',
        fontSize: dense ? 5.6 : 6.4,
        cellPadding: dense ? 0.65 : 1.05,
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
        fontSize: dayCount >= 35 ? 5.6 : 6.2,
        cellPadding: 0.8,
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
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `TurnosPro · Mes completo A4 apaisado · Impreso el ${printDate} · Página ${i} de ${totalPages}`,
      10,
      204
    );
  }

  const slugMonth = (pages[0]?.monthLabel || 'mes').toLowerCase().replace(/\s+/g, '-');
  doc.save(`planning-mensual-${slugMonth}.pdf`);
}
