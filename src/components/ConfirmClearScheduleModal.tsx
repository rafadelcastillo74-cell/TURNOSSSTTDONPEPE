import React, { useState } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';

interface ConfirmClearScheduleModalProps {
  scope: 'semana' | 'mes';
  teamName: string;
  periodLabel: string;
  entryCount: number;
  loadingCount?: boolean;
  clearing: boolean;
  errorMsg?: string | null;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

export const ConfirmClearScheduleModal: React.FC<ConfirmClearScheduleModalProps> = ({
  scope,
  teamName,
  periodLabel,
  entryCount,
  loadingCount = false,
  clearing,
  errorMsg = null,
  onConfirm,
  onClose,
}) => {
  const [confirmed, setConfirmed] = useState(false);
  const isMonth = scope === 'mes';
  const canSubmit = !loadingCount && !clearing && entryCount > 0 && confirmed;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !clearing) onClose();
      }}
    >
      <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-600 shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900 font-display">
                {isMonth ? 'Vaciar todo el mes' : 'Vaciar toda la semana'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {teamName} · <span className="font-medium text-slate-700">{periodLabel}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={clearing}
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
            aria-label="Cerrar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700 space-y-1.5">
          {loadingCount ? (
            <div className="text-slate-600">Calculando los turnos asignados en este periodo...</div>
          ) : entryCount === 0 ? (
            <div className="text-slate-600">
              No hay ningún turno o estado asignado en{' '}
              <strong className="text-slate-900">{periodLabel}</strong>.
            </div>
          ) : (
            <>
              <div>
                Se eliminarán{' '}
                <strong className="text-rose-700 font-mono-tabular">
                  {entryCount} {entryCount === 1 ? 'turno o estado asignado' : 'turnos y estados asignados'}
                </strong>{' '}
                {isMonth
                  ? `de todos los días de ${periodLabel}.`
                  : `de la semana ${periodLabel}.`}
              </div>
              <div className="text-[11px] text-slate-500">
                Las personas del equipo, los tipos de turnos y las reglas guardadas no se borrarán.
              </div>
            </>
          )}
        </div>

        {!loadingCount && entryCount > 0 && (
          <label className="flex items-start gap-2.5 p-3 rounded-lg border border-rose-200 bg-rose-50/50 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={clearing}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-rose-300 text-rose-600 focus:ring-rose-500"
            />
            <span className="text-xs font-medium text-rose-950 leading-snug">
              Confirmo que quiero borrar{' '}
              {isMonth ? `todo el mes de ${periodLabel}` : `toda la semana (${periodLabel})`} y sé que esta acción no se puede deshacer.
            </span>
          </label>
        )}

        {errorMsg && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
            {errorMsg}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={clearing}
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-medium border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => void onConfirm()}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-40 flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>
              {clearing
                ? 'Vaciando...'
                : isMonth
                ? 'Sí, vaciar todo el mes'
                : 'Sí, vaciar toda la semana'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
