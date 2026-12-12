export type TaskCategory = 'vazifa' | 'uchrashuv';
export type TaskPriority = 'low' | 'medium' | 'high';
export type TaskStatus = 'pending' | 'completed' | 'postponed' | 'cancelled';

export interface Task {
  id: string;
  title: string;
  category: TaskCategory;
  date: string; // YYYY-MM-DD
  time?: string; // HH:mm
  reminderTime?: string;
  status: TaskStatus;
  completedAt?: string;
  priority: TaskPriority;
  notes?: string;
  source: 'bot' | 'miniapp';
  postponedUntil?: string;
  isArchived?: boolean;
}

export interface TaskUndoState {
  taskId: string;
  taskTitle: string;
  previousStatus: TaskStatus;
  previousCompletedAt?: string;
  actionType: 'completed' | 'uncompleted';
  message: string;
  timestamp: number;
}

export type HabitFrequency = 'daily' | 'weekly_target' | 'specific_days';
export type HabitType = 'general' | 'supplement_health';

export interface HabitActivityContribution {
  quantity?: number;
  timestamp?: string;
}

export interface HabitDayRecord {
  completed: boolean;
  quantity?: number;
  timestamp?: string;
  manualCompleted?: boolean;
  manualQuantity?: number;
  activityContributions?: Record<string, HabitActivityContribution>;
}

export interface Habit {
  id: string;
  title: string;
  category: 'odat';
  habitType?: HabitType;
  dosage?: string; // e.g. "5 gram", "1 stakan", "2 kapsula"
  timeSlot?: string; // e.g. "Ertalab", "Mashg'ulotdan oldin", "Kechqurun"
  frequency: HabitFrequency;
  targetDaysPerWeek?: number; // e.g. 3 for "Haftada 3 marta"
  daysOfWeek: number[]; // 1=Mon (Du), 2=Tue (Se), 3=Wed (Ch), 4=Thu (Pa), 5=Fri (Ju), 6=Sat (Sh), 7=Sun (Ya)
  hasQuantity: boolean;
  targetQuantity?: number;
  unit?: string; // e.g., 'marta', 'sahifa', 'daqiqa', 'litr', 'gram'
  streak: number;
  bestStreak: number;
  currentQuantityToday?: number;
  weeklyCompletions?: number;
  history: Record<string, HabitDayRecord>;
  linkedGoalId?: string;
  notes?: string;
  isArchived?: boolean;
}

export const EXPENSE_CATEGORIES = [
  'oziq_ovqat',
  'transport',
  'salomatlik',
  'sport',
  'talim',
  'shaxsiy',
  'boshqa',
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export type Currency = 'UZS' | 'USD';

export interface Expense {
  id: string;
  title: string;
  amount: number;
  currency?: Currency; // 'UZS' | 'USD', default 'UZS'
  category: ExpenseCategory;
  date: string; // YYYY-MM-DD
  time?: string; // HH:mm
  notes?: string;
  source: 'bot' | 'miniapp';
  isArchived?: boolean;
}

export const ACTIVITY_CATEGORIES = [
  'sport',
  'salomatlik',
  'talim',
  'ish',
  'shaxsiy',
  'boshqa',
] as const;

export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];

export interface Activity {
  id: string;
  title: string;
  localDate: string; // YYYY-MM-DD
  time?: string; // HH:mm
  category: ActivityCategory;
  durationMinutes?: number; // positive finite number
  quantity?: number; // positive finite number
  unit?: string;
  notes?: string;
  linkedHabitId?: string | null;
  linkedTaskId?: string | null;
  operationId?: string;
  source: 'bot' | 'manual';
  createdAt: string; // ISO string
  isArchived?: boolean;
}

export type ActivityCreatePayload = Omit<Activity, 'id' | 'createdAt'>;

export interface GoalInternalHabit {
  id: string;
  title: string;
  targetFrequency: string; // e.g. "Haftada 3 kun", "Har kuni", "Nahorga"
  completedToday?: boolean;
  streak?: number;
  bestStreak?: number;
  totalCompletions?: number;
  history?: Record<string, { completed: boolean; timestamp?: string }>;
}

export interface GoalProgressLog {
  id: string;
  date: string; // YYYY-MM-DD
  time?: string;
  amount: number;
  note?: string; // e.g. "O'tgan kunlar kitobidan 30 bet"
  resultingCurrent: number;
  resultingRemaining: number;
}

export interface Goal {
  id: string;
  title: string;
  category: 'maqsad';
  deadline: string; // YYYY-MM-DD
  targetValue: number;
  currentValue: number;
  startValue?: number; // e.g. 90 kg
  goalType?: 'reach' | 'decrease'; // reach: 0 -> 300 bet, decrease: 90 kg -> 85 kg
  unit: string;
  linkedHabitIds: string[];
  internalHabits?: GoalInternalHabit[];
  progressLogs?: GoalProgressLog[];
  status: 'active' | 'achieved' | 'paused';
  notes?: string;
  isArchived?: boolean;
}

export interface ParsedItem {
  category: 'vazifa' | 'odat' | 'maqsad' | 'uchrashuv' | 'harajat' | 'qabul' | 'faoliyat' | 'noaniq';
  title: string;
  date?: string | null;
  time?: string | null;
  quantity?: number | null;
  unit?: string | null;
  amount?: number | null;
  currency?: Currency | null;
  expenseCategory?: ExpenseCategory | null;
  durationMinutes?: number | null;
  activityCategory?: ActivityCategory | null;
  linkedHabitId?: string | null;
  linkedTaskId?: string | null;
  operationId?: string | null;
  dosage?: string | null;
  timeSlot?: string | null;
  daysOfWeek?: number[] | null;
  frequency?: HabitFrequency | null;
  targetDaysPerWeek?: number | null;
  habitType?: HabitType | null;
  targetHabitId?: string;
  markDoneToday?: boolean;
  isIncomeBlocked?: boolean;
  isIntervalBlocked?: boolean;
  isMultipleActionsBlocked?: boolean;
  clarificationNeeded?: string | null;
  confidence: number;
  explanationUz: string;
  source: 'gemini-ai' | 'local-rules';
}

export interface BotInlineAction {
  id: string;
  label: string;
  action: 'confirm_create' | 'edit_time' | 'cancel_prompt' | 'open_miniapp' | 'mark_done' | 'postpone_15' | 'clarify_type';
  payload?: any;
  variant?: 'primary' | 'secondary' | 'danger';
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'bot';
  text: string;
  timestamp: string;
  parsedItem?: ParsedItem;
  actions?: BotInlineAction[];
  isReminder?: boolean;
}

export interface UserSettings {
  name: string;
  username: string;
  timezone: string;
  morningTime: string;
  eveningTime: string;
  reminderSound: boolean;
  aiEnabled: boolean;
  monthlyExpenseBudget?: number;
  /** Morning / evening messages from the Telegram bot. Missing means switched on. */
  botReminders?: boolean;
}

export type MiniAppTab =
  | 'bosh_sahifa'
  | 'vazifalar'
  | 'odatlar'
  | 'harajatlar'
  | 'maqsadlar'
  | 'kalendar'
  | 'sozlamalar';

export type AppDisplayMode = 'split' | 'miniapp' | 'bot';
