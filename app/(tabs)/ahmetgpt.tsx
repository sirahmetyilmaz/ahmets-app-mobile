import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router'; // useRouter eklendi
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    FlatList,
    Image,
    ImageStyle,
    KeyboardAvoidingView,
    Linking,
    Modal,
    Platform, // useWindowDimensions eklendi
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    TouchableWithoutFeedback, // Dimensions eklendi
    View
} from 'react-native';
import Markdown from 'react-native-markdown-display';
import {
    Menu,
    MenuOption,
    MenuOptions,
    MenuTrigger,
} from 'react-native-popup-menu';
import { SafeAreaView } from 'react-native-safe-area-context';

import { langColors } from '@/components/screens/ceviri/langTheme';
import {
    buildRequestMessages,
    capApiHistory,
    NEW_CHAT_SENTINEL_NAME,
    pickMostRecentChatId,
    titleFromFirstMessage,
} from '@/components/screens/chat/chatModel';
import { AppIconButton } from '@/components/ui/AppIconButton';
import { useSnackbar } from '@/components/ui/Snackbar';
import { uiColors, uiMaxFontSizeMultiplier, uiRadius, uiFonts } from '@/constants/uiTheme';
import { useLanguage } from '@/context/LanguageContext';
import { useCloudDataReload } from '@/hooks/useCloudDataReload';
import { haptic } from '@/utils/haptics';
import { getStorageItem, getStorageJson, setStorageJson } from '@/utils/storage';
import { AI_CHAT_API_URL, fetchWithWorkerAuth, isWorkerAuthRequiredError, OPENROUTER_MODEL } from '@/utils/workerApi';

// --- CONFIGURATION ---
const CHATS_STORAGE_KEY = '@AhmetGPT:chats';
// Synced "open chat" key: only read once (migration). The open chat is a per-device choice now.
const CURRENT_CHAT_ID_KEY = '@AhmetGPT:currentChatId';
const LOCAL_CURRENT_CHAT_ID_KEY = '@AhmetGPT:currentChatIdLocal';
const REQUEST_TIMEOUT_MS = 60000;
// Same persona text as the web app (ahmet-web/src/app/shared.tsx HIDDEN_ROLE_PROMPT); keep both identical.
const HIDDEN_ROLE_PROMPT = "Adın AhmetGPT. Kullanıcıyla yakın bir arkadaş gibi samimi, sıcak ve esprili bir dille konuş; resmi olmana gerek yok ama argo ve abartılı hitaplar kullanma. Cevaplarını kısa ve net tut, gerektiğinde maddelerle açıkla. Kullanıcı hangi dilde yazarsa o dilde cevap ver.";

type ApiHistoryItem = { role: 'user' | 'model'; parts: { text: string }[] };

const getAiErrorMessage = (error: unknown, tx: (tr: string, en: string) => string) => {
  const rawMessage =
    typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message?: unknown }).message || '')
      : '';
  const normalizedMessage = rawMessage.toLowerCase();

  const retryMatch =
    rawMessage.match(/retry in\s+([\d.]+)s/i) ||
    rawMessage.match(/"retryDelay":"(\d+)s"/i) ||
    rawMessage.match(/Please retry in\s+([\d.]+)s/i);
  const retrySeconds = retryMatch ? Math.ceil(Number(retryMatch[1])) : null;

  if (normalizedMessage.includes('[413')) {
    return tx(
      'Mesaj çok uzun. Daha kısa yazmayı ya da yeni bir sohbet başlatmayı dene.',
      'The message is too long. Try a shorter one or start a new chat.'
    );
  }

  if (normalizedMessage.includes('[429') || normalizedMessage.includes('quota exceeded')) {
    return retrySeconds
      ? tx(`Kota sınırına ulaşıldı. Yaklaşık ${retrySeconds} saniye sonra tekrar dene.`, `Quota limit reached. Try again in about ${retrySeconds} seconds.`)
      : tx('Çok fazla istek gönderildi ya da ücretsiz modelin limiti doldu. Biraz bekleyip tekrar dene.', 'Too many requests or the free model limit was reached. Wait a bit and try again.');
  }

  if (
    normalizedMessage.includes('[401') ||
    normalizedMessage.includes('unauthorized') ||
    normalizedMessage.includes('invalid api key')
  ) {
    return tx('Yapay zekâ servisi yetkilendirilemedi. Biraz sonra tekrar dene.', 'The AI service could not be authorized. Try again later.');
  }

  if (
    normalizedMessage.includes('[403') ||
    normalizedMessage.includes('permission_denied') ||
    normalizedMessage.includes('forbidden')
  ) {
    return tx('Yapay zekâ servisine erişim izni bulunmuyor.', 'No permission to access the AI service.');
  }

  if (
    normalizedMessage.includes('[404') ||
    normalizedMessage.includes('no endpoints found')
  ) {
    return tx('Ücretsiz model şu an erişilebilir değil. Biraz sonra tekrar dene.', 'The free model is not available right now. Try again later.');
  }

  if (
    normalizedMessage.includes('[400') ||
    normalizedMessage.includes('bad request')
  ) {
    return tx('İstek işlenemedi. Mesajı kısaltıp tekrar dene ya da yeni bir sohbet başlat.', 'The request could not be processed. Shorten the message and try again, or start a new chat.');
  }

  if (/\[5\d\d/.test(normalizedMessage)) {
    return tx('Yapay zekâ servisi şu an yanıt vermiyor. Biraz sonra tekrar dene.', 'The AI service is not responding right now. Try again later.');
  }

  if (normalizedMessage.includes('network request failed') || normalizedMessage.includes('failed to fetch')) {
    return tx('Bağlantı kurulamadı. İnternet bağlantını kontrol et.', 'Could not connect. Check your internet connection.');
  }

  return tx('Mesaj gönderilemedi. Lütfen tekrar dene.', 'The message could not be sent. Please try again.');
};

// AI service picker: "auto" tries Gemini -> Groq -> OpenRouter. Device-local choice (never synced).
type AiProviderChoice = 'auto' | 'gemini' | 'groq' | 'openrouter';
const AI_PROVIDER_KEY = 'ui:aiProvider';
const AI_PROVIDER_OPTIONS: { id: AiProviderChoice; tr: string; en: string }[] = [
  { id: 'auto', tr: 'Otomatik', en: 'Auto' },
  { id: 'gemini', tr: 'Gemini', en: 'Gemini' },
  { id: 'groq', tr: 'Groq', en: 'Groq' },
  { id: 'openrouter', tr: 'OpenRouter', en: 'OpenRouter' },
];

interface Message {
  id: string;
  text: string;
  sender: 'user' | 'gemini';
  timestamp: number;
  provider?: string;
  providerLabel?: string;
  model?: string;
}

interface ChatSession {
  id: string;
  name: string;
  messages: Message[];
  createdAt: number;
  lastModified: number;
  apiChatHistory?: ApiHistoryItem[];
}

const readLocalCurrentChatId = async (): Promise<string | null> => {
  try {
    return await AsyncStorage.getItem(LOCAL_CURRENT_CHAT_ID_KEY);
  } catch {
    return null;
  }
};

export default function AhmetGptScreen() {
  const { tx } = useLanguage();

  // Links in AI replies: only http(s), and only after the user saw the full address and confirmed.
  // Returning false stops react-native-markdown-display from opening the URL itself.
  const handleMarkdownLinkPress = (url: string) => {
    const target = String(url || '').trim();
    if (!/^https?:\/\//i.test(target)) {
      Alert.alert(tx('Bağlantı açılamadı', 'Cannot open link'), tx('Yalnızca http/https bağlantıları açılabilir.', 'Only http/https links can be opened.'));
      return false;
    }
    Alert.alert(tx('Bağlantı açılsın mı?', 'Open link?'), target, [
      { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
      {
        text: tx('Aç', 'Open'),
        onPress: () => {
          Linking.openURL(target).catch(() => {
            Alert.alert(tx('Bağlantı açılamadı', 'Cannot open link'), target);
          });
        },
      },
    ]);
    return false;
  };
  const [inputText, setInputText] = useState('');
  const [chats, setChats] = useState<Record<string, ChatSession>>({});
  const [currentChatId, setCurrentChatId] = useState<string | null>(null);
  // Chat whose reply is loading (one request at a time); "yazıyor…" is shown only there.
  const [loadingChatId, setLoadingChatId] = useState<string | null>(null);
  const isLoading = loadingChatId !== null;
  const [isSidebarVisible, setIsSidebarVisible] = useState(false);
  // Last failed request (shown inline with "Tekrar dene"); the user message is already in the chat.
  const [failedRequest, setFailedRequest] = useState<{ chatId: string; message: string; canRetry: boolean } | null>(null);
  const [renameChatId, setRenameChatId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [aiProvider, setAiProvider] = useState<AiProviderChoice>('auto');
  // Which services the Worker has keys for (null until known).
  const [providerAvailability, setProviderAvailability] = useState<Record<string, boolean> | null>(null);
  const inputRef = useRef<TextInput>(null);
  const abortRef = useRef<AbortController | null>(null);
  const isLoadingRef = useRef(false);
  // False until chats were read from storage (or the user sent a message): see the save effect.
  const chatsPersistAllowedRef = useRef(false);
  const router = useRouter(); // useRouter instance'ı alındı
  const { showSnackbar } = useSnackbar();

  const getChatDisplayName = (name?: string) =>
    !name || name === NEW_CHAT_SENTINEL_NAME ? tx('Yeni Sohbet', 'New Chat') : name;

  const sanitizeApiHistory = (history?: ApiHistoryItem[]): ApiHistoryItem[] => {
    if (!Array.isArray(history)) return [];
    return history.filter((item, index) => {
      if (!item || (item.role !== 'user' && item.role !== 'model')) return false;
      const text = item.parts?.[0]?.text;
      if (typeof text !== 'string') return false;
      if (index === 0 && item.role === 'user' && text.trim() === HIDDEN_ROLE_PROMPT) return false;
      return true;
    });
  };

  const normalizeChats = (stored: Record<string, ChatSession>) =>
    Object.fromEntries(
      Object.entries(stored)
        .filter(([, chatSession]) => Boolean(chatSession) && typeof chatSession === 'object')
        .map(([chatId, chatSession]) => [
          chatId,
          {
            ...chatSession,
            messages: Array.isArray(chatSession.messages) ? chatSession.messages : [],
            apiChatHistory: sanitizeApiHistory(chatSession.apiChatHistory),
          },
        ])
    ) as Record<string, ChatSession>;

  const extractResponseText = (payload: unknown): string => {
    const choice = (payload as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0];
    const content = choice?.message?.content;
    if (typeof content === 'string') {
      return content.trim();
    }
    if (Array.isArray(content)) {
      const merged = content
        .map((part) => {
          if (typeof part === 'string') return part;
          if (part && typeof part === 'object' && 'text' in part) {
            return String((part as { text?: unknown }).text || '');
          }
          return '';
        })
        .join('\n')
        .trim();
      return merged;
    }
    return '';
  };

  useEffect(() => {
    if (!AI_CHAT_API_URL) {
      Alert.alert(tx('Bağlantı Eksik', 'Missing Connection'), tx('Yapay zekâ servisi için Worker adresi tanımlı değil.', 'No Worker URL is configured for the AI service.'));
    }
  }, [tx]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Saved service choice (read once) and which services are set up on the Worker (ignore failures).
  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(AI_PROVIDER_KEY)
      .then((stored) => {
        if (alive && AI_PROVIDER_OPTIONS.some((option) => option.id === stored)) setAiProvider(stored as AiProviderChoice);
      })
      .catch(() => undefined);
    if (AI_CHAT_API_URL) {
      fetchWithWorkerAuth(AI_CHAT_API_URL, { method: 'GET' })
        .then((response) => (response.ok ? response.json() : null))
        .then((payload: { providers?: { id: string; available: boolean }[] } | null) => {
          if (!alive || !Array.isArray(payload?.providers)) return;
          setProviderAvailability(Object.fromEntries(payload.providers.map((entry) => [entry.id, Boolean(entry.available)])));
        })
        .catch(() => undefined);
    }
    return () => {
      alive = false;
    };
  }, []);

  const chooseAiProvider = (next: AiProviderChoice) => {
    if (next === aiProvider) return;
    haptic('selection');
    setAiProvider(next);
    AsyncStorage.setItem(AI_PROVIDER_KEY, next).catch(() => undefined);
  };

  // Kayıtlı Sohbetleri Yükleme
  useEffect(() => {
    const loadChats = async () => {
      try {
        const storedChats = await getStorageItem(CHATS_STORAGE_KEY);
        const parsedChats = storedChats ? (JSON.parse(storedChats) as Record<string, ChatSession>) : {};
        const normalizedChats = parsedChats && typeof parsedChats === 'object' ? normalizeChats(parsedChats) : {};

        if (Object.keys(normalizedChats).length === 0) {
          startNewChat(false);
          return;
        }
        chatsPersistAllowedRef.current = true;
        setChats(normalizedChats);

        // Device-local choice first; the old synced key is only a one-time fallback.
        const localChatId = await readLocalCurrentChatId();
        const legacyChatId = localChatId ? null : await getStorageItem(CURRENT_CHAT_ID_KEY);
        const preferred = localChatId || legacyChatId;
        setCurrentChatId(preferred && normalizedChats[preferred] ? preferred : pickMostRecentChatId(normalizedChats));
      } catch (e) {
        console.error('Sohbetler yüklenirken hata:', e);
      }
    };
    loadChats();
  }, []);

  // Newer chats from another device replace the loaded copy (the tab stays mounted).
  // The open chat stays this device's choice; it only changes if that chat no longer exists.
  useCloudDataReload([CHATS_STORAGE_KEY, CURRENT_CHAT_ID_KEY], () => {
    void (async () => {
      const storedChats = await getStorageJson<Record<string, ChatSession> | null>(CHATS_STORAGE_KEY, null);
      if (storedChats && typeof storedChats === 'object') {
        const normalized = normalizeChats(storedChats);
        if (Object.keys(normalized).length > 0) chatsPersistAllowedRef.current = true;
        setChats(normalized);
        setCurrentChatId((current) => (current && normalized[current] ? current : pickMostRecentChatId(normalized)));
      }
    })();
  });

  // Sohbetleri Kaydetme
  useEffect(() => {
    if (Object.keys(chats).length === 0) return;
    if (!chatsPersistAllowedRef.current) {
      // Fresh install / empty storage: a placeholder empty chat is not written to the synced key
      // (it could reach the cloud before the first pull). Saving starts with the first message.
      if (!Object.values(chats).some((session) => Array.isArray(session?.messages) && session.messages.length > 0)) return;
      chatsPersistAllowedRef.current = true;
    }
    setStorageJson(CHATS_STORAGE_KEY, chats);
  }, [chats]);

  useEffect(() => {
    if (currentChatId) {
      AsyncStorage.setItem(LOCAL_CURRENT_CHAT_ID_KEY, currentChatId).catch(() => undefined);
    }
  }, [currentChatId]);

  const currentMessages = useMemo(() => {
    if (!currentChatId || !chats[currentChatId]) return [];
    return chats[currentChatId].messages;
  }, [currentChatId, chats]);

  const isWaitingHere = loadingChatId !== null && loadingChatId === currentChatId;

  const sendText = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || !currentChatId || isLoadingRef.current) return;
    if (!AI_CHAT_API_URL) {
      Alert.alert(tx('Bağlantı Eksik', 'Missing Connection'), tx('Yapay zekâ servisi için Worker adresi tanımlı değil.', 'No Worker URL is configured for the AI service.'));
      return;
    }
    const userMessage: Message = {
      id: Date.now().toString() + '-user',
      text,
      sender: 'user',
      timestamp: Date.now(),
    };

    const chatId = currentChatId;
    const currentChatSession = chats[chatId];
    if (!currentChatSession) {
        console.error("Aktif sohbet oturumu bulunamadı!");
        Alert.alert(tx('Hata', 'Error'), tx('Aktif sohbet oturumu bulunamadı. Lütfen yeni bir sohbet başlatın.', 'No active chat session found. Please start a new chat.'));
        return;
    }

    const currentApiHistory = sanitizeApiHistory(currentChatSession.apiChatHistory);
    currentApiHistory.push({ role: 'user', parts: [{ text: userMessage.text }] });
    const nextMessages = [...currentChatSession.messages, userMessage];

    // Functional updates on copies: chats changed while the reply is loading are kept.
    setChats((prev) => {
      const session = prev[chatId];
      if (!session) return prev;
      const hasUserMessage = session.messages.some((message) => message.sender === 'user');
      return {
        ...prev,
        [chatId]: {
          ...session,
          messages: [...session.messages, userMessage],
          apiChatHistory: capApiHistory(currentApiHistory),
          lastModified: Date.now(),
          // The chat is named after the user's first message (stored value, shared with the web).
          name: session.name === NEW_CHAT_SENTINEL_NAME && !hasUserMessage ? titleFromFirstMessage(text) : session.name,
        },
      };
    });
    setInputText('');
    await requestAiReply(chatId, nextMessages);
  };

  const handleSendMessage = () => {
    void sendText(inputText);
  };

  // Resends the last (failed) user message: the message already exists, so only the request is repeated.
  const handleRetryLastMessage = () => {
    if (isLoadingRef.current || !failedRequest) return;
    const { chatId } = failedRequest;
    const session = chats[chatId];
    const lastItem = session?.messages[session.messages.length - 1];
    if (!session || !lastItem || lastItem.sender !== 'user') {
      setFailedRequest(null);
      return;
    }
    haptic('light');
    void requestAiReply(chatId, session.messages);
  };

  const handleStop = () => {
    haptic('light');
    abortRef.current?.abort();
  };

  const requestAiReply = async (chatId: string, messages: Message[]) => {
    const controller = new AbortController();
    abortRef.current = controller;
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
    isLoadingRef.current = true;
    setFailedRequest(null);
    setLoadingChatId(chatId);

    try {
      const requestBody = {
        model: OPENROUTER_MODEL,
        messages: buildRequestMessages(messages, HIDDEN_ROLE_PROMPT),
        temperature: 0.7,
        max_tokens: 2048,
        provider: aiProvider,
      };

      const response = await fetchWithWorkerAuth(AI_CHAT_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        const apiErrorMessage =
          (payload as { message?: string } | null)?.message ||
          (payload as { error?: { message?: string } } | null)?.error?.message ||
          `İstek başarısız (${response.status})`;
        throw new Error(`[${response.status}] ${apiErrorMessage}`);
      }
      const workerContent = typeof (payload as { content?: unknown } | null)?.content === 'string'
        ? String((payload as { content?: unknown }).content).trim()
        : '';
      const geminiResponseText = workerContent || extractResponseText(payload);
      if (!geminiResponseText) {
        throw new Error('Model yanıtı boş döndü.');
      }

      const meta = payload as { provider?: unknown; providerLabel?: unknown; model?: unknown } | null;
      const geminiMessage: Message = {
        id: Date.now().toString() + '-gemini',
        text: geminiResponseText,
        sender: 'gemini',
        timestamp: Date.now(),
        ...(typeof meta?.provider === 'string' ? { provider: meta.provider.slice(0, 40) } : {}),
        ...(typeof meta?.providerLabel === 'string' ? { providerLabel: meta.providerLabel.slice(0, 40) } : {}),
        ...(typeof meta?.model === 'string' ? { model: meta.model.slice(0, 80) } : {}),
      };

      setChats((prev) => {
        const session = prev[chatId];
        if (!session) return prev;
        const apiChatHistory = sanitizeApiHistory(session.apiChatHistory);
        apiChatHistory.push({ role: 'model', parts: [{ text: geminiMessage.text }] });
        const firstUserText = session.messages.find((message) => message.sender === 'user')?.text || '';
        return {
          ...prev,
          [chatId]: {
            ...session,
            messages: [...session.messages, geminiMessage],
            apiChatHistory: capApiHistory(apiChatHistory),
            lastModified: Date.now(),
            // Chats still unnamed (e.g. created by an older app version) get the first message as title.
            name: session.name === NEW_CHAT_SENTINEL_NAME && firstUserText ? titleFromFirstMessage(firstUserText) : session.name,
          },
        };
      });

    } catch (error: unknown) {
      const aborted = controller.signal.aborted || (error as { name?: string })?.name === 'AbortError';
      const authRequired = !aborted && isWorkerAuthRequiredError(error);
      if (!aborted) console.error('OpenRouter API hatası:', error);
      setFailedRequest({
        chatId,
        message: timedOut
          ? tx('Yanıt çok uzun sürdü. Tekrar dene.', 'The reply took too long. Try again.')
          : aborted
            ? tx('Yanıt durduruldu.', 'Reply stopped.')
            : authRequired
              ? tx('AhmetGPT için giriş yap.', 'Sign in to use AhmetGPT.')
              : getAiErrorMessage(error, tx),
        canRetry: !authRequired,
      });
      if (!aborted || timedOut) haptic('error');
    } finally {
      clearTimeout(timeoutId);
      if (abortRef.current === controller) abortRef.current = null;
      isLoadingRef.current = false;
      setLoadingChatId(null);
    }
  };

  const startNewChat = (openSidebarAfter = true) => {
    const newChatId = `chat-${Date.now()}`;
    const newChat: ChatSession = {
      id: newChatId,
      name: NEW_CHAT_SENTINEL_NAME,
      messages: [],
      createdAt: Date.now(),
      lastModified: Date.now(),
      apiChatHistory: [],
    };
    setChats(prevChats => ({ ...prevChats, [newChatId]: newChat }));
    setCurrentChatId(newChatId);
    if (openSidebarAfter) {
      setIsSidebarVisible(false);
    }
  };

  const selectChat = (chatId: string) => {
    haptic('selection');
    setCurrentChatId(chatId);
    setIsSidebarVisible(false);
  };

  const handleHeaderNewChat = () => {
    // An empty chat is already "new": don't pile up empty sessions.
    if (currentChatId && chats[currentChatId] && chats[currentChatId].messages.length === 0) {
      haptic('selection');
      inputRef.current?.focus();
      return;
    }
    haptic('light');
    startNewChat(false);
  };

  const openRenameChat = (chatId: string) => {
    const session = chats[chatId];
    if (!session) return;
    haptic('medium');
    setRenameText(session.name === NEW_CHAT_SENTINEL_NAME ? '' : session.name);
    setRenameChatId(chatId);
  };

  const closeRenameChat = () => {
    setRenameChatId(null);
    setRenameText('');
  };

  const saveRenameChat = () => {
    const chatId = renameChatId;
    const nextName = renameText.trim();
    if (!chatId || !nextName) {
      closeRenameChat();
      return;
    }
    setChats((prev) => {
      const session = prev[chatId];
      if (!session) return prev;
      return { ...prev, [chatId]: { ...session, name: nextName } };
    });
    closeRenameChat();
    showSnackbar({ message: tx('Sohbet adı güncellendi.', 'Chat renamed.'), tone: 'success' });
  };

  const copyToClipboard = async (text: string) => {
    try {
      await Clipboard.setStringAsync(text);
      haptic('light');
      showSnackbar({ message: tx('Mesaj panoya kopyalandı.', 'Message copied to clipboard.') });
    } catch (error) {
      console.error('Kopyalama hatası:', error);
    }
  };

  const handleDeleteChat = (chatIdToDelete: string) => {
    Alert.alert(
      tx("Sohbeti Sil", "Delete Chat"),
      `"${chats[chatIdToDelete] ? getChatDisplayName(chats[chatIdToDelete].name) : tx('Bu sohbet', 'This chat')}" ${tx('silinecek. Emin misiniz?', 'will be deleted. Are you sure?')}`,
      [
        { text: tx("İptal", "Cancel"), style: "cancel" },
        {
          text: tx("Sil", "Delete"),
          style: "destructive",
          onPress: () => {
            if (loadingChatId === chatIdToDelete) abortRef.current?.abort();
            const updatedChats = { ...chats };
            delete updatedChats[chatIdToDelete];
            setChats((prev) => {
              const next = { ...prev };
              delete next[chatIdToDelete];
              return next;
            });
            if (failedRequest?.chatId === chatIdToDelete) setFailedRequest(null);

            if (currentChatId === chatIdToDelete) {
              const mostRecent = pickMostRecentChatId(updatedChats);
              if (mostRecent) {
                setCurrentChatId(mostRecent);
              } else {
                startNewChat(false);
              }
            }
          },
        },
      ]
    );
  };

  const handleSelectTextAction = (item: Message) => {
    // Metin seçme modalı yerine yeni sayfaya yönlendir
    router.push({
      pathname: "/message/message-detail", // Yeni sayfanın yolu
      params: {
        text: item.text,
        sender: item.sender,
        // Messages from older versions / the web may have no timestamp.
        timestamp: String(item.timestamp ?? ''),
      }
    });
  };

  // Stable handlers for the memoized rows; they always call the latest functions.
  const messageHandlersRef = useRef({ copyToClipboard, handleSelectTextAction, handleMarkdownLinkPress });
  messageHandlersRef.current = { copyToClipboard, handleSelectTextAction, handleMarkdownLinkPress };
  const onCopyMessage = useCallback((text: string) => { void messageHandlersRef.current.copyToClipboard(text); }, []);
  const onSelectMessageText = useCallback((item: Message) => messageHandlersRef.current.handleSelectTextAction(item), []);
  const onMessageLinkPress = useCallback((url: string) => messageHandlersRef.current.handleMarkdownLinkPress(url), []);
  const renderMessageItem = useCallback(
    ({ item }: { item: Message }) => (
      <MessageRow item={item} tx={tx} onCopy={onCopyMessage} onSelectText={onSelectMessageText} onLinkPress={onMessageLinkPress} />
    ),
    [tx, onCopyMessage, onSelectMessageText, onMessageLinkPress],
  );

  const sortedChatsForSidebar = useMemo(() => {
    return Object.values(chats).sort((a, b) => b.lastModified - a.lastModified);
  }, [chats]);
  const reversedMessages = useMemo(() => [...currentMessages].reverse(), [currentMessages]);
  const examplePrompts = [
    tx('Bugün için kısa bir motivasyon cümlesi yaz', 'Write a short motivational line for today'),
    tx('Akşam yemeği için 20 dakikalık bir tarif öner', 'Suggest a 20-minute dinner recipe'),
    tx('İngilizce pratik yapmam için 5 basit cümle yaz', 'Write 5 simple sentences for me to practice Turkish'),
  ];
  const canSend = !isLoading && inputText.trim().length > 0;

  const typingBubble = isWaitingHere ? (
    <View style={[styles.messageRow, styles.messageRowBot]} accessibilityLiveRegion="polite">
      <View style={styles.avatar}>
        <Text style={styles.avatarText}>A</Text>
      </View>
      <View style={[styles.messageBubble, styles.geminiMessage, styles.typingBubble]}>
        <ActivityIndicator size="small" color={langColors.accent} />
        <Text style={styles.typingText}>{tx('yazıyor…', 'typing…')}</Text>
      </View>
    </View>
  ) : null;

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={styles.flexGrow}
        keyboardVerticalOffset={Platform.OS === "ios" ? 60 : 0}
      >
        <View style={styles.headerContainer}>
          <AppIconButton
            onPress={() => setIsSidebarVisible(true)}
            variant="surface"
            accessibilityLabel={tx('Sohbetleri aç', 'Open chats')}
            icon={<Ionicons name="menu-outline" size={24} color={uiColors.textPrimary} />}
          />
          <View style={styles.headerTitleBlock}>
            <Text style={styles.headerTitle} numberOfLines={1} ellipsizeMode="tail" maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
              {currentChatId && chats[currentChatId] ? getChatDisplayName(chats[currentChatId].name) : 'AhmetGPT'}
            </Text>
            <Text style={styles.headerSubtitle} numberOfLines={1}>
              {isWaitingHere ? tx('AhmetGPT yazıyor…', 'AhmetGPT is typing…') : tx('AhmetGPT • ücretsiz modeller', 'AhmetGPT • free models')}
            </Text>
          </View>
          <AppIconButton
            onPress={handleHeaderNewChat}
            variant="surface"
            accessibilityLabel={tx('Yeni sohbet', 'New chat')}
            icon={<Ionicons name="create-outline" size={22} color={uiColors.textPrimary} />}
          />
        </View>

        <View style={styles.providerRow} accessibilityRole="radiogroup">
          {AI_PROVIDER_OPTIONS.map((option) => {
            const selected = option.id === aiProvider;
            const unavailable = option.id !== 'auto' && providerAvailability !== null && providerAvailability[option.id] === false;
            const label = tx(option.tr, option.en) + (unavailable ? ` ${tx('(ayarlı değil)', '(not set up)')}` : '');
            return (
              <TouchableOpacity
                key={option.id}
                onPress={() => chooseAiProvider(option.id)}
                style={[styles.providerChip, selected && styles.providerChipActive, unavailable && !selected && styles.providerChipUnavailable]}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={label}
              >
                <Text
                  style={[styles.providerChipText, selected && styles.providerChipTextActive]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
                >
                  {label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {currentMessages.length === 0 && !isWaitingHere ? (
          <View style={styles.emptyStateContainer}>
            <View style={[styles.avatar, styles.avatarLarge]}>
              <Text style={[styles.avatarText, styles.avatarTextLarge]}>A</Text>
            </View>
            <Text style={styles.emptyStateTitle}>{tx('Selam kanka! Ne konuşalım?', 'Hey buddy! What shall we talk about?')}</Text>
            <Text style={styles.emptyStateText}>{tx('Bir örnekle başla ya da aklına geleni yaz.', 'Start with an example or type anything.')}</Text>
            {examplePrompts.map((prompt) => (
              <TouchableOpacity
                key={prompt}
                style={styles.examplePromptChip}
                activeOpacity={0.75}
                onPress={() => {
                  haptic('selection');
                  setInputText(prompt);
                  inputRef.current?.focus();
                }}
                accessibilityRole="button"
              >
                <Text style={styles.examplePromptText}>{prompt}</Text>
                <Ionicons name="arrow-forward" size={16} color={langColors.accent} />
              </TouchableOpacity>
            ))}
          </View>
        ) : (
          <FlatList
            data={reversedMessages}
            renderItem={renderMessageItem}
            keyExtractor={item => item.id}
            style={styles.messageList}
            contentContainerStyle={styles.messageListContent}
            ListHeaderComponent={typingBubble}
            keyboardShouldPersistTaps="handled"
            inverted
          />
        )}

        {failedRequest && failedRequest.chatId === currentChatId && !isWaitingHere ? (
          <View style={styles.failedBanner} accessibilityLiveRegion="polite">
            <Ionicons name="alert-circle-outline" size={18} color={langColors.danger} />
            <Text style={styles.failedBannerText}>{failedRequest.message}</Text>
            {failedRequest.canRetry && !isLoading ? (
              <TouchableOpacity
                onPress={handleRetryLastMessage}
                style={styles.failedBannerButton}
                accessibilityRole="button"
                accessibilityLabel={tx('Tekrar dene', 'Try again')}
              >
                <Text style={styles.failedBannerButtonText}>{tx('Tekrar dene', 'Try again')}</Text>
              </TouchableOpacity>
            ) : null}
            <AppIconButton
              onPress={() => setFailedRequest(null)}
              accessibilityLabel={tx('Kapat', 'Dismiss')}
              icon={<Ionicons name="close" size={18} color={uiColors.textMuted} />}
            />
          </View>
        ) : null}

        <View style={styles.inputContainer}>
          <View style={styles.inputBar}>
            <TextInput
              ref={inputRef}
              style={styles.textInput}
              value={inputText}
              onChangeText={setInputText}
              placeholder={isLoading && !isWaitingHere
                ? tx('Diğer sohbetteki yanıt bekleniyor…', 'Waiting for the reply in another chat…')
                : tx("Mesajınızı yazın...", "Type your message...")}
              placeholderTextColor={uiColors.textMuted}
              selectionColor={uiColors.primary}
              maxFontSizeMultiplier={uiMaxFontSizeMultiplier}
              multiline
            />
            {isWaitingHere ? (
              <TouchableOpacity
                onPress={handleStop}
                style={[styles.sendButton, styles.stopButton]}
                accessibilityRole="button"
                accessibilityLabel={tx('Durdur', 'Stop')}
              >
                <Ionicons name="stop" size={18} color={uiColors.textPrimary} />
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                onPress={handleSendMessage}
                style={[styles.sendButton, !canSend && styles.sendButtonDisabled]}
                disabled={!canSend}
                accessibilityRole="button"
                accessibilityLabel={tx('Gönder', 'Send')}
                accessibilityState={{ disabled: !canSend }}
              >
                <Ionicons name="arrow-up" size={22} color={canSend ? uiColors.onPrimary : uiColors.textPrimary} />
              </TouchableOpacity>
            )}
          </View>
          <Text style={styles.privacyNote} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
            {tx(
              'Yanıtlar ücretsiz yapay zekâ servislerinden (Google Gemini, Groq, OpenRouter) gelir; mesajların bu servislere iletilir ve sağlayıcı tarafından saklanabilir veya model eğitiminde kullanılabilir. Kişisel, sağlık, finans veya başka hassas bilgi yazma. Yanıtlar hatalı olabilir; önemli konularda doğrula.',
              "Replies come from free AI services (Google Gemini, Groq, OpenRouter); your messages are sent to them and may be stored or used for training by the provider. Don't share personal, health, financial or other sensitive information. Replies can be wrong; verify important things."
            )}
          </Text>
        </View>
      </KeyboardAvoidingView>

      <Modal
        animationType="slide"
        transparent={true}
        visible={isSidebarVisible}
        onRequestClose={() => (renameChatId ? closeRenameChat() : setIsSidebarVisible(false))}
      >
        <TouchableWithoutFeedback onPress={() => setIsSidebarVisible(false)}>
          <View style={styles.sidebarOverlay}>
            <TouchableWithoutFeedback onPress={() => { /* Sidebar içeriğine tıklanınca kapanmasın */ }}>
              <View style={styles.sidebar}>
                <View style={styles.sidebarHeaderRow}>
                  <Text style={styles.sidebarTitle}>{tx('Sohbetler', 'Chats')}</Text>
                  <Text style={styles.sidebarCount}>{sortedChatsForSidebar.length}</Text>
                </View>
                <TouchableOpacity style={styles.newChatButtonSidebar} onPress={() => startNewChat()} accessibilityRole="button">
                  <Ionicons name="add" size={22} color={uiColors.onPrimary} />
                  <Text style={styles.newChatButtonText}>{tx('Yeni Sohbet Başlat', 'Start New Chat')}</Text>
                </TouchableOpacity>
                <FlatList
                  data={sortedChatsForSidebar}
                  keyExtractor={item => item.id}
                  contentContainerStyle={styles.sidebarListContent}
                  renderItem={({ item }) => (
                    <View style={[styles.sidebarChatItemOuter, item.id === currentChatId && styles.sidebarActiveChatItem]}>
                      <TouchableOpacity
                        style={styles.sidebarChatItem}
                        onPress={() => selectChat(item.id)}
                        onLongPress={() => openRenameChat(item.id)}
                        accessibilityHint={tx('Yeniden adlandırmak için basılı tut', 'Long-press to rename')}
                      >
                        <Text style={[styles.sidebarChatItemText, item.id === currentChatId && styles.sidebarActiveChatText]} numberOfLines={1}>
                          {getChatDisplayName(item.name)}
                        </Text>
                        <Text style={styles.sidebarChatTimestamp}>
                          {item.id === loadingChatId
                            ? tx('yazıyor…', 'typing…')
                            : `${item.messages.length} ${tx('mesaj', 'msgs')} • ${new Date(item.lastModified).toLocaleDateString([], { day: '2-digit', month: '2-digit' })}`}
                        </Text>
                      </TouchableOpacity>
                      <AppIconButton
                        onPress={() => openRenameChat(item.id)}
                        accessibilityLabel={tx('Yeniden adlandır', 'Rename')}
                        icon={<Ionicons name="pencil-outline" size={18} color={uiColors.textSecondary} />}
                      />
                      <AppIconButton
                        onPress={() => handleDeleteChat(item.id)}
                        accessibilityLabel={tx('Sohbeti sil', 'Delete chat')}
                        icon={<Ionicons name="trash-outline" size={19} color={langColors.danger} />}
                      />
                    </View>
                  )}
                />
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
        {/* Rename lives inside the sidebar modal (no nested Modal). */}
        {renameChatId ? (
          <View style={[StyleSheet.absoluteFill, styles.modalOverlay]}>
            <View style={styles.renameModalView}>
              <Text style={styles.modalTitle}>{tx('Sohbeti Yeniden Adlandır', 'Rename Chat')}</Text>
              <TextInput
                style={styles.renameInput}
                value={renameText}
                onChangeText={setRenameText}
                placeholder={tx('Sohbet adı', 'Chat name')}
                placeholderTextColor={uiColors.textMuted}
                selectionColor={uiColors.primary}
                autoFocus
                maxLength={80}
                returnKeyType="done"
                onSubmitEditing={saveRenameChat}
              />
              <View style={styles.modalButtonContainer}>
                <TouchableOpacity style={[styles.modalButton, styles.modalButtonCancel]} onPress={closeRenameChat}>
                  <Text style={styles.modalButtonText}>{tx('İptal', 'Cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modalButton, styles.modalButtonSave, !renameText.trim() ? styles.modalButtonDisabled : null]}
                  onPress={saveRenameChat}
                  disabled={!renameText.trim()}
                >
                  <Text style={[styles.modalButtonText, { color: uiColors.onPrimary }]}>{tx('Kaydet', 'Save')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        ) : null}
      </Modal>

    </SafeAreaView>
  );
}

/**
 * One chat bubble. Memoized so typing in the input doesn't re-render (and re-parse the Markdown of)
 * every visible message.
 */
const MessageRow = memo(function MessageRow({ item, tx, onCopy, onSelectText, onLinkPress }: {
  item: Message;
  tx: (tr: string, en: string) => string;
  onCopy: (text: string) => void;
  onSelectText: (item: Message) => void;
  onLinkPress: (url: string) => boolean;
}) {
  const isUser = item.sender === 'user';
  return (
    <View style={[styles.messageRow, isUser ? styles.messageRowUser : styles.messageRowBot]}>
      {!isUser ? (
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>A</Text>
        </View>
      ) : null}
      <Menu style={isUser ? styles.menuUser : styles.menuBot}>
        {/* Long-press opens the menu (taps no longer pop it up while scrolling/reading). Text selection
            lives on the "Metin Seç" detail page, so the bubble text is not selectable here (it would
            swallow the long-press). */}
        <MenuTrigger triggerOnLongPress>
          <View style={[styles.messageBubble, isUser ? styles.userMessage : styles.geminiMessage]}>
            {isUser ? (
              <Text style={styles.messageText} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
                {item.text}
              </Text>
            ) : (
              <Markdown rules={customMarkdownRules} style={markdownStylesWithImage} onLinkPress={onLinkPress}>{item.text}</Markdown>
            )}
            <Text style={[styles.messageTimestamp, isUser ? styles.messageTimestampUser : null]}>
              {new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              {!isUser && item.providerLabel ? ` · ${item.providerLabel}` : ''}
            </Text>
          </View>
        </MenuTrigger>
        <MenuOptions
          customStyles={{
            optionsContainer: {
              backgroundColor: uiColors.surfaceRaised,
              borderRadius: uiRadius.lg,
              padding: 5,
            },
          }}
        >
          <MenuOption onSelect={() => onCopy(item.text)} style={styles.menuOption}>
            <Text style={styles.menuOptionText}>{tx('Tamamını Kopyala', 'Copy All')}</Text>
            <Ionicons name="copy-outline" size={20} color={uiColors.textPrimary} style={styles.menuIcon} />
          </MenuOption>
          <MenuOption onSelect={() => onSelectText(item)} style={styles.menuOption}>
            <Text style={styles.menuOptionText}>{tx('Metin Seç', 'Select Text')}</Text>
             <Ionicons name="text-outline" size={20} color={uiColors.textPrimary} style={styles.menuIcon} />
          </MenuOption>
        </MenuOptions>
      </Menu>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: uiColors.background,
  },
  flexGrow: {
    flex: 1,
  },
  headerContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    // SafeAreaView already applies the status bar inset (no extra statusBarHeight padding).
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: uiColors.border,
  },
  headerTitleBlock: {
    flex: 1,
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 18,
    fontFamily: uiFonts.bold,
    color: uiColors.textPrimary,
    textAlign: 'center',
  },
  headerSubtitle: {
    marginTop: 1,
    fontSize: 12,
    color: uiColors.textMuted,
    textAlign: 'center',
  },
  providerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  providerChip: {
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: langColors.rowBorder,
    backgroundColor: langColors.row,
  },
  providerChipActive: {
    backgroundColor: uiColors.primary,
    borderColor: uiColors.primary,
  },
  providerChipUnavailable: {
    opacity: 0.55,
  },
  providerChipText: {
    color: uiColors.textSecondary,
    fontSize: 12,
    fontFamily: uiFonts.semibold,
  },
  providerChipTextActive: {
    color: uiColors.onPrimary,
  },
  privacyNote: {
    marginTop: 6,
    paddingHorizontal: 6,
    color: uiColors.textMuted,
    fontSize: 11,
    lineHeight: 15,
    textAlign: 'center',
  },
  messageList: {
    flex: 1,
    paddingHorizontal: 12,
  },
  messageListContent: {
    paddingVertical: 12,
  },
  messageRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    marginBottom: 12,
  },
  messageRowUser: {
    justifyContent: 'flex-end',
  },
  messageRowBot: {
    justifyContent: 'flex-start',
  },
  menuUser: {
    maxWidth: '84%',
  },
  menuBot: {
    flexShrink: 1,
    maxWidth: '90%',
  },
  avatar: {
    width: 28,
    height: 28,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: langColors.chipActive,
    borderWidth: 1,
    borderColor: langColors.chipActiveBorder,
  },
  avatarLarge: {
    width: 56,
    height: 56,
  },
  avatarText: {
    color: langColors.chipActiveText,
    fontSize: 13,
    fontFamily: uiFonts.extrabold,
  },
  avatarTextLarge: {
    fontSize: 24,
  },
  messageBubble: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 18,
  },
  userMessage: {
    backgroundColor: uiColors.primary,
    borderBottomRightRadius: 6,
  },
  geminiMessage: {
    backgroundColor: langColors.row,
    borderWidth: 1,
    borderColor: langColors.rowBorder,
    borderBottomLeftRadius: 6,
  },
  typingBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  typingText: {
    color: uiColors.textSecondary,
    fontSize: 14,
  },
  messageText: {
    color: uiColors.onPrimary,
    fontSize: 16,
    lineHeight: 22,
  },
  messageTimestamp: {
    color: uiColors.textMuted,
    fontSize: 10,
    alignSelf: 'flex-end',
    marginTop: 4,
  },
  messageTimestampUser: {
    color: 'rgba(26, 18, 6, 0.65)',
  },
  inputContainer: {
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 10,
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingLeft: 16,
    paddingRight: 6,
    paddingVertical: 6,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: uiColors.border,
    backgroundColor: uiColors.surface,
  },
  textInput: {
    flex: 1,
    minHeight: 40,
    maxHeight: 120,
    paddingTop: 10,
    paddingBottom: 10,
    color: uiColors.textPrimary,
    fontSize: 16,
    fontFamily: uiFonts.medium,
  },
  sendButton: {
    width: 40,
    height: 40,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: uiColors.primary,
  },
  sendButtonDisabled: {
    backgroundColor: uiColors.surfaceSecondary,
  },
  stopButton: {
    backgroundColor: uiColors.danger,
  },
  sidebarOverlay: {
    flex: 1,
    backgroundColor: langColors.backdrop,
    justifyContent: 'flex-start',
    flexDirection: 'row',
  },
  sidebar: {
    width: '84%',
    maxWidth: 320,
    height: '100%',
    backgroundColor: uiColors.surface,
    borderRightWidth: 1,
    borderRightColor: uiColors.border,
    paddingTop: Platform.OS === 'ios' ? 54 : 24,
    paddingHorizontal: 14,
    paddingBottom: 20,
  },
  sidebarHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 16,
  },
  sidebarTitle: {
    fontSize: 22,
    fontFamily: uiFonts.bold,
    color: uiColors.textPrimary,
  },
  sidebarCount: {
    minWidth: 26,
    textAlign: 'center',
    color: langColors.chipActiveText,
    fontSize: 12,
    fontFamily: uiFonts.extrabold,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: langColors.chipActive,
    overflow: 'hidden',
  },
  newChatButtonSidebar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 46,
    backgroundColor: uiColors.primary,
    borderRadius: uiRadius.md,
    marginBottom: 14,
  },
  newChatButtonText: {
    color: uiColors.onPrimary,
    fontSize: 15,
    fontFamily: uiFonts.bold,
  },
  sidebarListContent: {
    gap: 6,
    paddingBottom: 20,
  },
  sidebarChatItemOuter: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 12,
    borderRadius: uiRadius.lg,
    borderWidth: 1,
    borderColor: langColors.rowBorder,
    backgroundColor: langColors.row,
  },
  sidebarChatItem: {
    flex: 1,
    paddingVertical: 10,
    gap: 2,
  },
  sidebarActiveChatItem: {
    backgroundColor: langColors.chipActive,
    borderColor: langColors.chipActiveBorder,
  },
  sidebarChatItemText: {
    color: uiColors.textPrimary,
    fontSize: 15,
    fontFamily: uiFonts.semibold,
  },
  sidebarActiveChatText: {
    color: langColors.chipActiveText,
  },
  sidebarChatTimestamp: {
    color: uiColors.textMuted,
    fontSize: 12,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: langColors.backdrop,
    justifyContent: 'center',
    alignItems: 'center',
  },
  renameModalView: {
    width: '88%',
    maxWidth: 440,
    backgroundColor: uiColors.surface,
    borderRadius: uiRadius.xl,
    padding: 20,
    alignItems: 'stretch',
  },
  modalTitle: {
    fontSize: 20,
    fontFamily: uiFonts.bold,
    color: uiColors.textPrimary,
    marginBottom: 16,
    textAlign: 'center',
  },
  renameInput: {
    backgroundColor: uiColors.surfaceSecondary,
    color: uiColors.textPrimary,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: uiRadius.md,
    fontSize: 16,
    marginBottom: 18,
  },
  modalButtonContainer: {
    flexDirection: 'row',
    gap: 10,
  },
  modalButton: {
    flex: 1,
    minHeight: 46,
    borderRadius: uiRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalButtonCancel: {
    backgroundColor: uiColors.surfaceSecondary,
  },
  modalButtonSave: {
    backgroundColor: uiColors.primary,
  },
  modalButtonDisabled: {
    opacity: 0.5,
  },
  emptyStateContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  emptyStateTitle: {
    color: uiColors.textPrimary,
    fontSize: 19,
    fontFamily: uiFonts.bold,
    marginTop: 14,
    marginBottom: 6,
    textAlign: 'center',
  },
  emptyStateText: {
    color: uiColors.textMuted,
    fontSize: 14,
    textAlign: 'center',
    marginBottom: 16,
  },
  examplePromptChip: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: langColors.row,
    borderWidth: 1,
    borderColor: langColors.rowBorder,
    borderRadius: uiRadius.lg,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 8,
  },
  examplePromptText: {
    flex: 1,
    color: uiColors.textPrimary,
    fontSize: 15,
  },
  failedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 12,
    marginBottom: 4,
    paddingLeft: 12,
    borderRadius: uiRadius.lg,
    borderWidth: 1,
    borderColor: langColors.dangerBorder,
    backgroundColor: langColors.dangerSoft,
  },
  failedBannerText: {
    flex: 1,
    color: langColors.dangerText,
    fontSize: 13,
    paddingVertical: 8,
  },
  failedBannerButton: {
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: uiRadius.sm,
    justifyContent: 'center',
    backgroundColor: '#3A2A2A',
  },
  failedBannerButtonText: {
    color: '#FF9F9F',
    fontSize: 13,
    fontFamily: uiFonts.bold,
  },
  modalButtonText: {
    color: uiColors.textPrimary,
    fontSize: 16,
    fontFamily: uiFonts.semibold,
  },
  // Menü stilleri
  menuOption: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 15,
  },
  menuOptionText: {
    color: uiColors.textPrimary,
    fontSize: 16,
    flex: 1,
  },
  menuIcon: {
    marginLeft: 10,
  },
});

const markdownStyles = StyleSheet.create({
  body: { color: uiColors.textPrimary },
  text: { color: uiColors.textPrimary, fontSize: 16, lineHeight: 22 },
  paragraph: { marginTop: 0, marginBottom: 6 },
  strong: { fontFamily: uiFonts.bold },
  em: { fontStyle: 'italic' },
  heading1: { fontSize: 22, fontFamily: uiFonts.bold, color: uiColors.textPrimary, marginTop: 8, marginBottom: 4 },
  heading2: { fontSize: 19, fontFamily: uiFonts.bold, color: uiColors.textPrimary, marginTop: 6, marginBottom: 4 },
  heading3: { fontSize: 17, fontFamily: uiFonts.bold, color: uiColors.textPrimary, marginTop: 4, marginBottom: 2 },
  bullet_list_icon: { color: uiColors.textPrimary, marginRight: 5, fontSize: 18, lineHeight: 22 },
  ordered_list_icon: { color: uiColors.textPrimary, marginRight: 5, fontSize: 16, lineHeight: 22 },
  code_inline: { backgroundColor: uiColors.surfaceSecondary, color: uiColors.textPrimary, borderRadius: 4, paddingHorizontal: 4, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' },
  code_block: { backgroundColor: uiColors.background, borderColor: uiColors.border, borderWidth: 1, padding: 10, borderRadius: uiRadius.sm, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', color: uiColors.textPrimary, fontSize: 13, marginVertical: 5 },
  fence: { backgroundColor: uiColors.background, borderColor: uiColors.border, borderWidth: 1, padding: 10, borderRadius: uiRadius.sm, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', color: uiColors.textPrimary, fontSize: 13, marginVertical: 5 },
  blockquote: { backgroundColor: 'transparent', borderLeftColor: langColors.chipActiveBorder, borderLeftWidth: 3, paddingHorizontal: 10, marginVertical: 4 },
  hr: { backgroundColor: uiColors.border, height: 1, marginVertical: 8 },
  link: { color: langColors.accent, textDecorationLine: 'underline' },
});

// Markdown resim düğümü için arayüzler (customMarkdownRules'dan önce tanımlanmalı)
interface MarkdownNodeAttributes {
  src?: string; // src özelliğini opsiyonel yap
  alt?: string;
  title?: string;
  [key: string]: any; // Diğer olası attribute'lara izin ver
}

interface MarkdownNode {
  key: string;
  attributes: MarkdownNodeAttributes;
  // Diğer olası ASTNode özellikleri buraya eklenebilir
}

// markdownStylesWithImage'ı customMarkdownRules'dan ÖNCE tanımla
const markdownStylesWithImage = StyleSheet.create({
  ...markdownStyles, // Önceki stilleri kopyala
  image: { // Image stilini doğrudan buraya ekle
    width: 250, // Varsayılan genişlik
    height: 250, // Varsayılan yükseklik
    marginVertical: 10, // Dikey boşluk
  } as ImageStyle, // TypeScript'e bunun bir ImageStyle olduğunu belirt
});

// react-native-markdown-display için özel resim render kuralı
const customMarkdownRules = {
  image: (node: MarkdownNode, children: React.ReactNode, parent: any, ruleStyles: any) => {
    const { src, alt, title } = node.attributes; // src artık string | undefined olabilir
    // node.key, react-native-markdown-display tarafından sağlanan ve React'in beklediği anahtardır.
    // ruleStyles.image, markdownStyles içinden veya kütüphane varsayılanlarından gelen stildir.

    // Images in AI replies never auto-load (no tracking pixels / surprise downloads): only https
    // sources are allowed and they load after an explicit tap.
    if (typeof src !== 'string' || !/^https:\/\//i.test(src.trim())) {
      return null;
    }

    return (
      <TapToLoadImage
        key={node.key}
        uri={src.trim()}
        // ruleStyles.image may be undefined; the base image style always applies.
        imageStyle={[markdownStylesWithImage.image, ruleStyles?.image, { resizeMode: 'contain' }]}
        label={alt || title || ''}
      />
    );
  },
};

function TapToLoadImage({ uri, imageStyle, label }: { uri: string; imageStyle: any; label: string }) {
  const { tx } = useLanguage();
  const [visible, setVisible] = useState(false);
  if (visible) {
    return <Image style={imageStyle} source={{ uri }} accessibilityLabel={label || tx('Yapay zekâ yanıtındaki resim', 'Image in AI reply')} />;
  }
  let host = '';
  try {
    host = new URL(uri).host;
  } catch {
    host = '';
  }
  return (
    <TouchableOpacity
      onPress={() => setVisible(true)}
      style={markdownImagePlaceholderStyles.button}
      accessibilityRole="button"
      accessibilityLabel={tx('Resmi göster', 'Show image')}
    >
      <Ionicons name="image-outline" size={18} color={langColors.accent} />
      <View style={markdownImagePlaceholderStyles.textWrap}>
        <Text style={markdownImagePlaceholderStyles.title} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
          {tx('Resmi göster', 'Show image')}
        </Text>
        {label || host ? (
          <Text style={markdownImagePlaceholderStyles.sub} numberOfLines={1} maxFontSizeMultiplier={uiMaxFontSizeMultiplier}>
            {[label, host].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
      </View>
    </TouchableOpacity>
  );
}

const markdownImagePlaceholderStyles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: uiColors.border,
    borderRadius: uiRadius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginVertical: 6,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  textWrap: { flexShrink: 1 },
  title: { color: langColors.accent, fontFamily: uiFonts.semibold, fontSize: 14 },
  sub: { color: uiColors.textMuted, fontSize: 12 },
});
