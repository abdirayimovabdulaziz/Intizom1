import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Task, TaskPriority } from '../../types';
import {
  formatDateYMD,
  formatUzbekDateLabel,
} from '../../utils/uzbekNlp';
import { addDaysToYMD } from '../../utils/domainCalculations';
import { ModalSheet } from '../common/ModalSheet';
import { triggerHaptic } from '../../utils/telegram';
import {
  CheckCircle2,
  Circle,
  Clock,
  Plus,
  Search,
  Trash2,
  MoreVertical,
  Calendar,
  AlertCircle,
  X,
  Sparkles,
  CheckSquare,
  Flame,
  Repeat,
  ChevronRight,
  Pill,
  Pencil,
  RotateCcw,
} from 'lucide-react';

export const TabVazifalar: React.FC<{
  isAddModalOpen: boolean;
  setIsAddModalOpen: (open: boolean) => void;
}> = ({ isAddModalOpen, setIsAddModalOpen }) => {
  const {
    todayStr,
    todayDayOfWeek,
    tasks,
    habits,
    toggleHabitToday,
    addTask,
    updateTask,
    toggleTaskComplete,
    postponeTask,
    deleteTask,
    setActiveTab,
    settings,
  } = useApp();

  const [filter, setFilter] = useState<'bugun' | 'kelgusi' | 'bajarilgan' | 'hammasi'>('bugun');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMenuTaskId, setActiveMenuTaskId] = useState<string | null>(null);

  // New task form state
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(todayStr);
  const [time, setTime] = useState('15:30');
  const [category, setCategory] = useState<'vazifa' | 'uchrashuv'>('vazifa');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [notes, setNotes] = useState('');
  const [createError, setCreateError] = useState('');
  const [isSubmittingCreate, setIsSubmittingCreate] = useState(false);

  // Edit task state
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDate, setEditDate] = useState(todayStr);
  const [editTime, setEditTime] = useState('');
  const [editCategory, setEditCategory] = useState<'vazifa' | 'uchrashuv'>('vazifa');
  const [editPriority, setEditPriority] = useState<TaskPriority>('medium');
  const [editNotes, setEditNotes] = useState('');
  const [editError, setEditError] = useState('');
  const [isSubmittingEdit, setIsSubmittingEdit] = useState(false);

  const openEditModal = (task: Task) => {
    setEditingTask(task);
    setEditTitle(task.title);
    setEditDate(task.date);
    setEditTime(task.time || '');
    setEditCategory(task.category || 'vazifa');
    setEditPriority(task.priority || 'medium');
    setEditNotes(task.notes || '');
    setEditError('');
    setIsSubmittingEdit(false);
    setActiveMenuTaskId(null);
  };

  const handleUpdateTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingEdit || !editingTask) return;

    const trimmed = editTitle.trim();
    if (!trimmed) {
      setEditError("Vazifa nomi kiritilishi shart.");
      return;
    }

    setIsSubmittingEdit(true);
    try {
      updateTask(editingTask.id, {
        title: trimmed,
        date: editDate,
        time: editTime.trim() || undefined,
        category: editCategory,
        priority: editPriority,
        notes: editNotes.trim() || undefined,
      });

      setEditingTask(null);
    } catch (err: any) {
      setEditError(err?.message || "Vazifani yangilashda xatolik yuz berdi.");
    } finally {
      setIsSubmittingEdit(false);
    }
  };

  const filteredTasks = tasks.filter(task => {
    // Search query
    if (searchQuery.trim() && !task.title.toLowerCase().includes(searchQuery.toLowerCase())) {
      return false;
    }

    if (filter === 'bugun') {
      return task.date === todayStr && task.status !== 'cancelled';
    }
    if (filter === 'kelgusi') {
      return task.date > todayStr && task.status !== 'completed' && task.status !== 'cancelled';
    }
    if (filter === 'bajarilgan') {
      return task.status === 'completed';
    }
    return task.status !== 'cancelled';
  });

  const handleCreateTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingCreate) return;

    const trimmed = title.trim();
    if (!trimmed) {
      setCreateError("Vazifa nomi kiritilishi shart.");
      return;
    }

    setIsSubmittingCreate(true);
    try {
      addTask({
        title: trimmed,
        category,
        date,
        time: time || undefined,
        status: 'pending',
        priority,
        notes: notes.trim() || undefined,
        source: 'miniapp',
      });

      setTitle('');
      setNotes('');
      setCreateError('');
      setIsAddModalOpen(false);
    } catch (err: any) {
      setCreateError(err?.message || "Vazifani qo'shishda xatolik yuz berdi.");
    } finally {
      setIsSubmittingCreate(false);
    }
  };

  const setDateOffset = (days: number) => {
    setDate(addDaysToYMD(todayStr, days));
  };

  // Today's active habits calculation
  const todayHabits = habits.filter(h => {
    if (h.isArchived) return false;
    if (h.frequency === 'daily') return true;
    if (h.frequency === 'weekly_target') return true;
    return h.daysOfWeek?.includes(todayDayOfWeek);
  });
  const completedHabitsCount = todayHabits.filter(h => !!h.history[todayStr]?.completed).length;

  return (
    <div className="space-y-4 pb-6">
      {/* Top Header & Action Buttons */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold text-slate-100">Bugungi Vazifalar & Odatlar</h2>
          <p className="text-xs text-slate-400">Kunlik ishlar va bugun bajarilishi kerak bo'lgan odatlar</p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setActiveTab('kalendar')}
            className="bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium text-xs px-2.5 py-2 rounded-xl flex items-center gap-1.5 transition-all shadow-sm active:scale-95 border border-slate-700 min-h-[40px]"
            title="Oylik kalendarga o'tish"
          >
            <Calendar className="w-4 h-4 text-sky-400" />
            <span className="hidden sm:inline">Kalendar</span>
          </button>
          <button
            onClick={() => setIsAddModalOpen(true)}
            className="bg-sky-600 hover:bg-sky-500 text-white font-medium text-xs px-3 py-2 rounded-xl flex items-center gap-1.5 transition-all shadow-sm active:scale-95 min-h-[40px]"
          >
            <Plus className="w-4 h-4" />
            <span>Yangi vazifa</span>
          </button>
        </div>
      </div>

      {/* BUGUNGI ODATLAR & QABULLAR (Kreatin, Suv, Mutolaa...) */}
      {todayHabits.length > 0 && (
        <div className="bg-slate-900/90 border border-emerald-500/30 rounded-2xl p-3.5 shadow-sm space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
                <Repeat className="w-3.5 h-3.5" />
              </div>
              <div>
                <h3 className="font-bold text-xs text-slate-100 flex items-center gap-1.5">
                  <span>Bugungi Odatlar</span>
                  <span className="text-[10px] font-mono px-1.5 py-0.2 rounded-full bg-emerald-500/20 text-emerald-400 font-bold border border-emerald-500/30">
                    {completedHabitsCount}/{todayHabits.length}
                  </span>
                </h3>
              </div>
            </div>

            <button
              onClick={() => setActiveTab('maqsadlar')}
              className="text-[11px] text-emerald-400 hover:text-emerald-300 font-medium flex items-center gap-0.5 transition-colors"
            >
              <span>Odatlar boshqaruvi</span>
              <ChevronRight className="w-3 h-3" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {todayHabits.map(habit => {
              const isDone = !!habit.history[todayStr]?.completed;
              return (
                <div
                  key={habit.id}
                  onClick={() => toggleHabitToday(habit.id)}
                  className={`p-2.5 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-2.5 select-none ${
                    isDone
                      ? 'bg-emerald-950/25 border-emerald-500/40 text-emerald-300'
                      : 'bg-slate-800/80 border-slate-700/80 hover:border-emerald-500/30 text-slate-200 active:scale-98'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className={`text-xs font-semibold truncate ${isDone ? 'line-through text-slate-400' : 'text-slate-100'}`}>
                        {habit.title}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] text-slate-400 mt-0.5">
                      {habit.dosage && <span className="text-emerald-400 font-medium">{habit.dosage}</span>}
                      {habit.dosage && habit.timeSlot && <span aria-hidden="true">·</span>}
                      {habit.timeSlot && <span className="truncate">{habit.timeSlot}</span>}
                      <span aria-hidden="true">·</span>
                      <span className="flex items-center gap-0.5 text-amber-400 font-medium">
                        <Flame className="w-2.5 h-2.5 fill-amber-400" />
                        {habit.streak} kun
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleHabitToday(habit.id);
                    }}
                    className="shrink-0 p-1 rounded-lg hover:bg-slate-700/50 transition-colors"
                    title={isDone ? "Bajarilgan" : "Bajarildi deb belgilash"}
                  >
                    {isDone ? (
                      <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                    ) : (
                      <Circle className="w-5 h-5 text-slate-500 hover:text-emerald-400 transition-colors" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Search Input */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          placeholder="Vazifalardan qidirish..."
          className="w-full bg-slate-900 text-slate-100 placeholder-slate-500 rounded-xl pl-9 pr-4 py-2.5 text-xs border border-slate-700/80 focus:outline-none focus:border-sky-500"
        />
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
        {[
          { key: 'bugun', label: 'Bugun' },
          { key: 'kelgusi', label: 'Kelgusi' },
          { key: 'bajarilgan', label: 'Bajarilgan' },
          { key: 'hammasi', label: 'Hammasi' },
        ].map(item => (
          <button
            key={item.key}
            onClick={() => setFilter(item.key as any)}
            className={`text-xs font-medium px-3.5 py-1.5 rounded-full whitespace-nowrap transition-all ${
              filter === item.key
                ? 'bg-sky-600 text-white shadow-sm'
                : 'bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-700/60'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Tasks List */}
      <div className="space-y-2.5">
        {filteredTasks.length === 0 ? (
          <div className="text-center py-10 px-4 bg-slate-900/40 rounded-2xl border border-dashed border-slate-800 text-slate-400 text-xs space-y-2">
            <p className="text-slate-300 font-semibold">Hozircha vazifalar mavjud emas</p>
            <p className="text-slate-400 text-[11px]">
              Yangi vazifa qo'shish uchun yuqoridagi tugmadan foydalaning yoki Telegram botga yozing!
            </p>
            <div>
              <button
                onClick={() => setIsAddModalOpen(true)}
                className="mt-1 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-semibold text-xs shadow-sm transition-all active:scale-95"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Birinchi vazifani qo'shish</span>
              </button>
            </div>
          </div>
        ) : (
          filteredTasks.map(task => {
            const isDone = task.status === 'completed';

            return (
              <div
                key={task.id}
                className={`bg-slate-900/80 border rounded-2xl p-3.5 transition-all relative ${
                  isDone
                    ? 'border-slate-800/80 opacity-60'
                    : 'border-slate-700/80 hover:border-slate-600 shadow-sm'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 flex-1 min-w-0">
                    <button
                      type="button"
                      onClick={() => toggleTaskComplete(task.id, filter)}
                      aria-label={isDone ? `Bajarishni bekor qilish: ${task.title}` : `Bajarildi deb belgilash: ${task.title}`}
                      title={isDone ? "Bajarishni bekor qilish" : "Bajarildi deb belgilash"}
                      className="mt-0.5 shrink-0 min-h-[36px] min-w-[36px] flex items-center justify-center focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none rounded-lg"
                    >
                      {isDone ? (
                        <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                      ) : (
                        <Circle className="w-5 h-5 text-slate-500 hover:text-sky-400 transition-colors" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <h4
                        className={`text-sm font-semibold truncate ${
                          isDone ? 'line-through text-slate-400' : 'text-slate-100'
                        }`}
                      >
                        {task.title}
                      </h4>

                      {task.notes && (
                        <p className="text-xs text-slate-400 mt-0.5 line-clamp-1">{task.notes}</p>
                      )}

                      <div className="flex flex-wrap items-center gap-2 mt-2 text-xs">
                        {/* Date chip */}
                        <span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 font-medium flex items-center gap-1 border border-slate-700">
                          <Calendar className="w-3 h-3 text-sky-400" />
                          {formatUzbekDateLabel(task.date, task.time, todayStr)}
                        </span>

                        {/* Priority */}
                        {task.priority === 'high' && (
                          <span className="px-2 py-0.5 rounded-md bg-rose-500/10 text-rose-400 border border-rose-500/20 font-medium">
                            Yuqori
                          </span>
                        )}
                        {task.priority === 'medium' && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-400 border border-amber-500/20 font-medium">
                            O'rtacha
                          </span>
                        )}

                        {/* Category */}
                        {task.category === 'uchrashuv' && (
                          <span className="px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 font-medium">
                            Uchrashuv
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Actions Dropdown & Quick Edit Toggle */}
                  <div className="flex items-center gap-1 relative">
                    <button
                      type="button"
                      onClick={() => openEditModal(task)}
                      className="text-slate-400 hover:text-sky-400 p-1.5 rounded-lg hover:bg-slate-800 transition-colors"
                      title="O'zgartirish / Tahrirlash"
                      aria-label={`Tahrirlash: ${task.title}`}
                    >
                      <Pencil className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setActiveMenuTaskId(activeMenuTaskId === task.id ? null : task.id)
                      }
                      className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
                      aria-label="Amallar menyusi"
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>

                    {activeMenuTaskId === task.id && (
                      <div className="absolute right-0 top-8 z-20 w-52 bg-slate-800 border border-slate-700 rounded-xl shadow-2xl py-1 text-xs">
                        {isDone ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                toggleTaskComplete(task.id, filter);
                                setActiveMenuTaskId(null);
                              }}
                              className="w-full text-left px-3 py-2 text-amber-300 hover:bg-slate-700 flex items-center gap-2 font-medium"
                            >
                              <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
                              Bajarishni bekor qilish
                            </button>
                            <div className="border-t border-slate-700/80 my-0.5" />
                            <button
                              type="button"
                              onClick={() => openEditModal(task)}
                              className="w-full text-left px-3 py-2 text-slate-200 hover:bg-slate-700 flex items-center gap-2"
                            >
                              <Pencil className="w-3.5 h-3.5 text-sky-400" />
                              Tahrirlash / O'zgartirish
                            </button>
                            <div className="border-t border-slate-700 my-1" />
                            <button
                              type="button"
                              onClick={() => {
                                deleteTask(task.id);
                                setActiveMenuTaskId(null);
                              }}
                              className="w-full text-left px-3 py-2 text-rose-400 hover:bg-rose-500/10 flex items-center gap-2"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              O'chirish
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(task)}
                              className="w-full text-left px-3 py-2 text-sky-300 hover:bg-slate-700 flex items-center gap-2 font-medium"
                            >
                              <Pencil className="w-3.5 h-3.5 text-sky-400" />
                              Tahrirlash / O'zgartirish
                            </button>
                            <div className="border-t border-slate-700/80 my-0.5" />
                            <button
                              type="button"
                              onClick={() => {
                                postponeTask(task.id, 15);
                                setActiveMenuTaskId(null);
                              }}
                              className="w-full text-left px-3 py-2 text-slate-200 hover:bg-slate-700 flex items-center gap-2"
                            >
                              <Clock className="w-3.5 h-3.5 text-amber-400" />
                              +15 daqiqa surish
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                postponeTask(task.id, 60);
                                setActiveMenuTaskId(null);
                              }}
                              className="w-full text-left px-3 py-2 text-slate-200 hover:bg-slate-700 flex items-center gap-2"
                            >
                              <Clock className="w-3.5 h-3.5 text-amber-400" />
                              +1 soat surish
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                postponeTask(task.id, addDaysToYMD(todayStr, 1));
                                setActiveMenuTaskId(null);
                              }}
                              className="w-full text-left px-3 py-2 text-slate-200 hover:bg-slate-700 flex items-center gap-2"
                            >
                              <Calendar className="w-3.5 h-3.5 text-sky-400" />
                              Ertaga o'tkazish
                            </button>
                            <div className="border-t border-slate-700 my-1" />
                            <button
                              type="button"
                              onClick={() => {
                                deleteTask(task.id);
                                setActiveMenuTaskId(null);
                              }}
                              className="w-full text-left px-3 py-2 text-rose-400 hover:bg-rose-500/10 flex items-center gap-2"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              O'chirish
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Add Task Modal */}
      <ModalSheet
        isOpen={isAddModalOpen}
        onClose={() => {
          setCreateError('');
          setIsAddModalOpen(false);
        }}
        title="Yangi Vazifa Qo'shish"
        subtitle="Kunlik rejangizga topshiriq yoki uchrashuv kiriting"
        isDirty={!!title.trim()}
      >
        {({ requestClose }) => (
          <div className="space-y-4 py-1">
            {createError && (
              <div
                role="alert"
                className="p-3 bg-rose-500/20 border border-rose-500/40 rounded-xl text-xs text-rose-300 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{createError}</span>
              </div>
            )}

            <form onSubmit={handleCreateTask} className="space-y-3.5">
              {/* Title */}
              <div>
                <label htmlFor="task-create-title" className="block text-xs font-semibold text-slate-300 mb-1">
                  Vazifa nomi *
                </label>
                <input
                  id="task-create-title"
                  type="text"
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  placeholder="Vazifa nomini kiriting..."
                  required
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-base sm:text-sm text-slate-100 placeholder-slate-500 focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                />
              </div>

              {/* Quick Date Buttons */}
              <div>
                <label htmlFor="task-create-date" className="block text-xs font-semibold text-slate-300 mb-1.5">Sana</label>
                <div className="flex items-center gap-2 mb-2">
                  <button
                    type="button"
                    onClick={() => setDateOffset(0)}
                    className={`flex-1 py-2 min-h-[36px] rounded-xl text-xs font-semibold border transition-colors focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none ${
                      date === todayStr
                        ? 'bg-sky-600 text-white border-transparent'
                        : 'bg-slate-800 text-slate-300 border-slate-700'
                    }`}
                  >
                    Bugun
                  </button>
                  <button
                    type="button"
                    onClick={() => setDateOffset(1)}
                    className="flex-1 py-2 min-h-[36px] rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                  >
                    Ertaga
                  </button>
                  <button
                    type="button"
                    onClick={() => setDateOffset(2)}
                    className="flex-1 py-2 min-h-[36px] rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                  >
                    Indin
                  </button>
                </div>
                <input
                  id="task-create-date"
                  type="date"
                  value={date}
                  onChange={e => setDate(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-base sm:text-sm text-slate-100 focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                />
              </div>

              {/* Time */}
              <div>
                <label htmlFor="task-create-time" className="block text-xs font-semibold text-slate-300 mb-1">
                  Vaqt (Eslatma uchun)
                </label>
                <input
                  id="task-create-time"
                  type="time"
                  value={time}
                  onChange={e => setTime(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-base sm:text-sm text-slate-100 focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                />
              </div>

              {/* Category & Priority */}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="task-create-category" className="block text-xs font-semibold text-slate-300 mb-1">Toifa</label>
                  <select
                    id="task-create-category"
                    value={category}
                    onChange={e => setCategory(e.target.value as any)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-base sm:text-sm text-slate-100 focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                  >
                    <option value="vazifa">Vazifa (Topshiriq)</option>
                    <option value="uchrashuv">Uchrashuv</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="task-create-priority" className="block text-xs font-semibold text-slate-300 mb-1">Muhimlik</label>
                  <select
                    id="task-create-priority"
                    value={priority}
                    onChange={e => setPriority(e.target.value as any)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-base sm:text-sm text-slate-100 focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                  >
                    <option value="low">Past</option>
                    <option value="medium">O'rtacha</option>
                    <option value="high">Yuqori</option>
                  </select>
                </div>
              </div>

              {/* Notes */}
              <div>
                <label htmlFor="task-create-notes" className="block text-xs font-semibold text-slate-300 mb-1">
                  Izoh (Ixtiyoriy)
                </label>
                <input
                  id="task-create-notes"
                  type="text"
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  placeholder="Qo'shimcha ma'lumotlar..."
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-base sm:text-sm text-slate-100 placeholder-slate-500 focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                />
              </div>

              <div className="pt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={requestClose}
                  className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold py-2.5 min-h-[44px] rounded-xl border border-slate-700 transition-colors focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                >
                  Bekor qilish
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingCreate}
                  className="flex-1 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold py-2.5 min-h-[44px] rounded-xl shadow-md transition-colors focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                >
                  {isSubmittingCreate ? "Saqlanmoqda..." : "Saqlash"}
                </button>
              </div>
            </form>
          </div>
        )}
      </ModalSheet>

      {/* Edit Task Modal */}
      <ModalSheet
        isOpen={!!editingTask}
        onClose={() => {
          setEditError('');
          setEditingTask(null);
        }}
        title="Vazifani Tahrirlash"
        subtitle="Nomini yoki vaqtini to'g'irlash"
        isDirty={!!(editingTask && editTitle.trim() && editTitle !== editingTask.title)}
      >
        {({ requestClose }) => (
          <div className="space-y-4 py-1">
            {editError && (
              <div
                role="alert"
                className="p-3 bg-rose-500/20 border border-rose-500/40 rounded-xl text-xs text-rose-300 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{editError}</span>
              </div>
            )}

            <form onSubmit={handleUpdateTask} className="space-y-3.5">
              {/* Title */}
              <div>
                <label htmlFor="task-edit-title" className="block text-xs font-semibold text-slate-300 mb-1">
                  Vazifa nomi *
                </label>
                <input
                  id="task-edit-title"
                  type="text"
                  value={editTitle}
                  onChange={e => setEditTitle(e.target.value)}
                  placeholder="Vazifa nomini kiriting..."
                  required
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-base sm:text-sm text-slate-100 placeholder-slate-500 focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                />
              </div>

              {/* Date */}
              <div>
                <label htmlFor="task-edit-date" className="block text-xs font-semibold text-slate-300 mb-1">Sana</label>
                <input
                  id="task-edit-date"
                  type="date"
                  value={editDate}
                  onChange={e => setEditDate(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-base sm:text-sm text-slate-100 focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                />
              </div>

              {/* Time */}
              <div>
                <label htmlFor="task-edit-time" className="block text-xs font-semibold text-slate-300 mb-1">
                  Vaqt (Eslatma uchun)
                </label>
                <input
                  id="task-edit-time"
                  type="time"
                  value={editTime}
                  onChange={e => setEditTime(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-base sm:text-sm text-slate-100 focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                />
              </div>

              {/* Category & Priority */}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="task-edit-category" className="block text-xs font-semibold text-slate-300 mb-1">Toifa</label>
                  <select
                    id="task-edit-category"
                    value={editCategory}
                    onChange={e => setEditCategory(e.target.value as any)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-base sm:text-sm text-slate-100 focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                  >
                    <option value="vazifa">Vazifa (Topshiriq)</option>
                    <option value="uchrashuv">Uchrashuv</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="task-edit-priority" className="block text-xs font-semibold text-slate-300 mb-1">Muhimlik</label>
                  <select
                    id="task-edit-priority"
                    value={editPriority}
                    onChange={e => setEditPriority(e.target.value as any)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-base sm:text-sm text-slate-100 focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                  >
                    <option value="low">Past</option>
                    <option value="medium">O'rtacha</option>
                    <option value="high">Yuqori</option>
                  </select>
                </div>
              </div>

              {/* Notes */}
              <div>
                <label htmlFor="task-edit-notes" className="block text-xs font-semibold text-slate-300 mb-1">
                  Izoh (Ixtiyoriy)
                </label>
                <input
                  id="task-edit-notes"
                  type="text"
                  value={editNotes}
                  onChange={e => setEditNotes(e.target.value)}
                  placeholder="Qo'shimcha ma'lumotlar..."
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-base sm:text-sm text-slate-100 placeholder-slate-500 focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                />
              </div>

              <div className="pt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={requestClose}
                  className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold py-2.5 min-h-[44px] rounded-xl border border-slate-700 transition-colors focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                >
                  Bekor qilish
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingEdit}
                  className="flex-1 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold py-2.5 min-h-[44px] rounded-xl shadow-md transition-colors focus-visible:ring-2 focus-visible:ring-sky-500 focus:outline-none"
                >
                  {isSubmittingEdit ? "Saqlanmoqda..." : "O'zgarishlarni Saqlash"}
                </button>
              </div>
            </form>
          </div>
        )}
      </ModalSheet>

      {/* Safe bottom spacer */}
      <div className="h-6 shrink-0" aria-hidden="true" />
    </div>
  );
};
