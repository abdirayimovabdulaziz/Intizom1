import {
  applyHabitToggle,
  applyHabitCompletionStatus,
  applyHabitQuantityChange,
  getLastDayOfMonthYMD,
  isValidYMD,
  parseAndValidateBackup,
  BackupValidationContext,
  migrateLegacyHabitHistory,
  applyActivityContributionToHabit,
} from '../utils/domainCalculations';
import { domainReducer, DomainState, normalizeHabitForDate } from '../context/domainReducer';
import { parseUzbekTextLocal, resolveAsExpense, processEntityCreationFromParsed } from '../utils/uzbekNlp';
import { Habit, Goal, Activity, UserSettings } from '../types';

let passed = 0;
let failed = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  if (condition) {
    passed++;
    console.log(`✅ PASS: ${testName}`);
  } else {
    failed++;
    console.error(`❌ FAIL: ${testName} ${detail ? `(${detail})` : ''}`);
  }
}

console.log('=== DOMEN TUZATISHLARI TESTLARI ===\n');

const TODAY = '2026-10-30';
const TS = '2026-10-30T09:00:00Z';

const SETTINGS: UserSettings = {
  name: 'Foydalanuvchi',
  username: '',
  timezone: 'Asia/Tashkent',
  morningTime: '08:00',
  eveningTime: '21:00',
  reminderSound: true,
  aiEnabled: true,
};

function makeHabit(overrides: Partial<Habit> = {}): Habit {
  return {
    id: 'h-1',
    title: 'Kreatin',
    category: 'odat',
    frequency: 'daily',
    daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
    hasQuantity: false,
    streak: 0,
    bestStreak: 0,
    history: {},
    ...overrides,
  };
}

function makeGoal(overrides: Partial<Goal> = {}): Goal {
  return {
    id: 'g-1',
    title: '300 bet kitob',
    category: 'maqsad',
    deadline: '2026-12-31',
    targetValue: 300,
    currentValue: 0,
    unit: 'bet',
    linkedHabitIds: [],
    status: 'active',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. Miqdorli odatni qo'lda belgilash / bekor qilish
// ---------------------------------------------------------------------------
{
  const creatine = makeHabit({ hasQuantity: true, targetQuantity: 5, unit: 'gram' });

  // "5g kreatin → ✅ Bugun qabul qilindi" (SET_HABIT_COMPLETION_TODAY)
  const state1 = domainReducer(
    { activities: [], habits: [creatine], goals: [] },
    { type: 'SET_HABIT_COMPLETION_TODAY', habitId: 'h-1', completed: true, dateStr: TODAY, timestamp: TS }
  );
  assert(
    state1.habits[0].history[TODAY]?.completed === true,
    '1a) Miqdorli odat qo\'lda "qabul qilindi" deb belgilanganda bajarilgan bo\'ladi'
  );
  assert(state1.habits[0].streak === 1, '1a) Streak 1 ga oshadi', `streak=${state1.habits[0].streak}`);

  // Checkbox toggle: on -> off -> on
  const on = applyHabitToggle(creatine, undefined, TODAY, TS);
  assert(on.willBeCompleted === true && on.updatedHabit.history[TODAY].completed === true, '1b) Toggle: belgilash ishlaydi');
  assert(on.actualDelta === 0, '1b) Qo\'lda belgilash miqdor o\'ylab topmaydi (delta 0)');

  const off = applyHabitToggle(on.updatedHabit, undefined, TODAY, TS);
  assert(off.willBeCompleted === false && off.updatedHabit.history[TODAY].completed === false, '1c) Toggle: bekor qilish ishlaydi');

  const onAgain = applyHabitToggle(off.updatedHabit, undefined, TODAY, TS);
  assert(onAgain.updatedHabit.history[TODAY].completed === true, '1d) Toggle: qayta belgilash ishlaydi (qotib qolmaydi)');

  // Miqdor orqali bajarilgan kunni checkbox bilan bekor qilish: miqdor va maqsad izchil kamayadi
  const pages = makeHabit({ id: 'h-pages', hasQuantity: true, targetQuantity: 10, unit: 'bet', linkedGoalId: 'g-1' });
  const goal = makeGoal({ linkedHabitIds: ['h-pages'] });
  const logged = applyHabitQuantityChange(pages, goal, 10, TODAY, TS);
  assert(logged.updatedHabit.history[TODAY].completed === true, '1e) 10/10 bet: miqdor orqali bajarildi');
  assert(logged.updatedGoal?.currentValue === 10, '1e) Maqsad 10 ga oshdi');

  const unchecked = applyHabitToggle(logged.updatedHabit, logged.updatedGoal, TODAY, TS);
  assert(unchecked.updatedHabit.history[TODAY].completed === false, '1f) Checkbox bekor qilinganda kun bajarilmagan bo\'ladi');
  assert(unchecked.actualDelta === -10, '1f) Qo\'lda kiritilgan miqdor qaytariladi (delta -10)', `delta=${unchecked.actualDelta}`);
  assert(unchecked.updatedGoal?.currentValue === 0, '1f) Bog\'langan maqsad izchil 0 ga qaytadi', `goal=${unchecked.updatedGoal?.currentValue}`);

  // Legacy yozuv (manualCompleted maydonisiz) miqdor kamayganda bajarilganlikni yo'qotadi
  const legacy = makeHabit({
    hasQuantity: true,
    targetQuantity: 30,
    unit: 'daqiqa',
    history: { [TODAY]: { completed: true, quantity: 30 } },
  });
  const reduced = applyHabitQuantityChange(legacy, undefined, -15, TODAY, TS);
  assert(reduced.updatedHabit.history[TODAY].completed === false, '1g) Legacy miqdorli yozuv: 15/30 bo\'lganda bajarilmagan');
}

// ---------------------------------------------------------------------------
// 2. Butunlay o'chirishda osilib qolgan bog'lanishlar qolmasligi
// ---------------------------------------------------------------------------
{
  const habit = makeHabit({ id: 'h-read', title: 'Kitob', hasQuantity: true, targetQuantity: 10, unit: 'bet', linkedGoalId: 'g-1' });
  const goal = makeGoal({ linkedHabitIds: ['h-read'] });
  const state: DomainState = { activities: [], habits: [habit], goals: [goal] };

  const afterGoalDelete = domainReducer(state, { type: 'DELETE_GOAL', id: 'g-1', permanent: true });
  assert(afterGoalDelete.goals.length === 0, '2a) Maqsad butunlay o\'chirildi');
  assert(afterGoalDelete.habits[0].linkedGoalId === undefined, '2a) Odatdagi linkedGoalId tozalandi');

  const ctx: BackupValidationContext = {
    todayStr: TODAY,
    currentTasks: [],
    currentHabits: [],
    currentGoals: [],
    currentExpenses: [],
    currentActivities: [],
    currentSettings: SETTINGS,
  };
  const snapshotAfterGoal = JSON.stringify({
    tasks: [],
    expenses: [],
    habits: afterGoalDelete.habits,
    goals: afterGoalDelete.goals,
    activities: afterGoalDelete.activities,
    settings: SETTINGS,
  });
  const v1 = parseAndValidateBackup(snapshotAfterGoal, ctx);
  assert(v1.isValid, '2b) Maqsad o\'chirilgandan keyingi holat server validatsiyasidan o\'tadi', v1.isValid ? '' : v1.error);

  // Archive (permanent=false) must keep the link
  const archived = domainReducer(state, { type: 'DELETE_GOAL', id: 'g-1', permanent: false });
  assert(archived.habits[0].linkedGoalId === 'g-1', '2c) Arxivlashda bog\'lanish saqlanadi');

  // Permanent habit delete: goal.linkedHabitIds and activity.linkedHabitId cleaned
  const activity: Activity = {
    id: 'act-1',
    title: 'Kitob o\'qidim',
    localDate: TODAY,
    category: 'talim',
    quantity: 5,
    unit: 'bet',
    linkedHabitId: 'h-read',
    source: 'manual',
    createdAt: TS,
  };
  const stateWithActivity: DomainState = { activities: [activity], habits: [habit], goals: [goal] };
  const afterHabitDelete = domainReducer(stateWithActivity, { type: 'DELETE_HABIT', id: 'h-read', permanent: true });
  assert(afterHabitDelete.habits.length === 0, '2d) Odat butunlay o\'chirildi');
  assert(afterHabitDelete.goals[0].linkedHabitIds.length === 0, '2d) Maqsaddagi linkedHabitIds tozalandi');
  assert(afterHabitDelete.activities[0].linkedHabitId === null, '2d) Faoliyatdagi linkedHabitId tozalandi');

  const v2 = parseAndValidateBackup(
    JSON.stringify({
      tasks: [],
      expenses: [],
      habits: afterHabitDelete.habits,
      goals: afterHabitDelete.goals,
      activities: afterHabitDelete.activities,
      settings: SETTINGS,
    }),
    ctx
  );
  assert(v2.isValid, '2e) Odat o\'chirilgandan keyingi holat server validatsiyasidan o\'tadi', v2.isValid ? '' : v2.error);
}

// ---------------------------------------------------------------------------
// 3. Oy oxiri (bot orqali yaratilgan maqsad muddati)
// ---------------------------------------------------------------------------
{
  const cases: Array<[string, string]> = [
    ['2027-02-10', '2027-02-28'],
    ['2028-02-01', '2028-02-29'],
    ['2026-04-03', '2026-04-30'],
    ['2026-12-11', '2026-12-31'],
    ['2026-01-31', '2026-01-31'],
  ];
  for (const [input, expected] of cases) {
    const got = getLastDayOfMonthYMD(input);
    assert(got === expected && isValidYMD(got), `3) ${input} -> oy oxiri ${expected}`, `got=${got}`);
  }
}

// ---------------------------------------------------------------------------
// 8. bestStreak belgilash + bekor qilishdan keyin sun'iy oshib qolmasligi
// ---------------------------------------------------------------------------
{
  const habit = makeHabit({
    streak: 2,
    bestStreak: 2,
    history: {
      '2026-10-28': { completed: true },
      '2026-10-29': { completed: true },
    },
  });

  const checked = applyHabitToggle(habit, undefined, TODAY, TS);
  assert(checked.updatedHabit.bestStreak === 3, '8a) Belgilanganda bestStreak 3', `best=${checked.updatedHabit.bestStreak}`);

  const unchecked = applyHabitToggle(checked.updatedHabit, undefined, TODAY, TS);
  assert(
    unchecked.updatedHabit.bestStreak === 2,
    '8b) Bekor qilinganda bestStreak 2 ga qaytadi (sun\'iy 3 qolmaydi)',
    `best=${unchecked.updatedHabit.bestStreak}`
  );

  // Tarixda ko'rinmaydigan (import/legacy) rekord saqlanadi
  const legacyBest = makeHabit({ ...habit, bestStreak: 10 });
  const c2 = applyHabitCompletionStatus(legacyBest, undefined, TODAY, TS, true);
  const u2 = applyHabitCompletionStatus(c2.updatedHabit, undefined, TODAY, TS, false);
  assert(u2.updatedHabit.bestStreak === 10, '8c) Tarixdan katta legacy rekord (10) yo\'qolmaydi', `best=${u2.updatedHabit.bestStreak}`);
}

// ---------------------------------------------------------------------------
// 9. Eski versiyada yozilgan miqdorli odat yozuvlari (manualCompleted=true, completed=false)
// ---------------------------------------------------------------------------
{
  const legacy = makeHabit({
    hasQuantity: true,
    targetQuantity: 5,
    unit: 'gram',
    history: {
      [TODAY]: { completed: false, manualCompleted: true, quantity: 2, manualQuantity: 2, timestamp: TS },
    },
  });
  const migrated = migrateLegacyHabitHistory(legacy);
  assert(migrated.history[TODAY].manualCompleted === false, '9a) Eski yozuvdagi manualCompleted bayrog\'i olib tashlandi');
  assert(migrated.history[TODAY].completed === false && migrated.history[TODAY].quantity === 2, '9a) Kun holati va miqdor o\'zgarmadi');
  assert(normalizeHabitForDate(legacy, TODAY).history[TODAY].manualCompleted === false, '9b) Lokal yuklashda ham migratsiya qilinadi');

  const ctx: BackupValidationContext = {
    todayStr: TODAY,
    currentTasks: [],
    currentHabits: [],
    currentGoals: [],
    currentExpenses: [],
    currentActivities: [],
    currentSettings: SETTINGS,
  };
  const v = parseAndValidateBackup(
    JSON.stringify({ tasks: [], expenses: [], goals: [], activities: [], habits: [legacy], settings: SETTINGS }),
    ctx
  );
  assert(v.isValid, '9c) Eski formatdagi snapshot validatsiyadan o\'tadi (sinxronlash bloklanmaydi)', v.isValid ? '' : v.error);

  const nonQty = makeHabit({ history: { [TODAY]: { completed: true, manualCompleted: true, timestamp: TS } } });
  assert(migrateLegacyHabitHistory(nonQty) === nonQty, '9d) Miqdorsiz odatlar o\'zgartirilmaydi');
}

// ---------------------------------------------------------------------------
// 10. Faoliyatlar maqsadga yetkazgan kunda belgini olib tashlash qo'lda kiritilgan miqdorni o'chirmaydi
// ---------------------------------------------------------------------------
{
  const base = makeHabit({ id: 'h-q', hasQuantity: true, targetQuantity: 5, unit: 'bet' });
  const act: Activity = {
    id: 'act-q',
    title: 'Kitob',
    localDate: TODAY,
    category: 'talim',
    quantity: 5,
    unit: 'bet',
    linkedHabitId: 'h-q',
    source: 'manual',
    createdAt: TS,
  };
  const withAct = applyActivityContributionToHabit(base, undefined, act, TODAY).updatedHabit;
  const withManual: Habit = {
    ...withAct,
    history: {
      ...withAct.history,
      [TODAY]: { ...withAct.history[TODAY], manualQuantity: 2, quantity: 7, completed: true },
    },
  };
  const res = applyHabitCompletionStatus(withManual, undefined, TODAY, TS, false);
  const rec = res.updatedHabit.history[TODAY];
  assert(rec.completed === true, '10a) Faoliyat maqsadni bajargan kun bajarilgan bo\'lib qoladi');
  assert((rec.manualQuantity || 0) === 2 && res.actualDelta === 0, '10b) Qo\'lda kiritilgan 2 birlik yo\'qolmadi, maqsad kamaymadi', JSON.stringify(rec));
}

// 11. "so'm" yozilmagan summa
{
  const opts = { referenceDate: new Date('2026-10-30T09:00:00Z'), timezone: 'Asia/Tashkent' };
  const parse = (t: string) => parseUzbekTextLocal(t, opts);
  const asExpense = (t: string) => resolveAsExpense(parse(t), t);

  const direct: Array<[string, number, string]> = [
    ['tushlik 45000', 45000, 'Tushlik'],
    ['45000 tushlik', 45000, 'Tushlik'],
    ['taksi 20 ming', 20000, 'Taksi'],
    ['kofe 1,5 ming', 1500, 'Kofe'],
    ['bozor 120 000', 120000, 'Bozor'],
    ['benzin 200.000', 200000, 'Benzin'],
  ];
  for (const [text, amount, title] of direct) {
    const r = parse(text);
    assert(r.category === 'harajat' && r.amount === amount && r.title === title && r.currency === 'UZS', `11a) "${text}" -> ${amount} so'm xarajat`, JSON.stringify(r));
  }

  for (const text of ['5g kreatin', 'telefon 901234567', 'non 901234567', 'choy 3', 'vazifa: bozor 120000', 'tushlik 45000 taksi 20000', 'yugurish 5000', 'ovqat 2000 kkal', 'nonvoy 5000']) {
    assert(parse(text).category !== 'harajat', `11b) "${text}" avtomatik xarajatga aylanmaydi`);
  }

  const chosen = asExpense('Ali 45000');
  const created = processEntityCreationFromParsed(chosen, TODAY, '09:00');
  assert(created.success && created.entityType === 'harajat' && created.payload.amount === 45000 && created.payload.title === 'Ali', '11c) "Xarajat" tanlansa summa matndan olinadi', JSON.stringify(created));
  assert(asExpense('kitob 300').expenseCategory === 'talim', '11d) Tanlangan xarajat toifasi aniqlanadi');
  assert(!processEntityCreationFromParsed(asExpense('sovg\'a'), TODAY, '09:00').success, '11e) Summasiz xarajat saqlanmaydi, summa so\'raladi');
  assert(!asExpense('telefon 901234567').amount, '11f) Telefon raqami summa deb olinmaydi');
}

console.log(`\n========================================`);
console.log(`JAMI NATIJALAR: ${passed} O'TDI, ${failed} XATO`);
console.log(`========================================\n`);

if (failed > 0) {
  process.exit(1);
}
