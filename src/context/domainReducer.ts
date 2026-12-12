import { Habit, Goal, GoalInternalHabit, GoalProgressLog, Activity, Task } from '../types';
import {
  applyHabitQuantityChange,
  applyHabitToggle,
  applyHabitCompletionStatus,
  applyActivityContributionToHabit,
  removeActivityContributionFromHabit,
  calculateHabitStreakAndStats,
  calculateInternalHabitStats,
  validateActivity,
  areUnitsCompatible,
  migrateLegacyHabitHistory,
} from '../utils/domainCalculations';

export interface DomainState {
  activities: Activity[];
  habits: Habit[];
  goals: Goal[];
}

export type DomainAction =
  | {
      type: 'ADD_ACTIVITY';
      activity: Activity;
      dateStr: string;
      tasks?: Task[];
    }
  | {
      type: 'UPDATE_ACTIVITY';
      id: string;
      updates: Partial<Activity>;
      dateStr: string;
      tasks?: Task[];
    }
  | {
      type: 'DELETE_ACTIVITY';
      id: string;
      dateStr: string;
    }
  | {
      type: 'SET_ACTIVITIES';
      activities: Activity[] | ((prev: Activity[]) => Activity[]);
    }
  | {
      type: 'LOG_HABIT_QUANTITY';
      habitId: string;
      amount: number;
      dateStr: string;
      timestamp: string;
    }
  | {
      type: 'TOGGLE_HABIT_TODAY';
      habitId: string;
      dateStr: string;
      timestamp: string;
    }
  | {
      type: 'SET_HABIT_COMPLETION_TODAY';
      habitId: string;
      completed: boolean;
      dateStr: string;
      timestamp: string;
    }
  | {
      type: 'SET_HABITS';
      habits: Habit[] | ((prev: Habit[]) => Habit[]);
    }
  | {
      type: 'ADD_HABIT';
      habit: Habit;
    }
  | {
      type: 'UPDATE_HABIT';
      id: string;
      updates: Partial<Habit>;
      dateStr: string;
    }
  | {
      type: 'DELETE_HABIT';
      id: string;
      permanent: boolean;
    }
  | {
      type: 'RESTORE_HABIT';
      id: string;
    }
  | {
      type: 'SET_GOALS';
      goals: Goal[] | ((prev: Goal[]) => Goal[]);
    }
  | {
      type: 'ADD_GOAL';
      goal: Goal;
    }
  | {
      type: 'UPDATE_GOAL';
      id: string;
      updates: Partial<Goal>;
    }
  | {
      type: 'UPDATE_GOAL_PROGRESS';
      id: string;
      deltaAmount: number;
    }
  | {
      type: 'LOG_GOAL_PROGRESS';
      goalId: string;
      amount: number;
      date: string;
      time: string;
      logId: string;
      note?: string;
    }
  | {
      type: 'DELETE_GOAL_PROGRESS_LOG';
      goalId: string;
      logId: string;
    }
  | {
      type: 'ADD_GOAL_INTERNAL_HABIT';
      goalId: string;
      internalHabit: GoalInternalHabit;
    }
  | {
      type: 'TOGGLE_GOAL_INTERNAL_HABIT';
      goalId: string;
      habitId: string;
      dateStr: string;
      timestamp: string;
    }
  | {
      type: 'DELETE_GOAL_INTERNAL_HABIT';
      goalId: string;
      habitId: string;
    }
  | {
      type: 'DELETE_GOAL';
      id: string;
      permanent: boolean;
    }
  | {
      type: 'RESTORE_GOAL';
      id: string;
    }
  | {
      type: 'REFRESH_HABITS_DAILY_STATUS';
      dateStr: string;
    }
  | {
      type: 'RESET_DOMAIN';
      activities?: Activity[];
      habits: Habit[];
      goals: Goal[];
    };

/**
 * Normalizes a habit's daily status and streak for a given reference date
 */
export function normalizeHabitForDate(rawHabit: Habit, dateStr: string): Habit {
  const habit = migrateLegacyHabitHistory(rawHabit);
  const history = habit.history || {};
  const stats = calculateHabitStreakAndStats(
    history,
    habit.frequency,
    habit.daysOfWeek,
    habit.targetDaysPerWeek,
    dateStr,
    habit.bestStreak || 0
  );
  return {
    ...habit,
    currentQuantityToday: history[dateStr]?.quantity ?? 0,
    streak: stats.streak,
    bestStreak: stats.bestStreak,
    weeklyCompletions: stats.weeklyCompletions,
  };
}

/**
 * Normalizes internal habits within a goal for a given reference date
 */
export function normalizeGoalInternalHabitsForDate(goal: Goal, dateStr: string): Goal {
  if (!goal.internalHabits || goal.internalHabits.length === 0) {
    return goal;
  }
  return {
    ...goal,
    internalHabits: goal.internalHabits.map(ih => {
      const history = ih.history || {};
      const completedToday = !!history[dateStr]?.completed;
      const stats = calculateInternalHabitStats(
        history,
        dateStr,
        ih.streak ?? 0,
        ih.bestStreak ?? 0
      );
      return {
        ...ih,
        completedToday,
        history,
        streak: ih.streak ?? 0,
        bestStreak: ih.bestStreak ?? 0,
        totalCompletions: stats.totalCompletions,
      };
    }),
  };
}

/**
 * Pure domain reducer for habits and goals
 */
export function domainReducer(state: DomainState, action: DomainAction): DomainState {
  switch (action.type) {
    case 'ADD_ACTIVITY': {
      // 1. OperationId deduplication: prevent duplicate record on double-submit
      if (action.activity.operationId) {
        const existing = state.activities.find(a => a.operationId === action.activity.operationId);
        if (existing) {
          return state;
        }
      }

      // 2. Validate activity against domain rules
      const val = validateActivity(action.activity, action.dateStr, {
        habits: state.habits,
        tasks: action.tasks || [],
      });
      if (!val.isValid) {
        return state;
      }

      const nextActivities = [action.activity, ...state.activities];

      // 3. Atomically update habit and linked goal if linked
      if (action.activity.linkedHabitId) {
        const targetHabit = state.habits.find(h => h.id === action.activity.linkedHabitId);
        if (targetHabit) {
          const linkedGoal = targetHabit.linkedGoalId
            ? state.goals.find(g => g.id === targetHabit.linkedGoalId)
            : undefined;

          const res = applyActivityContributionToHabit(
            targetHabit,
            linkedGoal,
            action.activity,
            action.dateStr
          );

          return {
            ...state,
            activities: nextActivities,
            habits: state.habits.map(h => (h.id === res.updatedHabit.id ? res.updatedHabit : h)),
            goals: res.updatedGoal
              ? state.goals.map(g => (g.id === res.updatedGoal!.id ? res.updatedGoal! : g))
              : state.goals,
          };
        }
      }

      return {
        ...state,
        activities: nextActivities,
      };
    }

    case 'UPDATE_ACTIVITY': {
      const existing = state.activities.find(a => a.id === action.id);
      if (!existing) return state;

      // Clean unlinking support: if null is passed, clear linkage
      const linkedHabitId =
        action.updates.linkedHabitId === null
          ? undefined
          : action.updates.linkedHabitId !== undefined
          ? action.updates.linkedHabitId || undefined
          : existing.linkedHabitId;

      const linkedTaskId =
        action.updates.linkedTaskId === null
          ? undefined
          : action.updates.linkedTaskId !== undefined
          ? action.updates.linkedTaskId || undefined
          : existing.linkedTaskId;

      const candidate: Activity = {
        ...existing,
        ...action.updates,
        id: existing.id, // Cannot change ID
        createdAt: existing.createdAt, // Cannot change createdAt
        linkedHabitId,
        linkedTaskId,
      };

      const val = validateActivity(candidate, action.dateStr, {
        habits: state.habits,
        tasks: action.tasks || [],
      });
      if (!val.isValid) {
        return state; // Noto'g'ri amalda state'ning hech bir qismi o'zgarmasin
      }

      // Contribution-relevant o'zgarishlar mavjudligini aniqlaymiz:
      const oldHabitId = existing.linkedHabitId;
      const newHabitId = candidate.linkedHabitId;
      const oldDate = existing.localDate;
      const newDate = candidate.localDate;
      const oldQty = existing.quantity;
      const newQty = candidate.quantity;
      const oldUnit = existing.unit;
      const newUnit = candidate.unit;

      const contributionChanged =
        oldHabitId !== newHabitId ||
        oldDate !== newDate ||
        oldQty !== newQty ||
        oldUnit !== newUnit;

      if (!contributionChanged) {
        // Faqat title, notes, category, time, duration yoki linkedTaskId tahrirlanganda
        // odat tarixi, streak va maqsad progressi umuman o'zgarmaydi.
        return {
          ...state,
          activities: state.activities.map(a => (a.id === action.id ? candidate : a)),
        };
      }

      let currentHabits = state.habits;
      const goalNetDeltas = new Map<string, number>();

      // 1. Agar avvalgi faoliyat odatga bog'langan bo'lsa, avval uning hissasini odat tarixidan olib tashlaymiz
      if (oldHabitId) {
        const oldHabit = currentHabits.find(h => h.id === oldHabitId);
        if (oldHabit) {
          const res = removeActivityContributionFromHabit(
            oldHabit,
            undefined, // Maqsad bu yerda o'zgartirilmaydi; umumiy net delta bilan bir marta yangilanadi
            existing.id,
            oldDate,
            action.dateStr
          );

          currentHabits = currentHabits.map(h => (h.id === res.updatedHabit.id ? res.updatedHabit : h));

          if (oldHabit.linkedGoalId && res.actualDelta !== 0) {
            const oldGoal = state.goals.find(g => g.id === oldHabit.linkedGoalId);
            if (oldGoal && areUnitsCompatible(oldHabit.unit, oldGoal.unit)) {
              goalNetDeltas.set(
                oldGoal.id,
                (goalNetDeltas.get(oldGoal.id) || 0) + res.actualDelta
              );
            }
          }
        }
      }

      // 2. Agar yangilangan faoliyat odatga bog'langan bo'lsa, yangi hissani qo'shamiz
      // (Eslatma: agar oldHabitId === newHabitId bo'lsa, currentHabits ichida eski hissa allaqachon tozalangan)
      if (newHabitId) {
        const newHabit = currentHabits.find(h => h.id === newHabitId);
        if (newHabit) {
          const res = applyActivityContributionToHabit(
            newHabit,
            undefined, // Maqsad bu yerda o'zgartirilmaydi
            candidate,
            action.dateStr
          );

          currentHabits = currentHabits.map(h => (h.id === res.updatedHabit.id ? res.updatedHabit : h));

          if (newHabit.linkedGoalId && res.actualDelta !== 0) {
            const newGoal = state.goals.find(g => g.id === newHabit.linkedGoalId);
            if (newGoal && areUnitsCompatible(newHabit.unit, newGoal.unit)) {
              goalNetDeltas.set(
                newGoal.id,
                (goalNetDeltas.get(newGoal.id) || 0) + res.actualDelta
              );
            }
          }
        }
      }

      // 3. Yakuniy net delta har bir ta'sirlangan maqsadga aynan bir marta qo'llanadi
      let currentGoals = state.goals;
      if (goalNetDeltas.size > 0) {
        currentGoals = currentGoals.map(goal => {
          const netDelta = goalNetDeltas.get(goal.id);
          if (netDelta === undefined || netDelta === 0) {
            // Net delta 0 bo'lsa (masalan, ayni maqsadga bog'langan ikki odat orasida teng relink):
            // goal qiymati aynan o'zgarishsiz saqlanadi (0 chegarasidagi buzilishlar to'liq bartaraf etiladi)
            return goal;
          }

          const isDecrease = goal.goalType === 'decrease';
          const nextVal = isDecrease
            ? Math.max(0, goal.currentValue - netDelta)
            : Math.max(0, goal.currentValue + netDelta);

          const isAchieved = isDecrease
            ? nextVal <= goal.targetValue
            : nextVal >= goal.targetValue;

          return {
            ...goal,
            currentValue: nextVal,
            status: isAchieved ? 'achieved' : 'active',
          };
        });
      }

      return {
        ...state,
        activities: state.activities.map(a => (a.id === action.id ? candidate : a)),
        habits: currentHabits,
        goals: currentGoals,
      };
    }

    case 'DELETE_ACTIVITY': {
      const existing = state.activities.find(a => a.id === action.id);
      if (!existing) return state;

      let currentHabits = state.habits;
      let currentGoals = state.goals;

      if (existing.linkedHabitId) {
        const targetHabit = currentHabits.find(h => h.id === existing.linkedHabitId);
        if (targetHabit) {
          const linkedGoal = targetHabit.linkedGoalId
            ? currentGoals.find(g => g.id === targetHabit.linkedGoalId)
            : undefined;

          const res = removeActivityContributionFromHabit(
            targetHabit,
            linkedGoal,
            existing.id,
            existing.localDate,
            action.dateStr
          );

          currentHabits = currentHabits.map(h => (h.id === res.updatedHabit.id ? res.updatedHabit : h));
          if (res.updatedGoal) {
            currentGoals = currentGoals.map(g => (g.id === res.updatedGoal!.id ? res.updatedGoal! : g));
          }
        }
      }

      return {
        ...state,
        activities: state.activities.filter(a => a.id !== action.id),
        habits: currentHabits,
        goals: currentGoals,
      };
    }

    case 'SET_ACTIVITIES': {
      const nextActivities =
        typeof action.activities === 'function' ? action.activities(state.activities) : action.activities;
      return { ...state, activities: nextActivities };
    }

    case 'LOG_HABIT_QUANTITY': {
      const targetHabit = state.habits.find(h => h.id === action.habitId);
      if (!targetHabit) return state;

      const linkedGoal = targetHabit.linkedGoalId
        ? state.goals.find(g => g.id === targetHabit.linkedGoalId)
        : undefined;

      const { updatedHabit, updatedGoal } = applyHabitQuantityChange(
        targetHabit,
        linkedGoal,
        action.amount,
        action.dateStr,
        action.timestamp
      );

      return {
        ...state,
        habits: state.habits.map(h => (h.id === action.habitId ? updatedHabit : h)),
        goals: updatedGoal
          ? state.goals.map(g => (g.id === updatedGoal.id ? updatedGoal : g))
          : state.goals,
      };
    }

    case 'TOGGLE_HABIT_TODAY': {
      const targetHabit = state.habits.find(h => h.id === action.habitId);
      if (!targetHabit) return state;

      const linkedGoal = targetHabit.linkedGoalId
        ? state.goals.find(g => g.id === targetHabit.linkedGoalId)
        : undefined;

      const { updatedHabit, updatedGoal } = applyHabitToggle(
        targetHabit,
        linkedGoal,
        action.dateStr,
        action.timestamp
      );

      return {
        ...state,
        habits: state.habits.map(h => (h.id === action.habitId ? updatedHabit : h)),
        goals: updatedGoal
          ? state.goals.map(g => (g.id === updatedGoal.id ? updatedGoal : g))
          : state.goals,
      };
    }

    case 'SET_HABIT_COMPLETION_TODAY': {
      const targetHabit = state.habits.find(h => h.id === action.habitId);
      if (!targetHabit) return state;

      const linkedGoal = targetHabit.linkedGoalId
        ? state.goals.find(g => g.id === targetHabit.linkedGoalId)
        : undefined;

      const { updatedHabit, updatedGoal } = applyHabitCompletionStatus(
        targetHabit,
        linkedGoal,
        action.dateStr,
        action.timestamp,
        action.completed
      );

      return {
        ...state,
        habits: state.habits.map(h => (h.id === action.habitId ? updatedHabit : h)),
        goals: updatedGoal
          ? state.goals.map(g => (g.id === updatedGoal.id ? updatedGoal : g))
          : state.goals,
      };
    }

    case 'SET_HABITS': {
      const nextHabits = typeof action.habits === 'function' ? action.habits(state.habits) : action.habits;
      return { ...state, habits: nextHabits };
    }

    case 'ADD_HABIT': {
      return {
        ...state,
        habits: [action.habit, ...state.habits],
      };
    }

    case 'UPDATE_HABIT': {
      return {
        ...state,
        habits: state.habits.map(h => {
          if (h.id === action.id) {
            const merged = { ...h, ...action.updates };
            return normalizeHabitForDate(merged, action.dateStr);
          }
          return h;
        }),
      };
    }

    case 'DELETE_HABIT': {
      if (!action.permanent) {
        return {
          ...state,
          habits: state.habits.map(h => (h.id === action.id ? { ...h, isArchived: true } : h)),
        };
      }
      // Permanent delete: never leave dangling references (server validation rejects them)
      return {
        ...state,
        habits: state.habits.filter(h => h.id !== action.id),
        goals: state.goals.map(g =>
          Array.isArray(g.linkedHabitIds) && g.linkedHabitIds.includes(action.id)
            ? { ...g, linkedHabitIds: g.linkedHabitIds.filter(hid => hid !== action.id) }
            : g
        ),
        activities: state.activities.map(a =>
          a.linkedHabitId === action.id ? { ...a, linkedHabitId: null } : a
        ),
      };
    }

    case 'RESTORE_HABIT': {
      return {
        ...state,
        habits: state.habits.map(h => (h.id === action.id ? { ...h, isArchived: false } : h)),
      };
    }

    case 'SET_GOALS': {
      const nextGoals = typeof action.goals === 'function' ? action.goals(state.goals) : action.goals;
      return { ...state, goals: nextGoals };
    }

    case 'ADD_GOAL': {
      return {
        ...state,
        goals: [action.goal, ...state.goals],
      };
    }

    case 'UPDATE_GOAL': {
      return {
        ...state,
        goals: state.goals.map(g => (g.id === action.id ? { ...g, ...action.updates } : g)),
      };
    }

    case 'UPDATE_GOAL_PROGRESS': {
      return {
        ...state,
        goals: state.goals.map(g => {
          if (g.id === action.id) {
            const isDecrease = g.goalType === 'decrease';
            const newVal = isDecrease
              ? Math.max(0, g.currentValue - action.deltaAmount)
              : Math.max(0, g.currentValue + action.deltaAmount);
            const achieved = isDecrease ? newVal <= g.targetValue : newVal >= g.targetValue;
            return {
              ...g,
              currentValue: newVal,
              status: achieved ? 'achieved' : 'active',
            };
          }
          return g;
        }),
      };
    }

    case 'LOG_GOAL_PROGRESS': {
      return {
        ...state,
        goals: state.goals.map(g => {
          if (g.id === action.goalId) {
            const isDecrease = g.goalType === 'decrease';
            const newVal = isDecrease
              ? Math.max(0, g.currentValue - action.amount)
              : Math.max(0, g.currentValue + action.amount);

            const achieved = isDecrease ? newVal <= g.targetValue : newVal >= g.targetValue;
            const remaining = isDecrease
              ? Math.max(0, newVal - g.targetValue)
              : Math.max(0, g.targetValue - newVal);

            const newLog: GoalProgressLog = {
              id: action.logId,
              date: action.date,
              time: action.time,
              amount: action.amount,
              note: action.note || undefined,
              resultingCurrent: newVal,
              resultingRemaining: remaining,
            };

            return {
              ...g,
              currentValue: newVal,
              status: achieved ? 'achieved' : 'active',
              progressLogs: [newLog, ...(g.progressLogs || [])],
            };
          }
          return g;
        }),
      };
    }

    case 'DELETE_GOAL_PROGRESS_LOG': {
      return {
        ...state,
        goals: state.goals.map(g => {
          if (g.id === action.goalId && g.progressLogs) {
            const targetLog = g.progressLogs.find(l => l.id === action.logId);
            if (!targetLog) return g;

            const isDecrease = g.goalType === 'decrease';
            const revertedVal = isDecrease
              ? g.currentValue + targetLog.amount
              : Math.max(0, g.currentValue - targetLog.amount);

            const achieved = isDecrease ? revertedVal <= g.targetValue : revertedVal >= g.targetValue;

            return {
              ...g,
              currentValue: revertedVal,
              status: achieved ? 'achieved' : 'active',
              progressLogs: g.progressLogs.filter(l => l.id !== action.logId),
            };
          }
          return g;
        }),
      };
    }

    case 'ADD_GOAL_INTERNAL_HABIT': {
      return {
        ...state,
        goals: state.goals.map(g => {
          if (g.id === action.goalId) {
            return {
              ...g,
              internalHabits: [...(g.internalHabits || []), action.internalHabit],
            };
          }
          return g;
        }),
      };
    }

    case 'TOGGLE_GOAL_INTERNAL_HABIT': {
      return {
        ...state,
        goals: state.goals.map(g => {
          if (g.id === action.goalId && g.internalHabits) {
            return {
              ...g,
              internalHabits: g.internalHabits.map(h => {
                if (h.id === action.habitId) {
                  const history = h.history || {};
                  const wasDone = !!history[action.dateStr]?.completed;
                  const willBeDone = !wasDone;
                  const updatedHistory = {
                    ...history,
                    [action.dateStr]: {
                      completed: willBeDone,
                      timestamp: action.timestamp,
                    },
                  };
                  const stats = calculateInternalHabitStats(
                    updatedHistory,
                    action.dateStr,
                    h.streak ?? 0,
                    h.bestStreak ?? 0
                  );
                  return {
                    ...h,
                    completedToday: willBeDone,
                    history: updatedHistory,
                    streak: h.streak ?? 0,
                    bestStreak: h.bestStreak ?? 0,
                    totalCompletions: stats.totalCompletions,
                  };
                }
                return h;
              }),
            };
          }
          return g;
        }),
      };
    }

    case 'DELETE_GOAL_INTERNAL_HABIT': {
      return {
        ...state,
        goals: state.goals.map(g => {
          if (g.id === action.goalId && g.internalHabits) {
            return {
              ...g,
              internalHabits: g.internalHabits.filter(h => h.id !== action.habitId),
            };
          }
          return g;
        }),
      };
    }

    case 'DELETE_GOAL': {
      if (!action.permanent) {
        return {
          ...state,
          goals: state.goals.map(g => (g.id === action.id ? { ...g, isArchived: true } : g)),
        };
      }
      // Permanent delete: unlink habits so no habit points to a missing goal
      return {
        ...state,
        goals: state.goals.filter(g => g.id !== action.id),
        habits: state.habits.map(h =>
          h.linkedGoalId === action.id ? { ...h, linkedGoalId: undefined } : h
        ),
      };
    }

    case 'RESTORE_GOAL': {
      return {
        ...state,
        goals: state.goals.map(g => (g.id === action.id ? { ...g, isArchived: false } : g)),
      };
    }

    case 'REFRESH_HABITS_DAILY_STATUS': {
      return {
        ...state,
        habits: state.habits.map(h => normalizeHabitForDate(h, action.dateStr)),
        goals: state.goals.map(g => normalizeGoalInternalHabitsForDate(g, action.dateStr)),
      };
    }

    case 'RESET_DOMAIN': {
      return {
        activities: action.activities !== undefined ? action.activities : state.activities,
        habits: action.habits,
        goals: action.goals,
      };
    }

    default:
      return state;
  }
}
