import crypto from 'crypto';
import { NextFunction, Request, Response, Router } from 'express';
import { getRepository } from '../repository';
import { getBotStore } from './store';
import { handleUpdate } from './chat';
import { runReminders } from './reminders';
import { createTelegramClient, TelegramClient } from './telegramApi';

const DEFAULT_APP_URL = 'https://intizom1.vercel.app';
const WEBHOOK_PATH = '/api/telegram/webhook';

/** Constant-time comparison; hashing first hides the length as well. */
export function secretsMatch(given: string | undefined, expected: string): boolean {
  if (!given || !expected) return false;
  const digest = (s: string) => crypto.createHash('sha256').update(s).digest();
  return crypto.timingSafeEqual(digest(given), digest(expected));
}

/**
 * The value Telegram must send back in X-Telegram-Bot-Api-Secret-Token. Derived from the bot token,
 * so there is no extra secret to store, and it changes together with the token.
 */
export function deriveWebhookSecret(botToken: string): string {
  return crypto.createHmac('sha256', botToken).update('reja-intizom:webhook:v1').digest('hex');
}

export function resolveAppUrl(env: Record<string, string | undefined> = process.env): string {
  const raw = env.APP_URL?.trim();
  return raw && /^https:\/\//.test(raw) ? raw.replace(/\/+$/, '') : DEFAULT_APP_URL;
}

export interface BotRouterOptions {
  botToken: string;
  cronSecret?: string;
  appUrl: string;
  telegram?: TelegramClient;
}

export function createBotRouter(options: BotRouterOptions): Router {
  const { botToken, cronSecret, appUrl } = options;
  const telegram = options.telegram ?? createTelegramClient(botToken);
  const router = Router();

  const requireCronSecret = (req: Request, res: Response, next: NextFunction) => {
    if (!cronSecret || !botToken) {
      res.status(503).json({ error: 'CRON_SECRET yoki TELEGRAM_BOT_TOKEN sozlanmagan.', code: 'BOT_NOT_CONFIGURED' });
      return;
    }
    const given = /^Bearer (.+)$/.exec(req.headers.authorization || '')?.[1];
    if (!secretsMatch(given, cronSecret)) {
      res.status(401).json({ error: 'Ruxsat yo‘q.' });
      return;
    }
    next();
  };

  // Called every minute by Supabase pg_cron (supabase/setup/2_start_bot.sql).
  router.post('/api/cron/reminders', requireCronSecret, async (_req, res) => {
    try {
      res.json(await runReminders({ store: getBotStore(), repo: getRepository(), telegram, appUrl }));
    } catch (e: any) {
      console.error('Reminder run failed:', e?.message);
      res.status(500).json({ error: 'Eslatmalarni yuborishda xatolik.' });
    }
  });

  // One-time setup, also called from the database, so the bot token never has to leave Vercel.
  router.post('/api/telegram/setup', requireCronSecret, async (req, res) => {
    const url = `${appUrl}${WEBHOOK_PATH}`;
    const info = await telegram.call<{ url?: string }>('getWebhookInfo', {});
    if (info.ok === false) {
      res.status(502).json({ error: info.description });
      return;
    }
    const current = info.result.url || '';
    if (current && current !== url && req.body?.replace !== true) {
      // Never take the bot away from another backend by accident.
      res.status(409).json({ error: 'Bot boshqa manzilga ulangan.', code: 'WEBHOOK_IN_USE', currentUrl: current });
      return;
    }
    const steps: Array<[string, Record<string, unknown>]> = [
      [
        'setWebhook',
        {
          url,
          secret_token: deriveWebhookSecret(botToken),
          allowed_updates: ['message', 'callback_query', 'my_chat_member'],
        },
      ],
      [
        'setMyCommands',
        {
          commands: [
            { command: 'start', description: 'Botni ishga tushirish' },
            { command: 'yordam', description: 'Nima yozish mumkin' },
          ],
        },
      ],
      ['setChatMenuButton', { menu_button: { type: 'web_app', text: 'Ilova', web_app: { url: appUrl } } }],
    ];
    for (const [method, payload] of steps) {
      const r = await telegram.call(method, payload);
      if (r.ok === false) {
        res.status(502).json({ error: `${method}: ${r.description}` });
        return;
      }
    }
    res.json({ success: true, webhookUrl: url });
  });

  router.post(WEBHOOK_PATH, async (req, res) => {
    if (!botToken) {
      res.status(503).json({ code: 'BOT_NOT_CONFIGURED' });
      return;
    }
    if (!secretsMatch(req.get('X-Telegram-Bot-Api-Secret-Token'), deriveWebhookSecret(botToken))) {
      res.status(401).json({ error: 'Ruxsat yo‘q.' });
      return;
    }
    try {
      // Finish before answering: a Vercel function may be frozen right after the response.
      await handleUpdate(req.body, { repo: getRepository(), store: getBotStore(), telegram, appUrl });
      res.json({ ok: true });
    } catch (e: any) {
      // A non-2xx answer makes Telegram deliver the update again; handling it twice is harmless.
      console.error('Webhook update failed:', e?.message);
      res.status(500).json({ ok: false });
    }
  });

  return router;
}
