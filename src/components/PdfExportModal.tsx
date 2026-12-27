import React, { useMemo, useState } from 'react';
import { FileDown, Printer, X, Check } from 'lucide-react';
import { ScheduleEntry, TeamGroup, TeamWorkspaceState } from '../types';
import { generateWeeklySchedulePdf, WeekPdfPayload } from '../lib/pdfExport';
import { applyShiftOverrides } from '../lib/weekUtils';

interface PdfExportModalProps {
  teams: TeamGroup[];
  activeTeamId: string;
  workspacesByTeam: Record<string, TeamWorkspaceState>;
  currentWeekId: string;
  currentWeekStart: string;
  currentWeekLabel: string;
  onLoadWeekEntries: (teamId: string, weekId: string) => Promise<ScheduleEntry[]>;
  onClose: () => void;
}

export const PdfExportModal: React.FC<PdfExportModalProps> = ({
  teams,
  workspacesByTeam,
  currentWeekId,
  currentWeekStart,
  currentWeekLabel,
  onLoadWeekEntries,
  onClose,
}) => {
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>(() => teams.map((t) => t.id));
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
    if (selectedWeekIds.length === 0) {
      setErrorMsg('Selecciona al menos una semana para generar el PDF.');
      return;
    }

    setGenerating(true);
    try {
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
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo generar el archivo PDF.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-xl max-w-xl w-full p-6 space-y-5 shadow-xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Printer className="w-5 h-5 text-indigo-600 shrink-0" />
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Generar PDF para imprimir
              </h3>
              <p className="text-xs text-slate-500">
                Imprime los equipos y semanas que quieras en formato A4 apaisado, cada equipo en su propia hoja.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 1. Select Teams */}
        {teams.length > 1 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">
                1. Equipos a incluir ({selectedTeamIds.length}/{teams.length})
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

        {/* 2. Select Weeks */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-800">
              {teams.length > 1 ? '2.' : '1.'} Semanas a incluir ({selectedWeekIds.length})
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
          <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
            {availableWeeks.map((w) => {
              const checked = selectedWeekIds.includes(w.id);
              return (
                <label
                  key={w.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs hover:bg-slate-50 cursor-pointer"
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

        {/* 3. Select Shifts per Team */}
        <div className="space-y-2">
          <span className="text-xs font-semibold text-slate-800 block">
            {teams.length > 1 ? '3.' : '2.'} Turnos a mostrar en el PDF
          </span>
          <div className="space-y-2.5">
            {selectedTeams.map((team) => {
              const ws = workspacesByTeam[team.id];
              const activeShifts = [...(ws?.shiftTypes ?? [])]
                .filter((s) => s.active)
                .sort((a, b) => a.sortOrder - b.sortOrder);

              return (
                <div key={team.id} className="space-y-1.5">
                  {teams.length > 1 && (
                    <div className="text-[11px] font-semibold text-slate-600">{team.name}</div>
                  )}
                  <div className="flex flex-wrap gap-2">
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
                            className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors flex items-center gap-1.5 ${
                              checked
                                ? 'bg-indigo-600 border-indigo-600 text-white'
                                : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                            }`}
                          >
                            {checked && <Check className="w-3.5 h-3.5" />}
                            <span className="font-mono-tabular font-bold">{shift.code}</span>
                            <span>{shift.name}</span>
                            {!isAbs && (
                              <span className="font-mono-tabular opacity-80">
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

        {/* Additional Options */}
        <div className="space-y-2 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
          <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={includeWorkerSummary}
              onChange={(e) => setIncludeWorkerSummary(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>Incluir tabla resumen con el total de turnos por trabajador</span>
          </label>
          <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={includeNotes}
              onChange={(e) => setIncludeNotes(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>Incluir resumen/criterios de la semana en la cabecera</span>
          </label>
        </div>

        {errorMsg && (
          <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3.5 py-2.5">
            {errorMsg}
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-1">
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
            <span>{generating ? 'Generando PDF...' : 'Descargar PDF'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
