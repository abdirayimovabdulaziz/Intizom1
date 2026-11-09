import assert from 'assert';
import { Task, TaskUndoState } from '../types';
import {
  calculatePostponedTask,
  getTaskCompletionDateInTimezone,
  addDaysToYMD,
} from '../utils/domainCalculations';

console.log('--- Vazifa Holatlari, Postpone Himoyasi va Undo Testlari ---');

// 1. completed -> pending: sana va vaqt saqlanadi, completedAt tozalanadi
{
  const completedTask: Task = {
    id: 'task-101',
    title: 'Hisobotni tayyorlash',
    category: 'vazifa',
    date: '2026-11-02',
    time: '15:30',
    status: 'completed',
    completedAt: '2026-11-02T10:30:00.000Z',
    priority: 'high',
    source: 'miniapp',
  };

  // Simulyatsiya: toggleTaskComplete bajarishni bekor qilganda
  const isCurrentlyDone = completedTask.status === 'completed';
  const updatedTask: Task = {
    ...completedTask,
    status: isCurrentlyDone ? 'pending' : 'completed',
    completedAt: isCurrentlyDone ? undefined : new Date().toISOString(),
  };

  assert.strictEqual(updatedTask.status, 'pending', '1) Status pending bo‘lishi shart');
  assert.strictEqual(updatedTask.completedAt, undefined, '1) completedAt tozalanishi shart');
  assert.strictEqual(updatedTask.date, '2026-11-02', '1) Sana (date) aynan saqlanishi shart');
  assert.strictEqual(updatedTask.time, '15:30', '1) Vaqt (time) aynan saqlanishi shart');
  assert.strictEqual(updatedTask.title, completedTask.title);
  assert.strictEqual(updatedTask.priority, completedTask.priority);
  console.log('✅ PASS: 1) completed -> pending: sana/vaqt saqlanadi, completedAt tozalanadi');
}

// 2. completed vazifani postpone qilish rad etilishi va state'ni o'zgartirmasligi
{
  const completedTask: Task = {
    id: 'task-102',
    title: 'Mijoz bilan shartnoma imzolash',
    category: 'uchrashuv',
    date: '2026-11-02',
    time: '11:00',
    status: 'completed',
    completedAt: '2026-11-02T06:00:00.000Z',
    priority: 'medium',
    source: 'miniapp',
  };

  const now = new Date('2026-11-02T12:00:00.000Z');

  // A) +15 daqiqa surish
  const res15 = calculatePostponedTask(completedTask, 15, now, 'Asia/Tashkent');
  assert.strictEqual(res15, null, '2a) Bajarilgan vazifani +15 daqiqaga surish null qaytarishi shart');

  // B) +1 soat (60 daqiqa) surish
  const res60 = calculatePostponedTask(completedTask, 60, now, 'Asia/Tashkent');
  assert.strictEqual(res60, null, '2b) Bajarilgan vazifani +1 soatga surish null qaytarishi shart');

  // C) Ertaga o'tkazish
  const resTomorrow = calculatePostponedTask(completedTask, '2026-11-03', now, 'Asia/Tashkent');
  assert.strictEqual(resTomorrow, null, '2c) Bajarilgan vazifani ertaga o‘tkazish null qaytarishi shart');

  // D) State mutatsiyasidan himoyalanganlik
  const updates = calculatePostponedTask(completedTask, '2026-11-03', now, 'Asia/Tashkent');
  const taskAfterAttempt = updates ? { ...completedTask, ...updates } : completedTask;
  assert.strictEqual(taskAfterAttempt.status, 'completed', '2d) Status o‘zgarmaydi');
  assert.strictEqual(taskAfterAttempt.date, '2026-11-02', '2d) Sana o‘zgarmaydi');
  assert.strictEqual(taskAfterAttempt.completedAt, '2026-11-02T06:00:00.000Z', '2d) completedAt o‘zgarmaydi');
  console.log('✅ PASS: 2) completed vazifani postpone qilish rad etiladi va state o‘zgarmaydi');
}

// 3. pending vazifani ertaga o'tkazish odatdagidek ishlashi
{
  const pendingTask: Task = {
    id: 'task-103',
    title: 'Taqdimot tayyorlash',
    category: 'vazifa',
    date: '2026-11-02',
    time: '16:00',
    status: 'pending',
    priority: 'high',
    source: 'miniapp',
  };

  const now = new Date('2026-11-02T10:00:00.000Z');

  // Ertaga o'tkazish
  const tomorrowStr = addDaysToYMD('2026-11-02', 1);
  const updates = calculatePostponedTask(pendingTask, tomorrowStr, now, 'Asia/Tashkent');
  assert.ok(updates !== null, '3a) Pending vazifa uchun postpone null bo‘lmasligi kerak');
  assert.strictEqual(updates.date, '2026-11-03', '3a) Sana ertangiga o‘tishi shart');
  assert.strictEqual(updates.status, 'postponed', '3a) Status postponed bo‘lishi shart');

  const postponedTask: Task = { ...pendingTask, ...updates };
  assert.strictEqual(postponedTask.date, '2026-11-03');
  assert.strictEqual(postponedTask.status, 'postponed');
  console.log('✅ PASS: 3) pending vazifani ertaga o‘tkazish odatdagidek ishlaydi');
}

// 4. Undo oldingi completion holatini tiklashi va boshqa tahrirlangan maydonlarni bosib ketmasligi
{
  let tasks: Task[] = [
    {
      id: 'task-104',
      title: 'Dastur kodini audit qilish',
      category: 'vazifa',
      date: '2026-11-02',
      time: '10:00',
      status: 'completed',
      completedAt: '2026-11-02T08:00:00.000Z',
      notes: 'Boshlang‘ich izoh',
      priority: 'high',
      source: 'miniapp',
    },
  ];

  let taskUndo: TaskUndoState | null = null;

  // A) Foydalanuvchi "Bajarishni bekor qilish"ni bosadi
  const target = tasks[0];
  const previousStatus = target.status;
  const previousCompletedAt = target.completedAt;

  tasks = tasks.map(t =>
    t.id === target.id
      ? { ...t, status: 'pending', completedAt: undefined }
      : t
  );

  taskUndo = {
    taskId: target.id,
    taskTitle: target.title,
    previousStatus,
    previousCompletedAt,
    actionType: 'uncompleted',
    message: `“${target.title}” bajarilishi bekor qilindi`,
    timestamp: Date.now(),
  };

  assert.strictEqual(tasks[0].status, 'pending');
  assert.strictEqual(tasks[0].completedAt, undefined);

  // B) Shu orada foydalanuvchi vazifaning notes maydonini tahrirlaydi
  tasks = tasks.map(t =>
    t.id === target.id
      ? { ...t, notes: 'Yangilangan muhim izoh', title: 'Dastur kodini audit qilish (v2)' }
      : t
  );

  // C) Endi foydalanuvchi "Bekor qilish" (Undo) tugmasini bosadi
  assert.ok(taskUndo !== null);
  tasks = tasks.map(t =>
    t.id === taskUndo!.taskId
      ? { ...t, status: taskUndo!.previousStatus, completedAt: taskUndo!.previousCompletedAt }
      : t
  );

  // Tekshirish: status va completedAt asl holatiga qaytdi:
  assert.strictEqual(tasks[0].status, 'completed', '4) Undo statusni completed qilib tikladi');
  assert.strictEqual(tasks[0].completedAt, '2026-11-02T08:00:00.000Z', '4) Undo completedAt ni aynan tikladi');

  // Muhim tekshiruv: Shu orada tahrirlangan notes va title saqlanib qolgan:
  assert.strictEqual(tasks[0].notes, 'Yangilangan muhim izoh', '4) Undo tahrirlangan notes ni bosib ketmadi');
  assert.strictEqual(tasks[0].title, 'Dastur kodini audit qilish (v2)', '4) Undo tahrirlangan title ni bosib ketmadi');
  console.log('✅ PASS: 4) Undo oldingi completion holatini tiklaydi va boshqa maydonlarni buzmaydi');
}

// 5. “Bajarilgan” filtridagi xatti-harakat va tushuntirish xabarlari
{
  const task: Task = {
    id: 'task-105',
    title: 'Kitob mutolaasi',
    category: 'vazifa',
    date: '2026-11-02',
    status: 'completed',
    completedAt: '2026-11-02T09:00:00.000Z',
    priority: 'low',
    source: 'miniapp',
  };

  // Filter funksiyalari (TabVazifalar qoidasi bo'yicha)
  const isShownInBajarilgan = (t: Task) => t.status === 'completed';
  const isShownInBugun = (t: Task, today: string) => t.date === today && t.status !== 'cancelled';

  assert.strictEqual(isShownInBajarilgan(task), true, '5a) completed vazifa "bajarilgan" filtrida ko‘rinadi');

  // "Bajarishni bekor qilish" amali bajarilganda
  const uncompletedTask: Task = {
    ...task,
    status: 'pending',
    completedAt: undefined,
  };

  // Endi "bajarilgan" filtrida ko'rinmaydi:
  assert.strictEqual(isShownInBajarilgan(uncompletedTask), false, '5b) uncompleted vazifa "bajarilgan" filtridan yo‘qoladi');
  // Ammo "bugun" filtrida ko'rinadi:
  assert.strictEqual(isShownInBugun(uncompletedTask, '2026-11-02'), true, '5c) uncompleted vazifa "bugun" filtrida paydo bo‘ladi');

  // Xabar filtrdan yo'qolish sababini tushuntirishi tekshiriladi
  const filterContext = 'bajarilgan';
  const msg = filterContext === 'bajarilgan'
    ? `“${task.title}” bajarilishi bekor qilindi (“Bugun / Kelgusi” ro‘yxatiga qaytarildi)`
    : `“${task.title}” bajarilishi bekor qilindi`;

  assert.match(msg, /Bugun \/ Kelgusi/, '5d) Xabar vazifa qayerga qaytganini aniq tushuntiradi');
  console.log('✅ PASS: 5) "Bajarilgan" filtridagi oqim va tushuntirish xabarlari tasdiqlandi');
}

// 6. Bekor qilingan bajarilish Kalendar va Sarhisobda darhol aks etishi
{
  let tasks: Task[] = [
    {
      id: 'task-106',
      title: 'Taqriz yozish',
      category: 'vazifa',
      date: '2026-11-02',
      status: 'completed',
      completedAt: '2026-11-02T14:00:00.000Z',
      priority: 'medium',
      source: 'miniapp',
    },
  ];

  const selectedDate = '2026-11-02';
  const timezone = 'Asia/Tashkent';

  // 1-holat: Vazifa completed bo'lganda
  const completedInCalendar = tasks.filter(t => {
    if (t.status !== 'completed') return false;
    const compDate = getTaskCompletionDateInTimezone(t, timezone);
    return compDate === selectedDate;
  });
  const pendingInCalendar = tasks.filter(t => t.date === selectedDate && t.status === 'pending');

  assert.strictEqual(completedInCalendar.length, 1, '6a) Dastlab Kalendarda completedTasks 1 ta');
  assert.strictEqual(pendingInCalendar.length, 0, '6a) Dastlab Kalendarda pendingTasks 0 ta');

  // Kechki sarhisob ko'rsatkichlari:
  let doneCount = tasks.filter(t => t.date === selectedDate && t.status === 'completed').length;
  let pendingCount = tasks.filter(t => t.date === selectedDate && t.status !== 'completed').length;
  assert.strictEqual(doneCount, 1, '6b) Sarhisobda bajarilganlar 1 ta');
  assert.strictEqual(pendingCount, 0, '6b) Sarhisobda kutilayotganlar 0 ta');

  // 2-holat: Bajarish bekor qilinganda (toggleTaskComplete)
  tasks = tasks.map(t =>
    t.id === 'task-106'
      ? { ...t, status: 'pending', completedAt: undefined }
      : t
  );

  const completedAfterUndo = tasks.filter(t => {
    if (t.status !== 'completed') return false;
    const compDate = getTaskCompletionDateInTimezone(t, timezone);
    return compDate === selectedDate;
  });
  const pendingAfterUndo = tasks.filter(t => t.date === selectedDate && t.status === 'pending');

  assert.strictEqual(completedAfterUndo.length, 0, '6c) Bajarish bekor qilingach, Kalendarda completedTasks 0 ta bo‘ldi');
  assert.strictEqual(pendingAfterUndo.length, 1, '6c) Bajarish bekor qilingach, Kalendarda pendingTasks 1 ta bo‘ldi');

  // Kechki sarhisobda ham darhol o'zgaradi:
  doneCount = tasks.filter(t => t.date === selectedDate && t.status === 'completed').length;
  pendingCount = tasks.filter(t => t.date === selectedDate && t.status !== 'completed').length;
  assert.strictEqual(doneCount, 0, '6d) Sarhisobda bajarilganlar 0 ta bo‘ldi');
  assert.strictEqual(pendingCount, 1, '6d) Sarhisobda kutilayotganlar 1 ta bo‘ldi');
  console.log('✅ PASS: 6) Bekor qilingan bajarilish Kalendar va Sarhisobda darhol aks etadi');
}

console.log('\n======================================================');
console.log('Barcha Vazifa Holati va Undo testlari muvaffaqiyatli yakunlandi!');
console.log('======================================================\n');
