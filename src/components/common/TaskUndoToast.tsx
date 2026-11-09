import React from 'react';
import { useApp } from '../../context/AppContext';
import { CheckCircle2, RotateCcw, X, Undo2 } from 'lucide-react';

export const TaskUndoToast: React.FC = () => {
  const { taskUndo, undoTaskAction, dismissTaskUndo } = useApp();

  if (!taskUndo) return null;

  const isCompleted = taskUndo.actionType === 'completed';

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 left-1/2 -translate-x-1/2 z-40 w-full max-w-md px-4 pointer-events-none"
    >
      <div className="bg-slate-900/95 text-white backdrop-blur-md border border-slate-700/80 rounded-2xl p-3 shadow-2xl flex items-center justify-between gap-3 pointer-events-auto">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div
            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
              isCompleted
                ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                : 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
            }`}
          >
            {isCompleted ? <CheckCircle2 className="w-4 h-4" /> : <RotateCcw className="w-4 h-4" />}
          </div>
          <p className="text-xs text-slate-200 font-medium truncate" title={taskUndo.message}>
            {taskUndo.message}
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={undoTaskAction}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold shadow-sm transition-all active:scale-95 focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
            aria-label="Amalni bekor qilish"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>Bekor qilish</span>
          </button>

          <button
            type="button"
            onClick={dismissTaskUndo}
            aria-label="Xabarni yopish"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors focus-visible:ring-2 focus-visible:ring-slate-500 focus:outline-none"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
