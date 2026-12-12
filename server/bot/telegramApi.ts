/** Minimal Telegram Bot API client. The bot token never leaves this module (not even in errors). */

export type TelegramResult<T = any> =
  | { ok: true; result: T }
  /**
   * blocked      – the user blocked the bot, deleted the account or never started it
   * rate_limited – Telegram definitely did not deliver it; safe to try again later
   * rejected     – Telegram definitely refused the request; repeating it cannot help
   * unknown      – no clear answer (timeout, 5xx): it MAY have been delivered
   */
  | { ok: false; reason: 'blocked' | 'rate_limited' | 'rejected' | 'unknown'; description: string };

export interface TelegramClient {
  call<T = any>(method: string, payload: Record<string, unknown>): Promise<TelegramResult<T>>;
}

export function classifyTelegramError(
  status: number,
  description: string
): 'blocked' | 'rate_limited' | 'rejected' | 'unknown' {
  if (status === 429) return 'rate_limited';
  if (status === 403) return 'blocked';
  if (status === 400 && /chat not found|user is deactivated|PEER_ID_INVALID/i.test(description)) return 'blocked';
  if (status >= 400 && status < 500) return 'rejected';
  return 'unknown';
}

export function createTelegramClient(botToken: string, fetchImpl: typeof fetch = fetch): TelegramClient {
  return {
    async call(method, payload) {
      try {
        const res = await fetchImpl(`https://api.telegram.org/bot${botToken}/${method}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(10_000),
        });
        const data: any = await res.json().catch(() => null);
        if (data?.ok === true) return { ok: true, result: data.result };
        const description = String(data?.description || `HTTP ${res.status}`);
        return { ok: false, reason: classifyTelegramError(res.status, description), description };
      } catch (e: any) {
        // Only the error name: a fetch error message may contain the URL, and the URL has the token.
        return { ok: false, reason: 'unknown', description: String(e?.name || 'network error') };
      }
    },
  };
}

/** Escapes text for Telegram's parse_mode=HTML. */
export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Shortens by whole characters, so an emoji is never cut in half (Telegram rejects broken UTF-16). */
export function clip(text: string, max: number): string {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('')}…`;
}

export function openAppButton(appUrl: string, text = '📱 Ilovani ochish') {
  return { text, web_app: { url: appUrl } };
}
