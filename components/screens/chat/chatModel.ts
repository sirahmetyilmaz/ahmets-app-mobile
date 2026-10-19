// AhmetGPT request helpers. Keep in sync with the web copy
// (ahmet-web/src/pages/chat/chatModel.ts).

export const NEW_CHAT_SENTINEL_NAME = 'Yeni Sohbet';
/** Old clients still read `apiChatHistory`; it is kept but capped to this many entries. */
export const API_HISTORY_CAP = 20;
/** The worker keeps at most 20 messages (system + 19 turns) and 8000 chars per message. */
const MAX_TURNS = 19;
const MAX_MESSAGE_CHARS = 8000;
/** Stays well under the worker's 30k-char and 64 KB body limits. */
const MAX_TOTAL_CHARS = 20000;
const MAX_TOTAL_BYTES = 52000;

export type ChatRole = 'system' | 'user' | 'assistant';
export type RequestMessage = { role: ChatRole; content: string };
type MessageLike = { text: string; sender: 'user' | 'gemini' | string };

const utf8Length = (text: string) => {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  // JSON escaping (quotes, newlines) adds a little; count a rough margin.
  return bytes + 16;
};

/**
 * Builds the request from the visible messages: the persona first, then the newest turns that
 * fit the message-count and size budgets (the newest message is always included).
 */
export const buildRequestMessages = (messages: readonly MessageLike[], systemPrompt: string): RequestMessage[] => {
  const turns: RequestMessage[] = messages
    .map((message) => ({
      role: (message.sender === 'user' ? 'user' : 'assistant') as ChatRole,
      content: String(message.text || '').trim().slice(0, MAX_MESSAGE_CHARS),
    }))
    .filter((message) => message.content.length > 0);
  const system: RequestMessage = { role: 'system', content: systemPrompt };
  let chars = system.content.length;
  let bytes = utf8Length(system.content);
  const picked: RequestMessage[] = [];
  for (let i = turns.length - 1; i >= 0 && picked.length < MAX_TURNS; i -= 1) {
    const turn = turns[i];
    const nextChars = chars + turn.content.length;
    const nextBytes = bytes + utf8Length(turn.content);
    if (picked.length > 0 && (nextChars > MAX_TOTAL_CHARS || nextBytes > MAX_TOTAL_BYTES)) break;
    picked.unshift(turn);
    chars = nextChars;
    bytes = nextBytes;
  }
  // Start with a user turn when possible (some models require it).
  while (picked.length > 1 && picked[0].role === 'assistant') picked.shift();
  return [system, ...picked];
};

export const capApiHistory = <T,>(history: readonly T[] | undefined): T[] =>
  Array.isArray(history) ? history.slice(-API_HISTORY_CAP) : [];

/** Chat title from the user's first message. */
export const titleFromFirstMessage = (text: string) => {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return NEW_CHAT_SENTINEL_NAME;
  return clean.length > 30 ? `${clean.slice(0, 30).trim()}...` : clean;
};

export const pickMostRecentChatId = <T extends { lastModified: number }>(chats: Record<string, T>, excludeId?: string): string | null => {
  const ordered = Object.entries(chats)
    .filter(([chatId, chat]) => Boolean(chat) && chatId !== excludeId)
    .sort(([, a], [, b]) => (b.lastModified || 0) - (a.lastModified || 0));
  return ordered[0]?.[0] ?? null;
};
