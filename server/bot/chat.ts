import crypto from 'crypto';
import type { IUserStateRepository } from '../types';
import type { IBotStore } from './store';
import type { Expense, Task } from '../../src/types';
import { validateDomainSnapshot } from '../validateSnapshot';
import { getDateStringInTimezone, getTimeStringInTimezone } from '../../src/utils/domainCalculations';
import {
  formatMoney,
  formatUzbekDateLabel,
  parseUzbekTextLocal,
  processEntityCreationFromParsed,
} from '../../src/utils/uzbekNlp';
import { clip, escapeHtml, openAppButton, TelegramClient } from './telegramApi';

const MAX_TEXT_LENGTH = 500;
const MAX_SAVE_ATTEMPTS = 4;

export type ChatEntry = { type: 'expense'; item: Expense } | { type: 'task'; item: Task };

export type Interpretation =
  | { ok: true; entry: ChatEntry; summary: string; hash: string }
  | { ok: false; error: string };

const UNCLEAR_HINT =
  'Tushunmadim. Masalan, shunday yozing:\n• tushlik 45000\n• vazifa: ertaga 15:30 hisobot yuborish\n• uchrashuv: indin soat 11:00 Anvar bilan';

/**
 * Turns a chat message into an entry. Pure and deterministic for the same message, date and time
 * zone: the entry is shown first, and when "Saqlash" is pressed it is computed again and compared
 * by hash. That is why only the local rules are used here, not the AI.
 * The id comes from the message, so pressing the button twice cannot create two entries.
 */
export function interpretMessage(text: string, sentAt: Date, timezone: string, entryId: string): Interpretation {
  const today = getDateStringInTimezone(sentAt, timezone);
  const parsed = parseUzbekTextLocal(text, { referenceDate: sentAt, timezone });

  if (['qabul', 'odat', 'maqsad', 'faoliyat'].includes(parsed.category) && !parsed.clarificationNeeded) {
    return {
      ok: false,
      error: 'Chatdan hozircha faqat xarajat, vazifa va uchrashuv qo‘shiladi. Odat, qabul, maqsad va faoliyatni ilovada kiriting.',
    };
  }

  const result = processEntityCreationFromParsed(parsed, today, getTimeStringInTimezone(sentAt, timezone));
  if (result.success === false) {
    return { ok: false, error: parsed.category === 'noaniq' && !parsed.clarificationNeeded && !parsed.isIncomeBlocked && !parsed.isIntervalBlocked && !parsed.isMultipleActionsBlocked ? UNCLEAR_HINT : result.error };
  }

  let entry: ChatEntry;
  let summary: string;
  if (result.entityType === 'harajat') {
    const p = result.payload;
    entry = { type: 'expense', item: { ...p, id: entryId } };
    summary = `💸 <b>Xarajat</b>\n${escapeHtml(clip(p.title, 200))}: <b>${escapeHtml(formatMoney(p.amount, p.currency))}</b>\n📅 ${formatUzbekDateLabel(p.date, undefined, today)}`;
  } else if (result.entityType === 'vazifa' || result.entityType === 'uchrashuv') {
    const p = result.payload;
    entry = { type: 'task', item: { ...p, id: entryId } };
    summary = `${p.category === 'uchrashuv' ? '🤝 <b>Uchrashuv</b>' : '📌 <b>Vazifa</b>'}\n${escapeHtml(clip(p.title, 200))}\n📅 ${formatUzbekDateLabel(p.date, p.time, today)}`;
  } else {
    return { ok: false, error: UNCLEAR_HINT };
  }

  const hash = crypto.createHash('sha256').update(JSON.stringify(entry)).digest('hex').slice(0, 16);
  return { ok: true, entry, summary, hash };
}

export type SaveEntryResult = 'saved' | 'already_saved' | 'no_account' | 'invalid' | 'busy';

/**
 * Adds the entry on top of the LATEST cloud copy. If another device saves in between, the revision
 * check refuses our write and we start again from the fresh copy, so nobody's changes are lost.
 */
export async function saveEntry(
  repo: IUserStateRepository,
  userId: string,
  entry: ChatEntry
): Promise<SaveEntryResult> {
  for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt++) {
    const record = await repo.get(userId);
    if (!record) return 'no_account';
    const { snapshot } = record;
    const list: Array<{ id: string }> = entry.type === 'expense' ? snapshot.expenses : snapshot.tasks;
    if (list.some(x => x.id === entry.item.id)) return 'already_saved';

    const next =
      entry.type === 'expense'
        ? { ...snapshot, expenses: [entry.item, ...snapshot.expenses] }
        : { ...snapshot, tasks: [entry.item, ...snapshot.tasks] };
    const validation = validateDomainSnapshot(next);
    if (!validation.isValid || !validation.sanitizedSnapshot) {
      console.error('Chat entry refused by validation:', validation.error);
      return 'invalid';
    }

    const result = await repo.save(userId, {
      expectedRevision: record.revision,
      operationId: `op-${entry.item.id}`,
      snapshot: validation.sanitizedSnapshot,
      schemaVersion: record.schemaVersion,
    });
    if (result.status === 'saved' || result.status === 'idempotent_replay') return 'saved';
    if (result.status !== 'conflict') return 'invalid';
  }
  return 'busy';
}

export interface ChatDeps {
  repo: IUserStateRepository;
  store: IBotStore;
  telegram: TelegramClient;
  appUrl: string;
}

const START_TEXT = (name: string) =>
  `👋 <b>Assalomu alaykum, ${name}!</b>\n\nMen <b>Reja Intizom</b> botiman: vazifa, odat, maqsad va xarajatlaringizni tartibga solishga yordam beraman.\n\n` +
  `• Ertalab kun rejasini, kechqurun kun yakunini yuboraman.\n• Shu yerga «tushlik 45000» yoki «vazifa: ertaga 15:30 hisobot» deb yozsangiz, tasdiqlaganingizdan keyin ilovaga qo'shaman.\n\n` +
  `Eslatma vaqti va uni o'chirish: ilovadagi Sozlamalar bo'limida.`;

const HELP_TEXT =
  `<b>Nima yozish mumkin:</b>\n• tushlik 45000\n• vazifa: ertaga 15:30 hisobot yuborish\n• uchrashuv: indin soat 11:00 Anvar bilan\n\n` +
  `Yozuv faqat «Saqlash» tugmasini bossangiz qo'shiladi. Eslatmalarni ilovadagi Sozlamalar bo'limida o'chirish mumkin.`;

const OPEN_APP_FIRST = 'Avval ilovani bir marta oching: hisobingiz shunda yaratiladi. Keyin shu yerga yozishingiz mumkin.';

const entryIdFor = (chatId: number, messageId: number) => `tg-${chatId}-${messageId}`;

/** Handles one Telegram update. Only private chats are served. */
export async function handleUpdate(update: any, deps: ChatDeps): Promise<void> {
  if (update?.my_chat_member) {
    const { chat, new_chat_member: member } = update.my_chat_member;
    if (chat?.type === 'private') await deps.store.setBlocked(String(chat.id), member?.status === 'kicked');
  } else if (update?.callback_query) {
    await handleCallback(update.callback_query, deps);
  } else if (update?.message?.chat?.type === 'private') {
    await handleMessage(update.message, deps);
  }
}

async function handleMessage(message: any, deps: ChatDeps): Promise<void> {
  const { repo, store, telegram, appUrl } = deps;
  const chatId: number = message.chat.id;
  const userId = String(chatId);
  const openKeyboard = { inline_keyboard: [[openAppButton(appUrl)]] };
  const reply = (text: string, reply_markup: object = openKeyboard) =>
    telegram.call('sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      reply_markup,
      reply_parameters: { message_id: message.message_id, allow_sending_without_reply: true },
    });

  const text = typeof message.text === 'string' ? message.text.trim() : '';
  if (/^\/start(\s|@|$)/i.test(text)) {
    // Greet even if the bookkeeping write fails.
    await store.setBlocked(userId, false).catch(e => console.error('setBlocked:', e?.message));
    const name = escapeHtml(clip(String(message.from?.first_name || 'do‘stim'), 40));
    await telegram.call('sendMessage', {
      chat_id: chatId,
      text: START_TEXT(name),
      parse_mode: 'HTML',
      reply_markup: openKeyboard,
    });
    return;
  }
  if (text.startsWith('/')) {
    await reply(HELP_TEXT);
    return;
  }
  if (!text) {
    await reply('Hozircha faqat matnli xabarni tushunaman.');
    return;
  }
  if (text.length > MAX_TEXT_LENGTH) {
    await reply(`Xabar juda uzun (ko'pi bilan ${MAX_TEXT_LENGTH} belgi). Har bir yozuvni alohida yuboring.`);
    return;
  }

  const record = await repo.get(userId);
  if (!record) {
    await reply(OPEN_APP_FIRST);
    return;
  }
  const timezone = record.snapshot.settings?.timezone || 'Asia/Tashkent';
  const entryId = entryIdFor(chatId, message.message_id);
  const result = interpretMessage(text, new Date(message.date * 1000), timezone, entryId);
  if (result.ok === false) {
    await reply(escapeHtml(result.error));
    return;
  }
  await reply(`${result.summary}\n\nSaqlaymi?`, {
    inline_keyboard: [
      [
        { text: '✅ Saqlash', callback_data: `save:${result.hash}` },
        { text: '✖️ Bekor', callback_data: 'cancel' },
      ],
    ],
  });
}

async function handleCallback(query: any, deps: ChatDeps): Promise<void> {
  const { repo, telegram, appUrl } = deps;
  const prompt = query.message;
  const answer = (text?: string) =>
    telegram.call('answerCallbackQuery', { callback_query_id: query.id, ...(text ? { text } : {}) });
  if (prompt?.chat?.type !== 'private' || prompt.chat.id !== query.from?.id) {
    await answer();
    return;
  }
  const finish = async (text: string, withButton = false) => {
    await telegram.call('editMessageText', {
      chat_id: prompt.chat.id,
      message_id: prompt.message_id,
      text,
      parse_mode: 'HTML',
      ...(withButton ? { reply_markup: { inline_keyboard: [[openAppButton(appUrl)]] } } : {}),
    });
    await answer();
  };

  if (query.data === 'cancel') {
    await finish('✖️ Bekor qilindi, hech narsa saqlanmadi.');
    return;
  }
  const hash = /^save:([0-9a-f]{16})$/.exec(String(query.data || ''))?.[1];
  if (!hash) {
    await answer();
    return;
  }

  // The button carries only a hash; the entry itself is rebuilt from the user's own message.
  const original = prompt.reply_to_message;
  const userId = String(query.from.id);
  const record = await repo.get(userId);
  if (!record) {
    await answer(OPEN_APP_FIRST);
    return;
  }
  const result =
    typeof original?.text === 'string' && original.from?.id === query.from.id
      ? interpretMessage(
          original.text.trim(),
          new Date(original.date * 1000),
          record.snapshot.settings?.timezone || 'Asia/Tashkent',
          entryIdFor(prompt.chat.id, original.message_id)
        )
      : null;
  if (!result || result.ok === false || result.hash !== hash) {
    await finish('⚠️ Asl xabar o‘zgargan yoki o‘chirilgan, shuning uchun saqlanmadi. Iltimos, qaytadan yozing.');
    return;
  }

  const saved = await saveEntry(repo, userId, result.entry);
  if (saved === 'saved' || saved === 'already_saved') {
    await finish(`${result.summary}\n\n✅ Saqlandi`, true);
  } else if (saved === 'busy') {
    await answer('Ma’lumotlar ayni paytda boshqa joyda saqlanmoqda. Birozdan keyin yana bosing.');
  } else {
    await answer('Saqlab bo‘lmadi. Iltimos, ilovadan kiriting.');
  }
}
