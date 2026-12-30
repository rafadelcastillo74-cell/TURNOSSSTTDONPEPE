import React, { useMemo, useState } from 'react';
import { FileDown, Printer, X, Check } from 'lucide-react';
import { ScheduleEntry, TeamGroup, TeamWorkspaceState } from '../types';
import {
  generateWeeklySchedulePdf,
  PdfPaperFormat,
  PdfScaleMode,
  WeekPdfPayload,
} from '../lib/pdfExport';
import { applyShiftOverrides } from '../lib/weekUtils';

interface PdfExportModalProps {
  teams: TeamGroup[];
  activeTeamId: string;
  workspacesByTeam: Record<string, TeamWorkspaceState>;
  currentWeekId: string;
  currentWeekStart: string;
  currentWeekLabel: string;
  initialScope?: 'semana' | 'mes';
  initialSelectedTeamIds?: string[];
  monthLabel?: string;
  onGenerateMonthPdf?: (params: {
    teamIds: string[];
    paperFormat: PdfPaperFormat;
    scaleMode: PdfScaleMode;
    selectedShiftKeys: string[];
    includeLegend: boolean;
  }) => void | Promise<void>;
  onLoadWeekEntries: (teamId: string, weekId: string) => Promise<ScheduleEntry[]>;
  onClose: () => void;
}

export const PdfExportModal: React.FC<PdfExportModalProps> = ({
  teams,
  workspacesByTeam,
  currentWeekId,
  currentWeekStart,
  currentWeekLabel,
  initialScope = 'semana',
  initialSelectedTeamIds,
  monthLabel,
  onGenerateMonthPdf,
  onLoadWeekEntries,
  onClose,
}) => {
  const [scope, setScope] = useState<'semana' | 'mes'>(
    initialScope === 'mes' && onGenerateMonthPdf ? 'mes' : 'semana'
  );
  const [paperFormat, setPaperFormat] = useState<PdfPaperFormat>('a4');
  const [scaleMode, setScaleMode] = useState<PdfScaleMode>('auto');
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>(() =>
    initialSelectedTeamIds && initialSelectedTeamIds.length > 0
      ? initialSelectedTeamIds
      : teams.map((t) => t.id)
  );
  const [selectedWeekIds, setSelectedWeekIds] = useState<string[]>([currentWeekId]);
  const [selectedShiftKeys, setSelectedShiftKeys] = useState<string[]>(() => {
    const keys: string[] = [];
    for (const t of teams) {
      const ws = workspacesByTeam[t.id];
      if (!ws) continue;
      for (const s of ws.shiftTypes) {
        if (s.active) keys.push(`${t.id}::${s.id}`);
      }
    }
    return keys;
  });
  const [includeWorkerSummary, setIncludeWorkerSummary] = useState(true);
  const [includeNotes, setIncludeNotes] = useState(true);
  const [includeLegend, setIncludeLegend] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedTeams = useMemo(
    () => teams.filter((t) => selectedTeamIds.includes(t.id)),
    [teams, selectedTeamIds]
  );

  const availableWeeks = useMemo(() => {
    const map = new Map<
      string,
      { id: string; weekStart: string; label: string; isCurrent: boolean }
    >();
    map.set(currentWeekId, {
      id: currentWeekId,
      weekStart: currentWeekStart,
      label: currentWeekLabel,
      isCurrent: true,
    });

    for (const t of selectedTeams) {
      const ws = workspacesByTeam[t.id];
      if (!ws) continue;
      for (const sc of ws.schedules) {
        if (!map.has(sc.id)) {
          map.set(sc.id, {
            id: sc.id,
            weekStart: sc.weekStart,
            label: sc.label,
            isCurrent: false,
          });
        }
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (a.isCurrent) return -1;
      if (b.isCurrent) return 1;
      return b.weekStart.localeCompare(a.weekStart);
    });
  }, [selectedTeams, workspacesByTeam, currentWeekId, currentWeekStart, currentWeekLabel]);

  const toggleTeam = (teamId: string) => {
    setSelectedTeamIds((prev) =>
      prev.includes(teamId) ? prev.filter((id) => id !== teamId) : [...prev, teamId]
    );
  };

  const toggleWeek = (weekId: string) => {
    setSelectedWeekIds((prev) =>
      prev.includes(weekId) ? prev.filter((id) => id !== weekId) : [...prev, weekId]
    );
  };

  const toggleShiftKey = (key: string) => {
    setSelectedShiftKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleGeneratePdf = async () => {
    setErrorMsg(null);
    if (selectedTeamIds.length === 0) {
      setErrorMsg('Selecciona al menos un equipo para generar el PDF.');
      return;
    }

    const hasShiftForTeam = selectedTeams.some((team) => {
      const ws = workspacesByTeam[team.id];
      return (ws?.shiftTypes ?? []).some(
        (s) => s.active && selectedShiftKeys.includes(`${team.id}::${s.id}`)
      );
    });
    if (!hasShiftForTeam) {
      setErrorMsg('Selecciona al menos un turno activo en los equipos marcados.');
      return;
    }

    setGenerating(true);
    try {
      if (scope === 'mes' && onGenerateMonthPdf) {
        await onGenerateMonthPdf({
          teamIds: selectedTeamIds,
          paperFormat,
          scaleMode,
          selectedShiftKeys,
          includeLegend,
        });
        onClose();
        return;
      }

      if (selectedWeekIds.length === 0) {
        setErrorMsg('Selecciona al menos una semana para generar el PDF.');
        return;
      }

      const chosenWeeks = availableWeeks.filter((w) => selectedWeekIds.includes(w.id));
      const pages: WeekPdfPayload[] = [];

      for (const weekMeta of chosenWeeks) {
        for (const team of selectedTeams) {
          const ws = workspacesByTeam[team.id];
          if (!ws) continue;

          const teamSched = ws.schedules.find((s) => s.id === weekMeta.id) ?? null;
          const baseActiveShifts = [...ws.shiftTypes]
            .filter((s) => s.active)
            .sort((a, b) => a.sortOrder - b.sortOrder);

          const chosenBaseShifts = baseActiveShifts.filter((s) =>
            selectedShiftKeys.includes(`${team.id}::${s.id}`)
          );
          if (chosenBaseShifts.length === 0) continue;

          const effectiveShifts = applyShiftOverrides(chosenBaseShifts, teamSched?.shiftOverrides);
          const entries = weekMeta.isCurrent
            ? ws.entries
            : await onLoadWeekEntries(team.id, weekMeta.id);

          pages.push({
            teamName: team.name,
            weekId: weekMeta.id,
            weekStart: weekMeta.weekStart,
            label: teamSched?.label || weekMeta.label,
            status: teamSched?.status ?? 'draft',
            summary: teamSched?.summary ?? '',
            selectedShiftTypes: effectiveShifts,
            teamMembers: ws.teamMembers,
            entries,
          });
        }
      }

      if (pages.length === 0) {
        setErrorMsg('Selecciona al menos un turno activo en los equipos marcados.');
        return;
      }

      generateWeeklySchedulePdf({
        pages,
        includeWorkerSummary,
        includeNotes,
        paperFormat,
        scaleMode,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo generar el archivo PDF.');
    } finally {
      setGenerating(false);
    }
  };

  let stepNum = 1;
  const stepScope = onGenerateMonthPdf ? stepNum++ : 0;
  const stepFormat = stepNum++;
  const stepTeams = teams.length > 1 ? stepNum++ : 0;
  const stepWeeks = scope === 'semana' ? stepNum++ : 0;
  const stepShifts = stepNum++;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-xl max-w-xl w-full p-4 sm:p-6 space-y-4 sm:space-y-5 shadow-xl max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Printer className="w-5 h-5 text-indigo-600 shrink-0" />
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Generar PDF para imprimir
              </h3>
              <p className="text-xs text-slate-500">
                Todo lo que marques (todos los equipos, semanas o el mes) se agranda o reduce automáticamente para salir siempre en 1 sola hoja A4.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Qué generar: Semana(s) o Mes completo */}
        {onGenerateMonthPdf && (
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-slate-800 block">
              {stepScope}. ¿Qué quieres generar?
            </span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setScope('semana')}
                className={`px-3 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                  scope === 'semana'
                    ? 'bg-indigo-600 border-indigo-600 text-white'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-white'
                }`}
              >
                Semana(s)
              </button>
              <button
                type="button"
                onClick={() => setScope('mes')}
                className={`px-3 py-2 rounded-lg border text-xs font-semibold transition-colors truncate ${
                  scope === 'mes'
                    ? 'bg-indigo-600 border-indigo-600 text-white'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-white'
                }`}
              >
                Mes completo{monthLabel ? ` (${monthLabel})` : ''}
              </button>
            </div>
          </div>
        )}

        {/* Formato de papel y ajuste en 1 hoja */}
        <div className="space-y-2">
          <span className="text-xs font-semibold text-slate-800 block">
            {stepFormat}. Tamaño de hoja y escala (siempre 1 sola página)
          </span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setPaperFormat('a4')}
              className={`px-3 py-2 rounded-lg border text-xs font-semibold transition-colors text-left ${
                paperFormat === 'a4'
                  ? 'bg-indigo-50 border-indigo-500 text-indigo-900 ring-1 ring-indigo-500/30'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-white'
              }`}
            >
              <div>A4 apaisado</div>
              <div className="text-[10.5px] font-normal opacity-75">
                Recomendado · todo en 1 hoja A4
              </div>
            </button>
            <button
              type="button"
              onClick={() => setPaperFormat('a3')}
              className={`px-3 py-2 rounded-lg border text-xs font-semibold transition-colors text-left ${
                paperFormat === 'a3'
                  ? 'bg-indigo-50 border-indigo-500 text-indigo-900 ring-1 ring-indigo-500/30'
                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-white'
              }`}
            >
              <div>A3 apaisado</div>
              <div className="text-[10.5px] font-normal opacity-75">
                Opcional · hoja grande
              </div>
            </button>
          </div>
          <div className="grid grid-cols-3 gap-1.5 pt-0.5">
            {(
              [
                { id: 'auto', label: 'Automático', desc: 'Llenar 1 hoja' },
                { id: 'compact', label: 'Compacto', desc: 'Más margen' },
                { id: 'large', label: 'Grande', desc: 'Texto máximo' },
              ] as Array<{ id: PdfScaleMode; label: string; desc: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setScaleMode(opt.id)}
                className={`px-2.5 py-1.5 rounded-lg border text-left transition-colors ${
                  scaleMode === opt.id
                    ? 'bg-indigo-600 border-indigo-600 text-white'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="text-[11px] font-semibold leading-tight">{opt.label}</div>
                <div className="text-[10px] opacity-80 leading-tight">{opt.desc}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Equipos */}
        {teams.length > 1 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">
                {stepTeams}. Equipos a incluir ({selectedTeamIds.length}/{teams.length})
              </span>
              <button
                type="button"
                onClick={() =>
                  setSelectedTeamIds(
                    selectedTeamIds.length === teams.length ? [teams[0].id] : teams.map((t) => t.id)
                  )
                }
                className="text-[11px] font-medium text-indigo-600 hover:underline"
              >
                {selectedTeamIds.length === teams.length ? 'Solo primero' : 'Todos los equipos'}
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {teams.map((t) => {
                const checked = selectedTeamIds.includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => toggleTeam(t.id)}
                    className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors flex items-center gap-1.5 ${
                      checked
                        ? 'bg-indigo-600 border-indigo-600 text-white'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    {checked && <Check className="w-3.5 h-3.5" />}
                    <span>{t.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Semanas (solo en modo semana) */}
        {scope === 'semana' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">
                {stepWeeks}. Semanas a incluir ({selectedWeekIds.length})
              </span>
              {availableWeeks.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedWeekIds(
                      selectedWeekIds.length === availableWeeks.length
                        ? [currentWeekId]
                        : availableWeeks.map((w) => w.id)
                    )
                  }
                  className="text-[11px] font-medium text-indigo-600 hover:underline"
                >
                  {selectedWeekIds.length === availableWeeks.length
                    ? 'Solo semana seleccionada'
                    : 'Seleccionar todas'}
                </button>
              )}
            </div>
            <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
              {availableWeeks.map((w) => {
                const checked = selectedWeekIds.includes(w.id);
                return (
                  <label
                    key={w.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs hover:bg-slate-50 cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleWeek(w.id)}
                        className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span className="font-medium text-slate-900 truncate">{w.label}</span>
                      {w.isCurrent && (
                        <span className="text-[11px] text-indigo-600 font-medium">· En pantalla</span>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {/* Turnos por equipo */}
        <div className="space-y-2">
          <span className="text-xs font-semibold text-slate-800 block">
            {stepShifts}. Turnos a mostrar en el PDF
          </span>
          <div className="space-y-2.5 max-h-44 overflow-y-auto pr-1">
            {selectedTeams.map((team) => {
              const ws = workspacesByTeam[team.id];
              const activeShifts = [...(ws?.shiftTypes ?? [])]
                .filter((s) => s.active)
                .sort((a, b) => a.sortOrder - b.sortOrder);

              return (
                <div key={team.id} className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    {teams.length > 1 ? (
                      <div className="text-[11px] font-semibold text-slate-600">{team.name}</div>
                    ) : (
                      <div />
                    )}
                    {activeShifts.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const teamKeys = activeShifts.map((s) => `${team.id}::${s.id}`);
                          const allSelected = teamKeys.every((k) => selectedShiftKeys.includes(k));
                          setSelectedShiftKeys((prev) =>
                            allSelected
                              ? prev.filter((k) => !teamKeys.includes(k))
                              : Array.from(new Set([...prev, ...teamKeys]))
                          );
                        }}
                        className="text-[11px] font-medium text-indigo-600 hover:underline"
                      >
                        {activeShifts.every((s) => selectedShiftKeys.includes(`${team.id}::${s.id}`))
                          ? 'Quitar todos'
                          : 'Marcar todos'}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {activeShifts.length === 0 ? (
                      <span className="text-xs text-slate-400">Sin turnos activos</span>
                    ) : (
                      activeShifts.map((shift) => {
                        const key = `${team.id}::${shift.id}`;
                        const checked = selectedShiftKeys.includes(key);
                        const isAbs = shift.startTime === '00:00' && shift.endTime === '00:00';
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => toggleShiftKey(key)}
                            className={`px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors flex items-center gap-1.5 ${
                              checked
                                ? 'bg-indigo-600 border-indigo-600 text-white'
                                : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                            <span className="font-mono-tabular font-bold">{shift.code}</span>
                            <span className="hidden sm:inline">{shift.name}</span>
                            {!isAbs && (
                              <span className="hidden sm:inline font-mono-tabular opacity-80">
                                {shift.startTime}–{shift.endTime}
                              </span>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Opciones extra */}
        <div className="space-y-2 bg-slate-50 border border-slate-200 rounded-lg p-3">
          {scope === 'semana' ? (
            <>
              <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeWorkerSummary}
                  onChange={(e) => setIncludeWorkerSummary(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Incluir tabla resumen de turnos por trabajador (si cabe en 1 hoja)</span>
              </label>
              <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeNotes}
                  onChange={(e) => setIncludeNotes(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Incluir resumen/notas de la semana en la cabecera</span>
              </label>
            </>
          ) : (
            <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={includeLegend}
                onChange={(e) => setIncludeLegend(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span>Incluir leyenda de claves y horarios en la cabecera</span>
            </label>
          )}
        </div>

        {errorMsg && (
          <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2.5">
            {errorMsg}
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGeneratePdf()}
            className="px-4 py-2 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 flex items-center gap-1.5"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>
              {generating ? 'Generando PDF...' : `Descargar PDF (${paperFormat.toUpperCase()})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
