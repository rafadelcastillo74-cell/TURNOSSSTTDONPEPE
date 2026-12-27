import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '1mb' }));

app.use('/api', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY no está configurada en el servidor.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractGeminiErrorInfo(err: unknown): {
  code: number;
  status: string;
  rawMessage: string;
  isTransient: boolean;
} {
  const rawMessage = err instanceof Error ? err.message : String(err || '');
  let code = typeof (err as { status?: unknown })?.status === 'number'
    ? Number((err as { status?: number }).status)
    : 500;
  let status = '';
  let parsedMessage = rawMessage;

  const jsonMatch = rawMessage.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const obj = JSON.parse(jsonMatch[0]) as {
        error?: { code?: number; message?: string; status?: string };
      };
      if (obj?.error) {
        if (typeof obj.error.code === 'number') code = obj.error.code;
        if (typeof obj.error.status === 'string') status = obj.error.status;
        if (typeof obj.error.message === 'string') parsedMessage = obj.error.message;
      }
    } catch {
      // ignore non-JSON error fragments
    }
  }

  const isTransient =
    code === 503 ||
    code === 502 ||
    code === 504 ||
    code === 429 ||
    status === 'UNAVAILABLE' ||
    status === 'RESOURCE_EXHAUSTED' ||
    /high demand|unavailable|overloaded|temporarily|try again later|timeout|fetch failed|econnreset/i.test(
      parsedMessage
    );

  return { code, status, rawMessage: parsedMessage, isTransient };
}

type GenerateContentParamsNoModel = Omit<
  Parameters<GoogleGenAI['models']['generateContent']>[0],
  'model'
>;

async function generateWithResilience(
  ai: GoogleGenAI,
  params: GenerateContentParamsNoModel
) {
  const attempts: Array<{ model: string; waitBeforeMs: number }> = [
    { model: 'gemini-4-hydrogen', waitBeforeMs: 0 },
    { model: 'gemini-4-hydrogen', waitBeforeMs: 900 },
    { model: 'gemini-4-hydrogen', waitBeforeMs: 1800 },
    { model: 'gemini-3.1-flash-lite', waitBeforeMs: 600 },
    { model: 'gemini-3.1-flash-lite', waitBeforeMs: 1500 },
  ];

  let lastErr: unknown;
  for (let i = 0; i < attempts.length; i++) {
    const { model, waitBeforeMs } = attempts[i];
    if (waitBeforeMs > 0) {
      const jitter = Math.floor(Math.random() * 250);
      await sleep(waitBeforeMs + jitter);
    }
    try {
      return await ai.models.generateContent({
        model,
        ...params,
      });
    } catch (err) {
      lastErr = err;
      const info = extractGeminiErrorInfo(err);
      console.warn(
        `Gemini call failed (model=${model}, attempt=${i + 1}/${attempts.length}, code=${info.code}, status=${info.status || 'ERR'}): ${info.rawMessage}`
      );
      if (!info.isTransient) {
        throw err;
      }
    }
  }
  throw lastErr;
}

interface ShiftTypeInput {
  id: string;
  name: string;
  code: string;
  startTime: string;
  endTime: string;
  minStaff: number;
  maxStaff: number;
  active: boolean;
  hasNightHours?: boolean;
}

interface TeamMemberInput {
  id: string;
  name: string;
  role: string;
  allowedShiftIds: string[];
  preferredShiftIds: string[];
  unavailableDays: string[];
  maxWeeklyShifts: number;
  notes: string;
  active: boolean;
}

interface PreviousWeekContext {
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

interface RotationOptionsInput {
  rotationMode?: 'auto' | 'weekly_same_shift' | 'balance_mixed' | 'fixed_shift_rotate_rest';
  balanceTardes?: boolean;
  balanceMorningNight?: boolean;
  balanceWeekends?: boolean;
  respectConstraints?: boolean;
  avoidNightToMorning?: boolean;
  consecutiveRestDays?: boolean;
  markRestWithFreeCode?: boolean;
  cargoCoverageRule?: string;
  excludeFromTardesMemberIds?: string[];
}

interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

const DAY_KEYS = ['lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dom'] as const;

type ShiftPeriod = 'absence' | 'manana' | 'tarde' | 'noche' | 'otro';

function parseHHMM(hhmm: string): number | null {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm)) return null;
  const [hStr, mStr] = hhmm.split(':');
  return Number(hStr) * 60 + Number(mStr);
}

function normStr(val?: string): string {
  return String(val || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function classifyPeriodFromFields(
  name: string,
  code?: string,
  startTime?: string,
  hasNightHours?: boolean
): ShiftPeriod {
  const n = normStr(name);
  const c = normStr(code);
  if (
    hasNightHours ||
    n.includes('noche') ||
    c === 'n' ||
    c === 'noc'
  ) {
    return 'noche';
  }
  if (n.includes('tarde') || c === 't' || c === 'tar') {
    return 'tarde';
  }
  if (n.includes('manana') || c === 'm' || c === 'man') {
    return 'manana';
  }
  if (
    n.includes('libre') ||
    n.includes('vacacion') ||
    n.includes('enferm') ||
    n.includes('asuntos') ||
    n.includes('festivo') ||
    c === 'l' ||
    c === 'vac' ||
    c === 'enf' ||
    c === 'ap' ||
    c === 'f'
  ) {
    return 'absence';
  }
  const mins = startTime ? parseHHMM(startTime) : null;
  if (mins !== null) {
    if (mins >= 21 * 60 || mins < 5 * 60) return 'noche';
    if (mins >= 13 * 60 && mins < 21 * 60) return 'tarde';
    if (mins >= 5 * 60 && mins < 13 * 60) return 'manana';
  }
  return 'otro';
}

app.post('/api/generate-schedule', async (req, res) => {
  try {
    const {
      mode = 'generate',
      weekStart,
      weekLabel,
      shiftTypes = [],
      teamMembers = [],
      instructions = '',
      rotationOptions,
      answeredCriteria = [],
      chatHistory = [],
      previousWeeks = [],
      rotationStep = 1,
      totalWeeksToGenerate = 1,
    } = req.body as {
      mode?: 'ask_criteria' | 'chat' | 'generate';
      weekStart: string;
      weekLabel: string;
      shiftTypes: ShiftTypeInput[];
      teamMembers: TeamMemberInput[];
      instructions: string;
      rotationOptions?: RotationOptionsInput;
      answeredCriteria?: { question: string; answer: string }[];
      chatHistory?: ChatTurn[];
      previousWeeks?: PreviousWeekContext[];
      rotationStep?: number;
      totalWeeksToGenerate?: number;
    };

    const activeShifts = shiftTypes.filter((s) => s.active);
    const activeMembers = teamMembers.filter((m) => m.active);

    if (activeShifts.length === 0) {
      res.status(400).json({ error: 'Debes tener al menos un tipo de turno activo.' });
      return;
    }
    if (activeMembers.length === 0) {
      res.status(400).json({ error: 'Debes añadir al menos un miembro activo en el equipo.' });
      return;
    }

    const effectiveRotation = {
      rotationMode: rotationOptions?.rotationMode ?? 'auto',
      balanceTardes: rotationOptions?.balanceTardes ?? true,
      balanceMorningNight: rotationOptions?.balanceMorningNight ?? true,
      balanceWeekends: rotationOptions?.balanceWeekends ?? false,
      respectConstraints: rotationOptions?.respectConstraints ?? true,
      avoidNightToMorning: rotationOptions?.avoidNightToMorning ?? true,
      consecutiveRestDays: rotationOptions?.consecutiveRestDays ?? false,
      markRestWithFreeCode: rotationOptions?.markRestWithFreeCode ?? true,
      cargoCoverageRule: String(rotationOptions?.cargoCoverageRule ?? '').trim().slice(0, 220),
      excludeFromTardesMemberIds: Array.isArray(rotationOptions?.excludeFromTardesMemberIds)
        ? rotationOptions.excludeFromTardesMemberIds
        : [],
    };
    const excludeFromTardesSet = new Set(effectiveRotation.excludeFromTardesMemberIds);

    const NON_WORK_IDS = new Set([
      'estado_libre',
      'estado_vacaciones',
      'estado_enfermo',
      'estado_asuntos',
      'estado_festivo',
    ]);
    const isAbsenceShift = (s: ShiftTypeInput) =>
      NON_WORK_IDS.has(s.id) ||
      s.id.startsWith('estado_') ||
      (s.startTime === '00:00' && s.endTime === '00:00' && s.minStaff === 0);

    const getShiftPeriod = (s: ShiftTypeInput): ShiftPeriod =>
      isAbsenceShift(s)
        ? 'absence'
        : classifyPeriodFromFields(s.name, s.code, s.startTime, s.hasNightHours);

    const workShifts = activeShifts.filter((s) => !isAbsenceShift(s));
    const absenceShifts = activeShifts.filter((s) => isAbsenceShift(s));

    if (workShifts.length === 0) {
      res.status(400).json({ error: 'Debes tener al menos un turno de trabajo activo (Mañana, Tarde, Noche, etc.).' });
      return;
    }

    // Build lookup maps to summarize historical cumulative counts (for fair tarde/morning/night/weekend balancing)
    const shiftByIdAll = new Map(shiftTypes.map((s) => [s.id, s]));
    const shiftByNormName = new Map(shiftTypes.map((s) => [normStr(s.name), s]));
    const memberIdByNormName = new Map(activeMembers.map((m) => [normStr(m.name), m.id]));

    const histStats = new Map<
      string,
      {
        tardes: number;
        mananas: number;
        noches: number;
        finesDeSemana: number;
        total: number;
        lastSundayPeriod: ShiftPeriod | null;
      }
    >();
    for (const m of activeMembers) {
      histStats.set(m.id, {
        tardes: 0,
        mananas: 0,
        noches: 0,
        finesDeSemana: 0,
        total: 0,
        lastSundayPeriod: null,
      });
    }

    const sortedPrevious = [...previousWeeks].sort((a, b) =>
      a.weekStart.localeCompare(b.weekStart)
    );

    sortedPrevious.forEach((pw, pwIdx) => {
      const isMostRecentPrev = pwIdx === sortedPrevious.length - 1;
      for (const e of pw.entries ?? []) {
        const mId =
          e.memberId && histStats.has(e.memberId)
            ? e.memberId
            : memberIdByNormName.get(normStr(e.memberName));
        if (!mId) continue;
        const stats = histStats.get(mId);
        if (!stats) continue;

        let period: ShiftPeriod = 'otro';
        const matchedShift =
          (e.shiftTypeId ? shiftByIdAll.get(e.shiftTypeId) : undefined) ||
          shiftByNormName.get(normStr(e.shiftName));

        if (matchedShift) {
          period = isAbsenceShift(matchedShift)
            ? 'absence'
            : classifyPeriodFromFields(
                matchedShift.name,
                matchedShift.code,
                matchedShift.startTime,
                matchedShift.hasNightHours
              );
        } else {
          period = classifyPeriodFromFields(e.shiftName);
        }

        if (period === 'absence') continue;
        stats.total += 1;
        if (period === 'tarde') stats.tardes += 1;
        if (period === 'manana') stats.mananas += 1;
        if (period === 'noche') stats.noches += 1;
        if (Number(e.dayIndex) >= 5) stats.finesDeSemana += 1;
        if (isMostRecentPrev && Number(e.dayIndex) === 6) {
          stats.lastSundayPeriod = period;
        }
      }
    });

    const ai = getGeminiClient();

    const contextPayload = {
      semanaObjetivo: { weekStart, weekLabel },
      dias: DAY_KEYS.map((key, idx) => ({ dayIndex: idx, key })),
      turnosActivos: activeShifts.map((s) => ({
        id: s.id,
        nombre: s.name,
        codigo: s.code,
        periodo: getShiftPeriod(s),
        tipo: isAbsenceShift(s) ? 'descanso_o_ausencia' : 'turno_trabajo',
        horario: isAbsenceShift(s) ? 'Sin horario (todo el día)' : `${s.startTime}-${s.endTime}`,
        minimoPersonas: s.minStaff,
        maximoPersonas: s.maxStaff,
      })),
      turnosTrabajo: workShifts.map((s) => s.id),
      estadosAusenciaOLibranza: absenceShifts.map((s) => ({
        id: s.id,
        nombre: s.name,
        diminutivo: s.code,
      })),
      equipoActivo: activeMembers.map((m) => ({
        id: m.id,
        nombre: m.name,
        cargo: m.role,
        exentoDeTardes: excludeFromTardesSet.has(m.id),
        turnosPermitidosIds: m.allowedShiftIds,
        turnosPreferidosIds: m.preferredShiftIds,
        diasNoDisponibles: m.unavailableDays,
        maxTurnosSemana: m.maxWeeklyShifts,
        comentarios: m.notes,
        conteoHistoricoAcumulado: histStats.get(m.id),
      })),
      reglasRotacion: effectiveRotation,
      instruccionesActuales: instructions,
      criteriosConfirmados: answeredCriteria,
      conversacionCriterios: chatHistory,
      semanasAnteriores: sortedPrevious,
    };

    if (mode === 'ask_criteria') {
      const response = await generateWithResilience(ai, {
        contents: `Analiza este equipo (incluyendo cargos, conteo histórico acumulado de tardes/mañanas/noches y exenciones), los tipos de turno, las reglas de rotación seleccionadas y las instrucciones para preparar la semana ${weekLabel}.
Formula entre 3 y 4 preguntas concretas y útiles en español para afinar criterios antes de generar el cuadrante (por ejemplo: rotación semanal vs diaria, compensación de tardes acumuladas, cobertura por cargo en cada turno o días de libranza seguidos).
Para cada pregunta incluye 3 opciones rápidas seleccionables con un clic.

Datos actuales:
${JSON.stringify(contextPayload, null, 2)}`,
        config: {
          systemInstruction:
            'Eres un asistente experto en planificación de turnos laborales en español. Hablas de forma clara, cercana y práctica.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: {
                type: Type.STRING,
                description: 'Mensaje inicial breve analizando el equipo, cargos y semanas previas.',
              },
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    question: { type: Type.STRING },
                    quickOptions: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                  required: ['id', 'question', 'quickOptions'],
                },
              },
            },
            required: ['summary', 'questions'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json(parsed);
      return;
    }

    if (mode === 'chat') {
      const response = await generateWithResilience(ai, {
        contents: `El responsable está conversando contigo para definir los criterios del cuadrante de la semana ${weekLabel}.
Lee su último mensaje en "conversacionCriterios", las "instruccionesActuales", "reglasRotacion", el "equipoActivo" (con cargos, exenciones y conteo histórico de tardes), los "turnosActivos" y las "semanasAnteriores".

Tu tarea:
1. Responde de forma clara y concisa confirmando cómo aplicarás sus reglas, incluyendo rotaciones, equilibrio de tardes (teniendo en cuenta el historial acumulado y quiénes están exentos) y cobertura por cargo si aplica.
2. Si falta algún detalle clave, haz como máximo 1 o 2 preguntas breves.
3. Redacta "refinedCriteria": un resumen completo y estructurado (máx. 900 caracteres) de TODAS las reglas acumuladas listo para guardarse y reutilizarse al generar esta semana y las siguientes.

Datos:
${JSON.stringify(contextPayload, null, 2)}`,
        config: {
          systemInstruction:
            'Eres un asistente conversacional experto en cuadrantes de turnos, cargos y rotaciones semanales equilibradas. Respondes siempre en español natural y directo.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: {
                type: Type.STRING,
                description: 'Respuesta directa al usuario confirmando las reglas y preguntando solo si falta algo.',
              },
              refinedCriteria: {
                type: Type.STRING,
                description: 'Resumen consolidado de todas las reglas y rotaciones acordadas para guardar en la semana.',
              },
              readyToGenerate: {
                type: Type.BOOLEAN,
                description: 'true si ya tienes suficiente información para generar el cuadrante.',
              },
            },
            required: ['reply', 'refinedCriteria', 'readyToGenerate'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json(parsed);
      return;
    }

    const multiWeekHint =
      totalWeeksToGenerate > 1
        ? `\nCONTEXTO MULTI-SEMANA: Estás generando la semana ${rotationStep} de un bloque de ${totalWeeksToGenerate} semanas consecutivas. Revisa cuidadosamente la semana más reciente en "semanasAnteriores" y "conteoHistoricoAcumulado" para avanzar EXACTAMENTE UN PASO la rotación y compensar turnos acumulados (especialmente Tardes).\n`
        : '';

    const rotationModeInstructions = (() => {
      switch (effectiveRotation.rotationMode) {
        case 'weekly_same_shift':
          return '- MODO ROTACIÓN SEMANAL ESTRICTA: Cada trabajador debe mantenerse en UN MISMO turno de trabajo durante toda esta semana; el equilibrio de tardes se consigue asignando esta semana el turno de Tarde a quienes menos tardes acumuladas llevan en "conteoHistoricoAcumulado" y rotando semanalmente.';
        case 'balance_mixed':
          return '- MODO EQUILIBRIO MIXTO POR DÍAS: Puedes combinar mañana/tarde/noche dentro de la misma semana para que el total de tardes (y mañanas/noches si está activo) quede lo más igualado posible entre todas las personas elegibles.';
        case 'fixed_shift_rotate_rest':
          return '- MODO TURNOS FIJOS ROTANDO DESCANSOS: Prioriza los "turnosPreferidosIds" o el turno habitual de cada trabajador y rota sus días de descanso de una semana a otra.';
        default:
          return '- MODO AUTOMÁTICO: Sigue fielmente las instrucciones escritas del usuario; si pide rotación semanal mantén el mismo turno toda la semana, y si no, equilibra las cargas semanal y diariamente.';
      }
    })();

    const response = await generateWithResilience(ai, {
      contents: `Genera el cuadrante semanal completo para ${weekLabel} (Lunes dayIndex=0 hasta Domingo dayIndex=6).${multiWeekHint}

REGLAS ESTRICTAS:
1. Cada asignación DEBE usar exactamente un "shiftTypeId" de turnosActivos y un "memberId" de equipoActivo.
2. Los códigos de "estadosAusenciaOLibranza" (como Día libre L, Vacaciones VAC, Enfermo ENF, Asuntos propios AP, Día festivo F) NO cuentan como turnos trabajados hacia maxTurnosSemana. ${effectiveRotation.markRestWithFreeCode ? 'Marca los días de libranza o descanso con "estado_libre" si está activo en turnosActivos.' : 'Deja los días de descanso sin asignación salvo vacaciones/bajas explícitas.'}
3. Para turnos de trabajo ("turnosTrabajo"): ${effectiveRotation.respectConstraints ? 'respeta SIEMPRE "turnosPermitidosIds" (si no está vacío, solo puede trabajar esos turnos), "diasNoDisponibles" (lun=0..dom=6) y "maxTurnosSemana".' : 'prioriza "turnosPermitidosIds", "diasNoDisponibles" y "maxTurnosSemana" como referencia flexible.'}
4. Ningún trabajador puede tener más de 1 turno o estado el mismo día (mismo dayIndex).
5. ${effectiveRotation.avoidNightToMorning ? 'OBLIGATORIO: NUNCA asignes turno de periodo "manana" al día siguiente de un turno de periodo "noche" (revisa también conteoHistoricoAcumulado.lastSundayPeriod para el Lunes dayIndex=0).' : 'Intenta evitar Noche seguida de Mañana cuando sea posible.'}
6. EQUILIBRIO DE TARDES Y RESTRICCIONES DE ROTACIÓN:
   ${rotationModeInstructions}
   - ${effectiveRotation.balanceTardes ? 'PRIORITARIO: Equilibra el número de turnos de periodo "tarde" (sumando conteoHistoricoAcumulado.tardes + los de esta semana) para que todas las personas elegibles terminen con prácticamente el mismo número de tardes (diferencia <= 1 siempre que sea posible).' : 'No es obligatorio forzar el equilibrio de tardes.'}
   - NUNCA asignes turno de periodo "tarde" a nadie marcado con "exentoDeTardes: true".
   - ${effectiveRotation.balanceMorningNight ? 'Equilibra también los turnos de "manana" y "noche" entre el equipo elegible.' : ''}
   - ${effectiveRotation.balanceWeekends ? 'Equilibra los sábados y domingos (dayIndex 5 y 6) de forma justa usando conteoHistoricoAcumulado.finesDeSemana.' : ''}
   - ${effectiveRotation.consecutiveRestDays ? 'Prioriza agrupar los días libres de cada trabajador en 2 días consecutivos siempre que sus libranzas y la cobertura lo permitan.' : ''}
   - ${effectiveRotation.cargoCoverageRule ? `REGLA DE COBERTURA POR CARGO: "${effectiveRotation.cargoCoverageRule}". Revisa el campo "cargo" de cada persona para cumplirlo.` : ''}
7. Lee también "instruccionesActuales", "conversacionCriterios", "criteriosConfirmados" y "comentarios" de cada miembro.
8. Intenta cubrir al menos "minimoPersonas" (y no superar "maximoPersonas") en cada día y turno de trabajo cuando el equipo lo permita, y explica cualquier falta en "warnings".

Datos:
${JSON.stringify(contextPayload, null, 2)}`,
      config: {
        systemInstruction:
          'Eres un motor de optimización de cuadrantes, cargos y rotaciones semanales. Devuelves únicamente JSON válido que cumple estrictamente los IDs proporcionados, el equilibrio de tardes, las exenciones y las restricciones.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: {
              type: Type.STRING,
              description: 'Resumen breve en español explicando la rotación aplicada, descansos y cómo quedaron equilibradas las tardes.',
            },
            warnings: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Advertencias si algún turno quedó por debajo del mínimo o hubo restricciones ajustadas.',
            },
            assignments: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  dayIndex: { type: Type.INTEGER },
                  shiftTypeId: { type: Type.STRING },
                  memberId: { type: Type.STRING },
                  note: { type: Type.STRING },
                },
                required: ['dayIndex', 'shiftTypeId', 'memberId', 'note'],
              },
            },
          },
          required: ['summary', 'warnings', 'assignments'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      summary?: string;
      warnings?: string[];
      assignments?: Array<{
        dayIndex: number;
        shiftTypeId: string;
        memberId: string;
        note?: string;
      }>;
    };

    const shiftById = new Map(activeShifts.map((s) => [s.id, s]));
    const memberMap = new Map(activeMembers.map((m) => [m.id, m]));
    const extraWarnings: string[] = [];

    const getAllowedWorkIds = (member: TeamMemberInput): string[] =>
      member.allowedShiftIds.filter((id) => {
        const s = shiftById.get(id);
        return s ? !isAbsenceShift(s) : false;
      });

    // Helper checks whether assigning `shift` to `member` on `dayIdx` is allowed given current member assignments map
    const canAssignWorkShift = (
      member: TeamMemberInput,
      dayIdx: number,
      shift: ShiftTypeInput,
      memberDaysMap: Map<number, ShiftTypeInput>,
      replacingSameDay: boolean
    ): boolean => {
      if (isAbsenceShift(shift)) return true;
      const period = getShiftPeriod(shift);
      if (period === 'tarde' && excludeFromTardesSet.has(member.id)) {
        return false;
      }
      if (effectiveRotation.respectConstraints) {
        const allowedWorkIds = getAllowedWorkIds(member);
        if (allowedWorkIds.length > 0 && !allowedWorkIds.includes(shift.id)) {
          return false;
        }
        if (member.unavailableDays.includes(DAY_KEYS[dayIdx])) {
          return false;
        }
        let workCount = 0;
        memberDaysMap.forEach((s, d) => {
          if (d !== dayIdx && !isAbsenceShift(s)) workCount += 1;
        });
        if (!replacingSameDay && workCount >= member.maxWeeklyShifts) {
          return false;
        }
        if (replacingSameDay && workCount >= member.maxWeeklyShifts) {
          return false;
        }
      }
      if (effectiveRotation.avoidNightToMorning) {
        if (period === 'manana') {
          if (dayIdx === 0) {
            if (histStats.get(member.id)?.lastSundayPeriod === 'noche') return false;
          } else {
            const prevShift = memberDaysMap.get(dayIdx - 1);
            if (prevShift && getShiftPeriod(prevShift) === 'noche') return false;
          }
        }
        if (period === 'noche' && dayIdx < 6) {
          const nextShift = memberDaysMap.get(dayIdx + 1);
          if (nextShift && getShiftPeriod(nextShift) === 'manana') return false;
        }
      }
      return true;
    };

    // First pass: deterministic sanitization respecting hard rules
    const seenMemberDay = new Set<string>();
    const memberDays = new Map<string, Map<number, ShiftTypeInput>>();
    for (const m of activeMembers) {
      memberDays.set(m.id, new Map());
    }

    const cleanAssignments: Array<{
      dayIndex: number;
      shiftTypeId: string;
      memberId: string;
      memberName: string;
      note: string;
    }> = [];

    for (const item of parsed.assignments ?? []) {
      const dayIdx = Number(item.dayIndex);
      if (!Number.isInteger(dayIdx) || dayIdx < 0 || dayIdx > 6) continue;
      const shift = shiftById.get(item.shiftTypeId);
      if (!shift) continue;
      const member = memberMap.get(item.memberId);
      if (!member) continue;

      const memberDayKey = `${member.id}::${dayIdx}`;
      if (seenMemberDay.has(memberDayKey)) continue;

      const mDaysMap = memberDays.get(member.id)!;
      if (!isAbsenceShift(shift)) {
        if (!canAssignWorkShift(member, dayIdx, shift, mDaysMap, false)) {
          continue;
        }
      }

      seenMemberDay.add(memberDayKey);
      mDaysMap.set(dayIdx, shift);
      cleanAssignments.push({
        dayIndex: dayIdx,
        shiftTypeId: shift.id,
        memberId: member.id,
        memberName: member.name,
        note: (item.note ?? '').slice(0, 160),
      });
    }

    // Deterministic Tarde balancing repair pass (when allowed to mix shifts across days)
    const eligibleForTardes = activeMembers.filter((m) => {
      if (excludeFromTardesSet.has(m.id)) return false;
      const allowed = getAllowedWorkIds(m);
      if (allowed.length === 0) {
        return workShifts.some((s) => getShiftPeriod(s) === 'tarde');
      }
      return allowed.some((id) => {
        const s = shiftById.get(id);
        return s ? getShiftPeriod(s) === 'tarde' : false;
      });
    });

    const getWeekTardeCount = (memberId: string): number =>
      cleanAssignments.reduce((acc, a) => {
        if (a.memberId !== memberId) return acc;
        const s = shiftById.get(a.shiftTypeId);
        return s && getShiftPeriod(s) === 'tarde' ? acc + 1 : acc;
      }, 0);

    const getCumulativeTardes = (memberId: string): number =>
      (histStats.get(memberId)?.tardes ?? 0) + getWeekTardeCount(memberId);

    if (
      effectiveRotation.balanceTardes &&
      effectiveRotation.rotationMode !== 'weekly_same_shift' &&
      eligibleForTardes.length >= 2
    ) {
      let swapsDone = 0;
      for (let iter = 0; iter < 24; iter++) {
        const withCounts = eligibleForTardes.map((m) => ({
          member: m,
          cumTardes: getCumulativeTardes(m.id),
          weekTardes: getWeekTardeCount(m.id),
        }));
        withCounts.sort((a, b) => b.cumTardes - a.cumTardes);

        const maxCandidates = withCounts.filter((x) => x.weekTardes > 0);
        if (maxCandidates.length === 0) break;
        const maxEntry = maxCandidates[0];
        const minEntry = withCounts[withCounts.length - 1];
        if (maxEntry.member.id === minEntry.member.id) break;
        if (maxEntry.cumTardes - minEntry.cumTardes < 2) break;

        let swappedThisRound = false;
        const maxMap = memberDays.get(maxEntry.member.id)!;
        const minMap = memberDays.get(minEntry.member.id)!;

        // Case A: Same-day swap between maxEntry (Tarde) and minEntry (non-Tarde work shift)
        for (let d = 0; d <= 6 && !swappedThisRound; d++) {
          const idxMax = cleanAssignments.findIndex(
            (a) => a.memberId === maxEntry.member.id && a.dayIndex === d
          );
          const idxMin = cleanAssignments.findIndex(
            (a) => a.memberId === minEntry.member.id && a.dayIndex === d
          );
          if (idxMax < 0 || idxMin < 0) continue;

          const sMax = shiftById.get(cleanAssignments[idxMax].shiftTypeId);
          const sMin = shiftById.get(cleanAssignments[idxMin].shiftTypeId);
          if (!sMax || !sMin) continue;
          if (getShiftPeriod(sMax) !== 'tarde') continue;
          if (isAbsenceShift(sMin) || getShiftPeriod(sMin) === 'tarde') continue;

          if (
            canAssignWorkShift(minEntry.member, d, sMax, minMap, true) &&
            canAssignWorkShift(maxEntry.member, d, sMin, maxMap, true)
          ) {
            cleanAssignments[idxMax].shiftTypeId = sMin.id;
            cleanAssignments[idxMin].shiftTypeId = sMax.id;
            maxMap.set(d, sMin);
            minMap.set(d, sMax);
            swappedThisRound = true;
            swapsDone += 1;
          }
        }

        // Case B: Cross-day swap (maxEntry gives Tarde on d1 to resting minEntry; minEntry gives non-Tarde on d2 to resting maxEntry)
        if (!swappedThisRound) {
          for (let d1 = 0; d1 <= 6 && !swappedThisRound; d1++) {
            const idxMaxTarde = cleanAssignments.findIndex(
              (a) => a.memberId === maxEntry.member.id && a.dayIndex === d1
            );
            if (idxMaxTarde < 0) continue;
            const sMaxTarde = shiftById.get(cleanAssignments[idxMaxTarde].shiftTypeId);
            if (!sMaxTarde || getShiftPeriod(sMaxTarde) !== 'tarde') continue;

            // Check minEntry is not working on d1
            const idxMinOnD1 = cleanAssignments.findIndex(
              (a) => a.memberId === minEntry.member.id && a.dayIndex === d1
            );
            const sMinOnD1 = idxMinOnD1 >= 0 ? shiftById.get(cleanAssignments[idxMinOnD1].shiftTypeId) : null;
            if (sMinOnD1 && !isAbsenceShift(sMinOnD1)) continue;
            if (!canAssignWorkShift(minEntry.member, d1, sMaxTarde, minMap, false)) continue;

            for (let d2 = 0; d2 <= 6 && !swappedThisRound; d2++) {
              if (d2 === d1) continue;
              const idxMinOther = cleanAssignments.findIndex(
                (a) => a.memberId === minEntry.member.id && a.dayIndex === d2
              );
              if (idxMinOther < 0) continue;
              const sMinOther = shiftById.get(cleanAssignments[idxMinOther].shiftTypeId);
              if (!sMinOther || isAbsenceShift(sMinOther) || getShiftPeriod(sMinOther) === 'tarde') {
                continue;
              }
              const idxMaxOnD2 = cleanAssignments.findIndex(
                (a) => a.memberId === maxEntry.member.id && a.dayIndex === d2
              );
              const sMaxOnD2 = idxMaxOnD2 >= 0 ? shiftById.get(cleanAssignments[idxMaxOnD2].shiftTypeId) : null;
              if (sMaxOnD2 && !isAbsenceShift(sMaxOnD2)) continue;
              if (!canAssignWorkShift(maxEntry.member, d2, sMinOther, maxMap, false)) continue;

              // Perform cross-day exchange
              cleanAssignments[idxMaxTarde].memberId = minEntry.member.id;
              cleanAssignments[idxMaxTarde].memberName = minEntry.member.name;
              cleanAssignments[idxMinOther].memberId = maxEntry.member.id;
              cleanAssignments[idxMinOther].memberName = maxEntry.member.name;

              if (idxMinOnD1 >= 0) {
                cleanAssignments[idxMinOnD1].memberId = maxEntry.member.id;
                cleanAssignments[idxMinOnD1].memberName = maxEntry.member.name;
              }
              if (idxMaxOnD2 >= 0) {
                cleanAssignments[idxMaxOnD2].memberId = minEntry.member.id;
                cleanAssignments[idxMaxOnD2].memberName = minEntry.member.name;
              }

              // Refresh day maps
              maxMap.set(d2, sMinOther);
              if (sMinOnD1) maxMap.set(d1, sMinOnD1);
              else maxMap.delete(d1);

              minMap.set(d1, sMaxTarde);
              if (sMaxOnD2) minMap.set(d2, sMaxOnD2);
              else minMap.delete(d2);

              swappedThisRound = true;
              swapsDone += 1;
            }
          }
        }

        if (!swappedThisRound) break;
      }

      if (swapsDone > 0) {
        const updatedCounts = eligibleForTardes.map((m) => getCumulativeTardes(m.id));
        const spread = Math.max(...updatedCounts) - Math.min(...updatedCounts);
        if (spread >= 2) {
          extraWarnings.push(
            'Por las restricciones individuales o libranzas fijas, el reparto acumulado de tardes mantiene una diferencia de ' +
              spread +
              ' turnos entre trabajadores elegibles.'
          );
        }
      }
    }

    // Fill free days with estado_libre when markRestWithFreeCode is active
    const freeShift = shiftById.get('estado_libre');
    if (effectiveRotation.markRestWithFreeCode && freeShift) {
      for (const member of activeMembers) {
        const mDaysMap = memberDays.get(member.id)!;
        for (let d = 0; d <= 6; d++) {
          if (!mDaysMap.has(d)) {
            mDaysMap.set(d, freeShift);
            cleanAssignments.push({
              dayIndex: d,
              shiftTypeId: freeShift.id,
              memberId: member.id,
              memberName: member.name,
              note: 'Día libre',
            });
          }
        }
      }
    }

    const combinedWarnings = [
      ...(Array.isArray(parsed.warnings) ? parsed.warnings : []),
      ...extraWarnings,
    ].slice(0, 12);

    res.json({
      summary: (parsed.summary ?? 'Cuadrante semanal generado.').slice(0, 600),
      warnings: combinedWarnings,
      assignments: cleanAssignments,
    });
  } catch (err) {
    const info = extractGeminiErrorInfo(err);
    console.error('Error in /api/generate-schedule:', err);
    if (info.code === 503 || info.status === 'UNAVAILABLE') {
      res.status(503).json({
        error:
          'El modelo de IA está saturado temporalmente por alta demanda (503). Espera unos segundos y vuelve a intentarlo.',
      });
      return;
    }
    if (info.code === 429 || info.status === 'RESOURCE_EXHAUSTED') {
      res.status(429).json({
        error:
          'Se ha superado temporalmente el límite de peticiones a la IA (429). Espera unos segundos e inténtalo de nuevo.',
      });
      return;
    }
    if (
      info.code === 403 ||
      info.status === 'PERMISSION_DENIED' ||
      /API_KEY_INVALID|api key/i.test(info.rawMessage)
    ) {
      res.status(info.code === 403 ? 403 : 400).json({
        error:
          'La clave de API de Gemini no es válida o no tiene permisos. Revisa Settings > Secrets.',
      });
      return;
    }
    res.status(info.code >= 400 && info.code < 600 ? info.code : 500).json({
      error: info.rawMessage || 'Error interno generando los turnos.',
    });
  }
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
