import React, { useEffect, useMemo, useState } from 'react';
import {
  MessageSquare,
  Wand2,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Send,
  History,
  CalendarRange,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  CriteriaQuestion,
  RotationMode,
  RotationOptions,
  ShiftType,
  TeamMember,
} from '../types';
import {
  addDays,
  DAYS_META,
  DEFAULT_ROTATION_OPTIONS,
  formatWeekLabel,
  getRoleBadgeStyle,
  sortTeamMembers,
} from '../lib/weekUtils';

export interface PreviousWeekContext {
  weekStart: string;
  label: string;
  instructions: string;
  entries: Array<{
    dayIndex: number;
    dayKey: string;
    shiftTypeId?: string;
    shiftName: string;
    memberId?: string;
    memberName: string;
  }>;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

interface GeneratorPanelProps {
  teamName?: string;
  defaultExpanded?: boolean;
  weekStart: string;
  weekLabel: string;
  initialInstructions: string;
  previousWeekInstructions?: string;
  currentSummary: string;
  shiftTypes: ShiftType[];
  getShiftsForWeek?: (targetWeekStart: string) => ShiftType[];
  teamMembers: TeamMember[];
  onLoadPreviousWeeks: () => Promise<PreviousWeekContext[]>;
  onApplyGeneratedSchedule: (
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
  ) => Promise<void>;
}

const ROTATION_MODE_LABELS: Array<{ value: RotationMode; label: string; hint: string }> = [
  {
    value: 'auto',
    label: 'Automático (según texto y equilibrio)',
    hint: 'Combina tus instrucciones escritas con reparto equitativo de turnos.',
  },
  {
    value: 'weekly_same_shift',
    label: 'Rotación semanal (mismo turno toda la semana)',
    hint: 'Cada persona mantiene el mismo turno toda la semana y rota a la siguiente.',
  },
  {
    value: 'balance_mixed',
    label: 'Equilibrio mixto por días',
    hint: 'Reparte tardes, mañanas y noches de forma equitativa incluso dentro de la misma semana.',
  },
  {
    value: 'fixed_shift_rotate_rest',
    label: 'Turnos fijos rotando descansos',
    hint: 'Respeta los turnos preferidos o asignados y va rotando los días libres.',
  },
];

export const GeneratorPanel: React.FC<GeneratorPanelProps> = ({
  teamName,
  defaultExpanded = true,
  weekStart,
  weekLabel,
  initialInstructions,
  previousWeekInstructions,
  currentSummary,
  shiftTypes,
  getShiftsForWeek,
  teamMembers,
  onLoadPreviousWeeks,
  onApplyGeneratedSchedule,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [instructions, setInstructions] = useState(initialInstructions);
  const [rotationOptions, setRotationOptions] = useState<RotationOptions>(DEFAULT_ROTATION_OPTIONS);
  const [showRotationAdvanced, setShowRotationAdvanced] = useState(true);
  const [questions, setQuestions] = useState<CriteriaQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [loadingMode, setLoadingMode] = useState<'criteria' | 'chat' | 'generate' | null>(null);
  const [generateProgress, setGenerateProgress] = useState<string | null>(null);
  const [multiWeekResultMsg, setMultiWeekResultMsg] = useState<string | null>(null);
  const [showWeeksPrompt, setShowWeeksPrompt] = useState(false);
  const [selectedWeekCount, setSelectedWeekCount] = useState<1 | 2 | 3 | 4>(1);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeMembers = useMemo(
    () => sortTeamMembers(teamMembers.filter((m) => m.active)),
    [teamMembers]
  );

  // Keep excludeFromTardesMemberIds clean when team changes
  const sanitizedRotationOptions = useMemo<RotationOptions>(() => {
    const activeIds = new Set(activeMembers.map((m) => m.id));
    return {
      ...rotationOptions,
      excludeFromTardesMemberIds: rotationOptions.excludeFromTardesMemberIds.filter((id) =>
        activeIds.has(id)
      ),
    };
  }, [rotationOptions, activeMembers]);

  useEffect(() => {
    setInstructions(initialInstructions);
    setMultiWeekResultMsg(null);
    setWarnings([]);
  }, [weekStart, initialInstructions]);

  const toggleExcludeTarde = (memberId: string) => {
    setRotationOptions((prev) => {
      const exists = prev.excludeFromTardesMemberIds.includes(memberId);
      return {
        ...prev,
        excludeFromTardesMemberIds: exists
          ? prev.excludeFromTardesMemberIds.filter((id) => id !== memberId)
          : [...prev.excludeFromTardesMemberIds, memberId],
      };
    });
  };

  const postScheduleApi = async (payload: Record<string, unknown>) => {
    const res = await fetch('/api/generate-schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const rawText = await res.text();
    let data: Record<string, unknown> | null = null;
    try {
      data = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      data = null;
    }
    if (!res.ok) {
      const apiErr = data && typeof data.error === 'string' ? data.error : '';
      if (res.status === 503) {
        throw new Error(
          apiErr ||
            'El servicio de IA está saturado temporalmente por alta demanda. Espera unos segundos y vuelve a intentarlo.'
        );
      }
      throw new Error(apiErr || 'No se pudo completar la petición con la IA.');
    }
    return data ?? {};
  };

  const handleAskCriteria = async () => {
    setErrorMsg(null);
    setLoadingMode('criteria');
    try {
      const previousWeeks = await onLoadPreviousWeeks();
      const data = await postScheduleApi({
        mode: 'ask_criteria',
        weekStart,
        weekLabel,
        shiftTypes,
        teamMembers: sortTeamMembers(teamMembers),
        instructions,
        rotationOptions: sanitizedRotationOptions,
        chatHistory,
        previousWeeks,
      });
      if (typeof data.summary === 'string' && data.summary) {
        const summaryText = data.summary;
        setChatHistory((prev) => [...prev, { role: 'assistant', text: summaryText }]);
      }
      setQuestions(Array.isArray(data.questions) ? (data.questions as CriteriaQuestion[]) : []);
      setAnswers({});
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error consultando criterios.');
    } finally {
      setLoadingMode(null);
    }
  };

  const handleSendChat = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = chatInput.trim();
    if (!text || loadingMode !== null) return;

    setErrorMsg(null);
    const nextHistory: ChatMessage[] = [...chatHistory, { role: 'user', text }];
    setChatHistory(nextHistory);
    setChatInput('');
    setLoadingMode('chat');

    try {
      const previousWeeks = await onLoadPreviousWeeks();
      const data = await postScheduleApi({
        mode: 'chat',
        weekStart,
        weekLabel,
        shiftTypes,
        teamMembers: sortTeamMembers(teamMembers),
        instructions,
        rotationOptions: sanitizedRotationOptions,
        chatHistory: nextHistory,
        previousWeeks,
      });
      if (typeof data.reply === 'string' && data.reply) {
        const replyText = data.reply;
        setChatHistory((prev) => [...prev, { role: 'assistant', text: replyText }]);
      }
      if (typeof data.refinedCriteria === 'string' && data.refinedCriteria.trim()) {
        setInstructions(data.refinedCriteria.trim().slice(0, 1000));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error conversando con el asistente.');
    } finally {
      setLoadingMode(null);
    }
  };

  const handleGenerateWeeks = async (weekCount: 1 | 2 | 3 | 4) => {
    setShowWeeksPrompt(false);
    setErrorMsg(null);
    setWarnings([]);
    setMultiWeekResultMsg(null);
    setLoadingMode('generate');

    try {
      const basePreviousWeeks = await onLoadPreviousWeeks();
      const runningPreviousWeeks: PreviousWeekContext[] = [...basePreviousWeeks];
      const answeredCriteria = questions
        .filter((q) => (answers[q.id] || '').trim().length > 0)
        .map((q) => ({
          question: q.question,
          answer: answers[q.id].trim(),
        }));

      const allWarnings: string[] = [];
      const generatedLabels: string[] = [];
      const orderedMembers = sortTeamMembers(teamMembers);

      for (let i = 0; i < weekCount; i++) {
        const targetStart = addDays(weekStart, i * 7);
        const targetLabel = formatWeekLabel(targetStart);
        setGenerateProgress(
          weekCount === 1
            ? 'Generando cuadrante...'
            : `Generando semana ${i + 1} de ${weekCount} (${targetLabel})...`
        );

        const targetShifts = getShiftsForWeek ? getShiftsForWeek(targetStart) : shiftTypes;
        const shiftNameMap = new Map(targetShifts.map((s) => [s.id, s.name]));

        const data = await postScheduleApi({
          mode: 'generate',
          weekStart: targetStart,
          weekLabel: targetLabel,
          shiftTypes: targetShifts,
          teamMembers: orderedMembers,
          instructions,
          rotationOptions: sanitizedRotationOptions,
          answeredCriteria,
          chatHistory,
          previousWeeks: runningPreviousWeeks.slice(-4),
          rotationStep: i + 1,
          totalWeeksToGenerate: weekCount,
        });

        const assignments = Array.isArray(data.assignments)
          ? (data.assignments as Array<{
              dayIndex: number;
              shiftTypeId: string;
              memberId: string;
              memberName: string;
              note: string;
            }>)
          : [];
        if (Array.isArray(data.warnings) && data.warnings.length > 0) {
          for (const w of data.warnings) {
            if (typeof w === 'string') {
              allWarnings.push(weekCount > 1 ? `[${targetLabel}] ${w}` : w);
            }
          }
        }

        await onApplyGeneratedSchedule(
          {
            instructions,
            summary:
              typeof data.summary === 'string' && data.summary
                ? data.summary
                : 'Cuadrante generado correctamente.',
            assignments,
          },
          targetStart
        );

        generatedLabels.push(targetLabel);

        // Append this generated week so the next iteration rotates cleanly and keeps cumulative tardes
        runningPreviousWeeks.push({
          weekStart: targetStart,
          label: targetLabel,
          instructions,
          entries: assignments.map(
            (a: {
              dayIndex: number;
              shiftTypeId: string;
              memberId?: string;
              memberName: string;
            }) => ({
              dayIndex: a.dayIndex,
              dayKey: DAYS_META[a.dayIndex]?.key || 'lun',
              shiftTypeId: a.shiftTypeId,
              shiftName: shiftNameMap.get(a.shiftTypeId) || a.shiftTypeId,
              memberId: a.memberId,
              memberName: a.memberName,
            })
          ),
        });
      }

      if (allWarnings.length > 0) {
        setWarnings(allWarnings);
      }
      if (weekCount > 1) {
        setMultiWeekResultMsg(
          `Se han generado y rotado ${weekCount} semanas consecutivas: ${generatedLabels.join(' · ')}. Puedes cambiar de semana arriba para revisar o imprimir cada una.`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error generando el cuadrante.');
    } finally {
      setLoadingMode(null);
      setGenerateProgress(null);
    }
  };

  const selectedModeInfo = ROTATION_MODE_LABELS.find(
    (m) => m.value === rotationOptions.rotationMode
  );

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-slate-100">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Asistente IA de criterios y rotaciones{teamName ? ` · ${teamName}` : ''}
          </h2>
          <p className="text-xs text-slate-500">
            Describe cómo rotar turnos, fija restricciones, equilibra tardes y genera de 1 a 4 semanas seguidas
          </p>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
          aria-label={expanded ? 'Contraer planificador' : 'Expandir planificador'}
        >
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>

      {expanded && (
        <div className="p-5 space-y-4">
          {activeMembers.length === 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              Añade primero los nombres de las personas de este equipo (en el panel <strong>Personal</strong> de abajo o en la pestaña <strong>Equipo</strong>) para que la IA pueda organizar sus turnos.
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
              <span className="font-semibold text-slate-800 mr-1">
                Personal activo ({activeMembers.length}):
              </span>
              {activeMembers.map((m) => {
                const badge = m.role ? getRoleBadgeStyle(m.role) : null;
                return (
                  <span
                    key={m.id}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-800"
                  >
                    <span className="font-medium">{m.name}</span>
                    {m.role && badge && (
                      <span
                        className={`text-[10px] px-1.5 py-0 rounded border ${badge.bgClass} ${badge.textClass} ${badge.borderClass}`}
                      >
                        {m.role}
                      </span>
                    )}
                  </span>
                );
              })}
            </div>
          )}

          {/* Structured Rotation, Constraints & Tarde Balancing */}
          <div className="border border-slate-200 rounded-xl bg-slate-50/70 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowRotationAdvanced((v) => !v)}
              className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-slate-100/70 transition-colors"
            >
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                <span className="text-xs font-semibold text-slate-800">
                  Rotación, restricciones y equilibrio de tardes
                </span>
                <span className="hidden sm:inline-block text-[11px] text-slate-500">
                  · {selectedModeInfo?.label}
                  {rotationOptions.balanceTardes ? ' · Tardes equilibradas' : ''}
                </span>
              </div>
              {showRotationAdvanced ? (
                <ChevronUp className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              )}
            </button>

            {showRotationAdvanced && (
              <div className="px-4 pb-4 pt-2 border-t border-slate-200/80 space-y-3 bg-white/70">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="rotation-mode-select"
                      className="block text-[11px] font-medium text-slate-700 mb-1"
                    >
                      Modo de rotación
                    </label>
                    <select
                      id="rotation-mode-select"
                      value={rotationOptions.rotationMode}
                      onChange={(e) =>
                        setRotationOptions((prev) => ({
                          ...prev,
                          rotationMode: e.target.value as RotationMode,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      {ROTATION_MODE_LABELS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    {selectedModeInfo && (
                      <p className="text-[11px] text-slate-500 mt-1">{selectedModeInfo.hint}</p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="cargo-coverage-rule"
                      className="block text-[11px] font-medium text-slate-700 mb-1"
                    >
                      Regla de cobertura por cargo (opcional)
                    </label>
                    <input
                      id="cargo-coverage-rule"
                      type="text"
                      maxLength={220}
                      value={rotationOptions.cargoCoverageRule}
                      onChange={(e) =>
                        setRotationOptions((prev) => ({
                          ...prev,
                          cargoCoverageRule: e.target.value,
                        }))
                      }
                      placeholder="Ej.: Mínimo 1 Encargado por la mañana o repartir cargos"
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <div className="flex flex-wrap gap-1 mt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setRotationOptions((prev) => ({
                            ...prev,
                            cargoCoverageRule: 'Mínimo 1 responsable/encargado en cada turno',
                          }))
                        }
                        className="text-[10px] px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
                      >
                        1 responsable/turno
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setRotationOptions((prev) => ({
                            ...prev,
                            cargoCoverageRule: 'Combinar cargos distintos en cada turno del día',
                          }))
                        }
                        className="text-[10px] px-2 py-0.5 rounded border border-slate-200 bg-slate-50 text-slate-600 hover:border-indigo-300 hover:text-indigo-700"
                      >
                        Mezclar cargos
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
                  {[
                    {
                      key: 'balanceTardes' as const,
                      label: 'Equilibrar tardes por igual',
                      desc: 'Reparte turnos de tarde equitativamente entre semanas y días.',
                    },
                    {
                      key: 'balanceMorningNight' as const,
                      label: 'Equilibrar mañanas y noches',
                      desc: 'Evita acumular mañanas o noches siempre en las mismas personas.',
                    },
                    {
                      key: 'balanceWeekends' as const,
                      label: 'Equilibrar fines de semana',
                      desc: 'Alterna sábados y domingos de forma justa.',
                    },
                    {
                      key: 'respectConstraints' as const,
                      label: 'Respetar libranzas y límites',
                      desc: 'Cumple días bloqueados, turnos permitidos y máx. semanal.',
                    },
                    {
                      key: 'avoidNightToMorning' as const,
                      label: 'Evitar Noche → Mañana',
                      desc: 'Impide entrar de mañana tras hacer noche el día previo.',
                    },
                    {
                      key: 'consecutiveRestDays' as const,
                      label: 'Priorizar 2 días libres seguidos',
                      desc: 'Agrupa los descansos en bloques consecutivos cuando sea posible.',
                    },
                    {
                      key: 'markRestWithFreeCode' as const,
                      label: 'Marcar días libres con "L"',
                      desc: 'Rellena automáticamente las libranzas con el estado Día libre.',
                    },
                  ].map((item) => {
                    const checked = rotationOptions[item.key];
                    return (
                      <label
                        key={item.key}
                        className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 cursor-pointer transition-colors ${
                          checked
                            ? 'border-indigo-200 bg-indigo-50/50'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setRotationOptions((prev) => ({
                              ...prev,
                              [item.key]: e.target.checked,
                            }))
                          }
                          className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold text-slate-800 leading-tight">
                            {item.label}
                          </div>
                          <div className="text-[10px] text-slate-500 leading-snug mt-0.5">
                            {item.desc}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>

                {activeMembers.length > 0 && (
                  <div className="pt-1 border-t border-slate-100">
                    <div className="text-[11px] font-medium text-slate-700 mb-1.5">
                      Exentos de turno de Tarde (opcional — no entrarán en el reparto de tardes):
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeMembers.map((m) => {
                        const excluded = sanitizedRotationOptions.excludeFromTardesMemberIds.includes(
                          m.id
                        );
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => toggleExcludeTarde(m.id)}
                            className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                              excluded
                                ? 'bg-amber-100 border-amber-300 text-amber-900'
                                : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                            }`}
                          >
                            {excluded ? `Exento: ${m.name}` : m.name}
                            {m.role ? ` (${m.role})` : ''}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Active Criteria Textarea */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="week-instructions"
                className="block text-xs font-medium text-slate-700"
              >
                Criterios y reglas adicionales para esta semana ({weekLabel})
              </label>
              {!instructions.trim() && previousWeekInstructions && (
                <button
                  type="button"
                  onClick={() => setInstructions(previousWeekInstructions)}
                  className="text-xs font-medium text-indigo-600 hover:text-indigo-700 flex items-center gap-1"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Usar reglas de la semana anterior</span>
                </button>
              )}
            </div>
            <textarea
              id="week-instructions"
              rows={2}
              maxLength={1000}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder='Ej.: "Rafa, Paco y Juan rotan cada semana de turno manteniendo el mismo turno toda la semana. Todos hacen las mismas tardes al mes."'
              className="w-full rounded-lg border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>

          {/* Conversational Chat with AI */}
          <div className="border border-slate-200 rounded-xl bg-slate-50/50 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                Conversación con la IA de turnos
              </span>
              <button
                type="button"
                disabled={loadingMode !== null}
                onClick={handleAskCriteria}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-50 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <MessageSquare className="w-3.5 h-3.5 text-indigo-600" />
                <span>
                  {loadingMode === 'criteria'
                    ? 'Analizando equipo...'
                    : 'Pedir que me pregunte criterios'}
                </span>
              </button>
            </div>

            {chatHistory.length > 0 && (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {chatHistory.map((msg, idx) => (
                  <div
                    key={idx}
                    className={`rounded-lg px-3.5 py-2.5 text-xs leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-indigo-600 text-white ml-8'
                        : 'bg-white border border-slate-200 text-slate-800 mr-8'
                    }`}
                  >
                    <div className="font-semibold mb-0.5 text-[11px] opacity-80">
                      {msg.role === 'user' ? 'Tú' : 'Asistente de turnos'}
                    </div>
                    <div className="whitespace-pre-wrap">{msg.text}</div>
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={handleSendChat} className="flex items-center gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Dile a la IA qué quieres hacer (ej.: rotar tardes por igual, un encargado de mañana)..."
                className="flex-1 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button
                type="submit"
                disabled={loadingMode !== null || !chatInput.trim()}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 bg-white text-slate-800 hover:bg-slate-100 disabled:opacity-50 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5 text-indigo-600" />
                <span>{loadingMode === 'chat' ? 'Pensando...' : 'Enviar'}</span>
              </button>
            </form>
          </div>

          {/* Dynamic Criteria Questions */}
          {questions.length > 0 && (
            <div className="border border-slate-200 rounded-xl bg-slate-50/70 p-4 space-y-3">
              <div className="text-xs font-semibold text-slate-800">
                Preguntas rápidas de la IA para afinar esta semana
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {questions.map((q) => (
                  <div
                    key={q.id}
                    className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-2.5"
                  >
                    <p className="text-xs font-semibold text-slate-900">{q.question}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {q.quickOptions.map((opt) => {
                        const selected = answers[q.id] === opt;
                        return (
                          <button
                            key={opt}
                            type="button"
                            onClick={() =>
                              setAnswers((prev) => ({
                                ...prev,
                                [q.id]: selected ? '' : opt,
                              }))
                            }
                            className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                              selected
                                ? 'bg-indigo-600 border-indigo-600 text-white'
                                : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-indigo-300'
                            }`}
                          >
                            {opt}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      type="text"
                      value={answers[q.id] || ''}
                      onChange={(e) => setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))}
                      placeholder="O escribe tu respuesta aquí..."
                      className="w-full rounded-md border border-slate-200 px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Primary Generate Action */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-slate-500">
              Al generar podrás elegir 1, 2, 3 o 4 semanas seguidas aplicando las rotaciones y equilibrio de tardes.
            </span>
            <button
              type="button"
              disabled={loadingMode !== null || activeMembers.length === 0}
              onClick={() => setShowWeeksPrompt(true)}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>
                {loadingMode === 'generate'
                  ? generateProgress || 'Generando cuadrante...'
                  : 'Organizar turnos con IA'}
              </span>
            </button>
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Generation Summary & Warnings */}
          {(multiWeekResultMsg || currentSummary || warnings.length > 0) && (
            <div className="space-y-2 pt-1">
              {multiWeekResultMsg && (
                <div className="flex items-start gap-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-xs text-indigo-950">
                  <CalendarRange className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                  <span>{multiWeekResultMsg}</span>
                </div>
              )}
              {currentSummary && (
                <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-950">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{currentSummary}</span>
                </div>
              )}
              {warnings.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900 space-y-1">
                  <div className="font-semibold">Observaciones de cobertura:</div>
                  <ul className="list-disc list-inside space-y-0.5">
                    {warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Ask 1 / 2 / 3 / 4 Weeks Modal */}
      {showWeeksPrompt && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4"
          onClick={() => setShowWeeksPrompt(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <CalendarRange className="w-5 h-5 text-indigo-600 shrink-0" />
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    ¿Para cuántas semanas quieres generar los turnos?
                  </h3>
                  <p className="text-xs text-slate-500">
                    Empezando por <strong>{weekLabel}</strong>
                    {teamName ? ` (${teamName})` : ''}.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowWeeksPrompt(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              {(
                [
                  {
                    count: 1 as const,
                    title: '1 semana',
                    desc: `Solo ${weekLabel}`,
                  },
                  {
                    count: 2 as const,
                    title: '2 semanas (con rotación)',
                    desc: `${weekLabel} y ${formatWeekLabel(addDays(weekStart, 7))}`,
                  },
                  {
                    count: 3 as const,
                    title: '3 semanas (con rotación)',
                    desc: `${weekLabel}, ${formatWeekLabel(addDays(weekStart, 7))} y ${formatWeekLabel(addDays(weekStart, 14))}`,
                  },
                  {
                    count: 4 as const,
                    title: '4 semanas / mes completo (con rotación)',
                    desc: `4 semanas seguidas desde ${weekLabel} hasta ${formatWeekLabel(addDays(weekStart, 21))}`,
                  },
                ]
              ).map((opt) => {
                const active = selectedWeekCount === opt.count;
                return (
                  <button
                    key={opt.count}
                    type="button"
                    onClick={() => setSelectedWeekCount(opt.count)}
                    className={`w-full text-left px-4 py-3 rounded-lg border transition-colors ${
                      active
                        ? 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-600'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900">{opt.title}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{opt.desc}</div>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowWeeksPrompt(false)}
                className="px-3.5 py-2 text-xs font-medium border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleGenerateWeeks(selectedWeekCount)}
                className="px-4 py-2 text-xs font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 flex items-center gap-1.5"
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span>
                  Generar {selectedWeekCount} {selectedWeekCount === 1 ? 'semana' : 'semanas'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

