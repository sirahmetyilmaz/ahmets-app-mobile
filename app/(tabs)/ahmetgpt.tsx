import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { useRouter } from 'expo-router'; // useRouter eklendi
import React, { useEffect, useMemo, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    FlatList,
    Image,
    ImageStyle,
    KeyboardAvoidingView,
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

import { AppIconButton } from '@/components/ui/AppIconButton';
import { useLanguage } from '@/context/LanguageContext';
import { getStorageItem, setStorageItem, setStorageJson } from '@/utils/storage';
import { AI_CHAT_API_URL, fetchWithWorkerAuth, OPENROUTER_MODEL as WORKER_OPENROUTER_MODEL } from '@/utils/workerApi';

// --- CONFIGURATION ---
const OPENROUTER_API_KEY = String(
  process.env.EXPO_PUBLIC_OPENROUTER_API_KEY ||
  (Constants.expoConfig?.extra as { openRouterApiKey?: string } | undefined)?.openRouterApiKey ||
  ''
).trim();
const OPENROUTER_MODEL = String(
  process.env.EXPO_PUBLIC_OPENROUTER_MODEL ||
  (Constants.expoConfig?.extra as { openRouterModel?: string } | undefined)?.openRouterModel ||
  WORKER_OPENROUTER_MODEL ||
  'openrouter/free'
).trim();
const CHATS_STORAGE_KEY = '@AhmetGPT:chats';
const CURRENT_CHAT_ID_KEY = '@AhmetGPT:currentChatId';
const HIDDEN_ROLE_PROMPT = "Sana bir rol vereceğim. Sen benim en kankamsın. Adın AhmetGPT. Benimle konuşurken samimi, biraz argolu ve esprili bir dil kullanabilirsin. Ben de seninle bu şekilde konuşacağım. Ciddi veya resmi olmana gerek yok. Sana şu hitaplarla seslenebilirim sen de bana onlarla seslenebilirsin: Ahmet, Kanka, Knk, Babinyo, Bro, Kanks, Babuş, Hocam, Gardaşım, Reis, Patron, Kuzen";

type ApiHistoryItem = { role: 'user' | 'model'; parts: { text: string }[] };

const getAiErrorMessage = (error: unknown) => {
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

  if (normalizedMessage.includes('[429') || normalizedMessage.includes('quota exceeded')) {
    return retrySeconds
      ? `Kota sınırına ulaşıldı. Yaklaşık ${retrySeconds} saniye sonra tekrar dene.`
      : 'Kota sınırına ulaşıldı. Kısa süre sonra tekrar dene.';
  }

  if (
    normalizedMessage.includes('[401') ||
    normalizedMessage.includes('unauthorized') ||
    normalizedMessage.includes('invalid api key')
  ) {
    return 'OpenRouter API anahtarı geçersiz görünüyor. Anahtarı kontrol edip tekrar dene.';
  }

  if (
    normalizedMessage.includes('[403') ||
    normalizedMessage.includes('permission_denied') ||
    normalizedMessage.includes('forbidden')
  ) {
    return 'API anahtarının yetkisi yetersiz görünüyor. OpenRouter ayarlarını kontrol et.';
  }

  if (
    normalizedMessage.includes('[404') ||
    normalizedMessage.includes('no endpoints found')
  ) {
    return "Seçili model şu an erişilebilir değil. Modeli 'openrouter/free' yapıp tekrar dene.";
  }

  if (
    normalizedMessage.includes('[400') ||
    normalizedMessage.includes('bad request')
  ) {
    return 'Model veya istek formatı hatalı görünüyor. Model adını ve ayarları kontrol et.';
  }

  return 'Mesaj gönderilemedi. Lütfen tekrar dene.';
};

interface Message {
  id: string;
  text: string;
  sender: 'user' | 'gemini';
  timestamp: number;
}

interface ChatSession {
  id: string;
  name: string;
  messages: Message[];
  createdAt: number;
  lastModified: number;
  apiChatHistory?: ApiHistoryItem[];
}

export default function AhmetGptScreen() {
  const { tx } = useLanguage();
  const [inputText, setInputText] = useState('');
  const [chats, setChats] = useState<Record<string, ChatSession>>({});
  const [currentChatId, setCurrentChatId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSidebarVisible, setIsSidebarVisible] = useState(false);
  const router = useRouter(); // useRouter instance'ı alındı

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

  const buildOpenRouterMessages = (history: ApiHistoryItem[]) => {
    const messages = history
      .map((item) => ({
        role: item.role === 'model' ? 'assistant' : 'user',
        content: String(item.parts?.[0]?.text || '').trim(),
      }))
      .filter((item) => item.content.length > 0);

    return [{ role: 'system', content: HIDDEN_ROLE_PROMPT }, ...messages];
  };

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
    if (!AI_CHAT_API_URL && !OPENROUTER_API_KEY) {
      Alert.alert('API Anahtarı Eksik', 'OpenRouter anahtarı tanımlı değil. EXPO_PUBLIC_OPENROUTER_API_KEY ayarla.');
    }
  }, []);

  // Kayıtlı Sohbetleri Yükleme
  useEffect(() => {
    const loadChats = async () => {
      try {
        const storedChats = await getStorageItem(CHATS_STORAGE_KEY);
        const storedCurrentChatId = await getStorageItem(CURRENT_CHAT_ID_KEY);

        if (storedChats) {
          const parsedChats = JSON.parse(storedChats) as Record<string, ChatSession>;
          const normalizedChats = Object.fromEntries(
            Object.entries(parsedChats).map(([chatId, chatSession]) => [
              chatId,
              {
                ...chatSession,
                apiChatHistory: sanitizeApiHistory(chatSession.apiChatHistory),
              },
            ])
          );
          setChats(normalizedChats);
        }

        if (storedCurrentChatId) {
          setCurrentChatId(storedCurrentChatId);
        } else if (storedChats) {
          const chatIds = Object.keys(JSON.parse(storedChats));
          if (chatIds.length > 0) {
            // En son değiştirilen sohbeti aktif yap
            const sortedChatIds = chatIds.sort((a, b) => JSON.parse(storedChats)[b].lastModified - JSON.parse(storedChats)[a].lastModified);
            setCurrentChatId(sortedChatIds[0]);
          }
        }

        if (!storedChats || Object.keys(JSON.parse(storedChats)).length === 0) {
          startNewChat(false);
        }
      } catch (e) {
        console.error('Sohbetler yüklenirken hata:', e);
      }
    };
    loadChats();
  }, []);

  // Sohbetleri Kaydetme
  useEffect(() => {
    if (Object.keys(chats).length > 0) {
      setStorageJson(CHATS_STORAGE_KEY, chats);
    }
    if (currentChatId) {
      setStorageItem(CURRENT_CHAT_ID_KEY, currentChatId);
    }
  }, [chats, currentChatId]);

  const currentMessages = useMemo(() => {
    if (!currentChatId || !chats[currentChatId]) return [];
    return chats[currentChatId].messages;
  }, [currentChatId, chats]);


  const handleSendMessage = async () => {
    if (!inputText.trim() || !currentChatId) return;
    if (!AI_CHAT_API_URL && !OPENROUTER_API_KEY) {
      Alert.alert('API Anahtarı Eksik', 'OpenRouter anahtarı tanımlı değil. .env dosyasına EXPO_PUBLIC_OPENROUTER_API_KEY ekle.');
      return;
    }
    const userMessage: Message = {
      id: Date.now().toString() + '-user',
      text: inputText.trim(),
      sender: 'user',
      timestamp: Date.now(),
    };

    const updatedChats = { ...chats };
    const currentChatSession = updatedChats[currentChatId];
    if (!currentChatSession) {
        console.error("Aktif sohbet oturumu bulunamadı!");
        Alert.alert("Hata", "Aktif sohbet oturumu bulunamadı. Lütfen yeni bir sohbet başlatın.");
        return;
    }
    currentChatSession.messages = [...currentChatSession.messages, userMessage];
    currentChatSession.lastModified = Date.now();

    const currentApiHistory = sanitizeApiHistory(currentChatSession.apiChatHistory);
    currentApiHistory.push({ role: 'user', parts: [{ text: userMessage.text }] });
    currentChatSession.apiChatHistory = currentApiHistory;

    setChats(updatedChats);
    setInputText('');
    setIsLoading(true);

    try {
      const requestBody = {
        model: OPENROUTER_MODEL,
        messages: buildOpenRouterMessages(currentApiHistory),
        temperature: 0.7,
        max_tokens: 2048,
      };

      const response = AI_CHAT_API_URL
        ? await fetchWithWorkerAuth(AI_CHAT_API_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(requestBody),
        })
        : await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${OPENROUTER_API_KEY}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://recto.app',
            'X-Title': "Ahmet's App",
          },
          body: JSON.stringify(requestBody),
        });

      const payload = await response.json();
      if (!response.ok) {
        const apiErrorMessage =
          (payload as { error?: { message?: string } })?.error?.message || `İstek başarısız (${response.status})`;
        throw new Error(`[${response.status}] ${apiErrorMessage}`);
      }
      const workerContent = typeof (payload as { content?: unknown })?.content === 'string'
        ? String((payload as { content?: unknown }).content).trim()
        : '';
      const geminiResponseText = workerContent || extractResponseText(payload);
      if (!geminiResponseText) {
        throw new Error('Model yanıtı boş döndü.');
      }

      const geminiMessage: Message = {
        id: Date.now().toString() + '-gemini',
        text: geminiResponseText,
        sender: 'gemini',
        timestamp: Date.now(),
      };

      currentChatSession.messages = [...currentChatSession.messages, geminiMessage];
      currentApiHistory.push({ role: 'model', parts: [{ text: geminiMessage.text }] });
      currentChatSession.apiChatHistory = currentApiHistory;
      currentChatSession.lastModified = Date.now();

      const newChatNameCandidate = geminiResponseText.substring(0, 30) + (geminiResponseText.length > 30 ? "..." : "");
      if (newChatNameCandidate.trim()) { // Koşul güncellendi: Artık sadece geçerli bir aday olup olmadığına bakılıyor.
        currentChatSession.name = newChatNameCandidate.trim();
      }
      setChats({ ...updatedChats });

    } catch (error: any) {
      console.error('OpenRouter API hatası:', error);
      Alert.alert('API Hatası', getAiErrorMessage(error));
    } finally {
      setIsLoading(false);
    }
  };

  const startNewChat = (openSidebarAfter = true) => {
    const newChatId = `chat-${Date.now()}`;
    const newChat: ChatSession = {
      id: newChatId,
      name: "Yeni Sohbet",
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
    setCurrentChatId(chatId);
    setIsSidebarVisible(false);
  };

  const copyToClipboard = async (text: string) => {
    await Clipboard.setStringAsync(text);
    Alert.alert(tx('Kopyalandı', 'Copied'), tx('Mesaj panoya kopyalandı.', 'Message copied to clipboard.'));
  };

  const handleDeleteChat = (chatIdToDelete: string) => {
    Alert.alert(
      tx("Sohbeti Sil", "Delete Chat"),
      `"${chats[chatIdToDelete]?.name || tx('Bu sohbet', 'This chat')}" ${tx('silinecek. Emin misiniz?', 'will be deleted. Are you sure?')}`,
      [
        { text: tx("İptal", "Cancel"), style: "cancel" },
        {
          text: tx("Sil", "Delete"),
          style: "destructive",
          onPress: () => {
            const updatedChats = { ...chats };
            delete updatedChats[chatIdToDelete];
            setChats(updatedChats);

            if (currentChatId === chatIdToDelete) {
              const remainingChatIds = Object.keys(updatedChats).sort((a, b) => updatedChats[b].lastModified - updatedChats[a].lastModified);
              if (remainingChatIds.length > 0) {
                setCurrentChatId(remainingChatIds[0]);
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
        timestamp: item.timestamp.toString(), // Tarihi string olarak gönder
      }
    });
  };

  const renderMessageItem = ({ item }: { item: Message }) => (
    <Menu>
      <MenuTrigger>
        <View style={[
          item.sender === 'user' ? styles.messageBubble : { marginBottom: styles.messageBubble.marginBottom, padding: styles.messageBubble.padding },
          item.sender === 'user' ? styles.userMessage : styles.geminiMessage
        ]}>
          {item.sender === 'gemini' ? (
            <Markdown rules={customMarkdownRules} style={markdownStylesWithImage}>{item.text}</Markdown>
          ) : (
            <Text style={styles.messageText} selectable={true} selectionColor="#007AFF50">
              {item.text}
            </Text>
          )}
          <Text style={styles.messageTimestamp}>
            {new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </Text>
        </View>
      </MenuTrigger>
      <MenuOptions
        customStyles={{
          optionsContainer: {
            backgroundColor: '#2C2C2E',
            borderRadius: 8,
            padding: 5,
          },
        }}
      >
        <MenuOption onSelect={() => copyToClipboard(item.text)} style={styles.menuOption}>
          <Text style={styles.menuOptionText}>Tamamını Kopyala</Text>
          <Ionicons name="copy-outline" size={20} color="#FFFFFF" style={styles.menuIcon} />
        </MenuOption>
        <MenuOption onSelect={() => handleSelectTextAction(item)} style={styles.menuOption}>
          <Text style={styles.menuOptionText}>Metin Seç</Text>
           <Ionicons name="text-outline" size={20} color="#FFFFFF" style={styles.menuIcon} />
        </MenuOption>
      </MenuOptions>
    </Menu>
  );


  const sortedChatsForSidebar = useMemo(() => {
    return Object.values(chats).sort((a, b) => b.lastModified - a.lastModified);
  }, [chats]);
  const reversedMessages = useMemo(() => [...currentMessages].reverse(), [currentMessages]);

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
            style={styles.headerIconContainer}
            icon={<Ionicons name="menu-outline" size={28} color="#FFFFFF" />}
          />
          <Text style={styles.headerTitle} numberOfLines={1} ellipsizeMode="tail">
            {currentChatId && chats[currentChatId] ? chats[currentChatId].name : 'AhmetGPT'}
          </Text>
          <View style={styles.headerIconContainer} />
        </View>

        <FlatList
          data={reversedMessages}
          renderItem={renderMessageItem}
          keyExtractor={item => item.id}
          style={styles.messageList}
          contentContainerStyle={styles.messageListContent}
          inverted
        />

        {isLoading && <ActivityIndicator size="small" color="#007AFF" style={styles.loadingIndicator} />}

        <View style={styles.inputContainer}>
          <TextInput
            style={styles.textInput}
            value={inputText}
            onChangeText={setInputText}
            placeholder={tx("Mesajınızı yazın...", "Type your message...")}
            placeholderTextColor="#8E8E93"
            multiline
          />
          <AppIconButton
            onPress={handleSendMessage}
            style={styles.sendButton}
            disabled={isLoading || !inputText.trim()}
            icon={<Ionicons name="send-outline" size={24} color={isLoading || !inputText.trim() ? "#8E8E93" : "#007AFF"} />}
          />
        </View>
      </KeyboardAvoidingView>

      <Modal
        animationType="slide"
        transparent={true}
        visible={isSidebarVisible}
        onRequestClose={() => setIsSidebarVisible(false)}
      >
        <TouchableWithoutFeedback onPress={() => setIsSidebarVisible(false)}>
          <View style={styles.sidebarOverlay}>
            <TouchableWithoutFeedback onPress={() => { /* Sidebar içeriğine tıklanınca kapanmasın */ }}>
              <View style={styles.sidebar}>
                <Text style={styles.sidebarTitle}>{tx('Sohbetler', 'Chats')}</Text>
                <TouchableOpacity style={styles.newChatButtonSidebar} onPress={() => startNewChat()}>
                  <Ionicons name="add-circle-outline" size={22} color="#FFFFFF" />
                  <Text style={styles.newChatButtonText}>{tx('Yeni Sohbet Başlat', 'Start New Chat')}</Text>
                </TouchableOpacity>
                <FlatList
                  data={sortedChatsForSidebar}
                  keyExtractor={item => item.id}
                  renderItem={({ item }) => (
                    <View style={styles.sidebarChatItemOuter}>
                      <TouchableOpacity
                        style={[
                          styles.sidebarChatItem,
                          item.id === currentChatId && styles.sidebarActiveChatItem
                        ]}
                        onPress={() => selectChat(item.id)}
                      >
                        <Text style={styles.sidebarChatItemText} numberOfLines={1}>{item.name}</Text>
                        <Text style={styles.sidebarChatTimestamp}>
                          {new Date(item.lastModified).toLocaleDateString([], { day: '2-digit', month: '2-digit' })}
                        </Text>
                      </TouchableOpacity>
                      <AppIconButton
                        onPress={() => handleDeleteChat(item.id)}
                        style={styles.chatActionIcon}
                        icon={<Ionicons name="trash-outline" size={20} color="#FF6B6B" />}
                      />
                    </View>
                  )}
                />
              </View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>

    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  flexGrow: {
    flex: 1,
  },
  headerContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 12,
    paddingTop: Platform.OS === 'android' ? Constants.statusBarHeight + 5 : 10,
    backgroundColor: '#1C1C1E',
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#FFFFFF',
    textAlign: 'center',
    flex: 1,
    marginHorizontal: 10,
  },
  headerIconContainer: {
    padding: 0,
    minWidth: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  messageList: {
    flex: 1,
    paddingHorizontal: 10,
  },
  messageListContent: {
    paddingVertical: 10,
  },
  messageBubble: {
    padding: 10,
    borderRadius: 15,
    marginBottom: 10,
  },
  userMessage: {
    backgroundColor: '#007AFF',
    alignSelf: 'flex-end',
    borderBottomRightRadius: 5,
  },
  geminiMessage: {
    alignSelf: 'flex-start',
  },
  messageText: {
    color: '#FFFFFF',
    fontSize: 16,
  },
  messageTimestamp: {
    color: '#E5E5EA',
    fontSize: 10,
    alignSelf: 'flex-end',
    marginTop: 4,
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    padding: 10,
    borderTopWidth: 1,
    borderTopColor: '#3A3A3C',
    backgroundColor: '#1C1C1E',
  },
  textInput: {
    flex: 1,
    minHeight: 40,
    maxHeight: 120,
    backgroundColor: '#2C2C2E',
    borderRadius: 20,
    paddingHorizontal: 15,
    paddingVertical: 10,
    color: '#FFFFFF',
    fontSize: 16,
    marginRight: 10,
  },
  sendButton: {
    padding: 0,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingIndicator: {
    marginVertical: 10,
  },
  sidebarOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-start',
    flexDirection: 'row',
  },
  sidebar: {
    width: '80%',
    maxWidth: 300,
    height: '100%',
    backgroundColor: '#1C1C1E',
    paddingTop: Platform.OS === 'ios' ? 50 : 20,
    paddingHorizontal: 15,
    paddingBottom: 20,
  },
  sidebarTitle: {
    fontSize: 22,
    fontWeight: 'bold',
    color: '#FFFFFF',
    marginBottom: 20,
  },
  newChatButtonSidebar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#007AFF',
    paddingVertical: 12,
    paddingHorizontal: 15,
    borderRadius: 8,
    marginBottom: 15,
  },
  newChatButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    marginLeft: 10,
  },
  sidebarChatItemOuter: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#303032',
  },
  sidebarChatItem: {
    paddingVertical: 16,
    paddingLeft: 5,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    flex: 1,
  },
  sidebarActiveChatItem: {
    backgroundColor: '#2C2C2E',
    borderRadius: 5,
    paddingHorizontal: 10,
    marginHorizontal: -5,
  },
  sidebarChatItemText: {
    color: '#FFFFFF',
    fontSize: 16,
    flex: 1,
    marginRight: 10,
  },
  sidebarChatTimestamp: {
    color: '#8E8E93',
    fontSize: 12,
  },
  chatActionIcon: {
    padding: 0,
    marginLeft: 8,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  renameModalView: {
    width: '85%',
    backgroundColor: '#2C2C2E',
    borderRadius: 14,
    padding: 20,
    alignItems: 'stretch',
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 5,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: 'bold',
    color: '#FFFFFF',
    marginBottom: 20,
    textAlign: 'center',
  },
  renameInput: {
    backgroundColor: '#3A3A3C',
    color: '#FFFFFF',
    paddingHorizontal: 15,
    paddingVertical: 12,
    borderRadius: 8,
    fontSize: 16,
    marginBottom: 25,
  },
  modalButtonContainer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  modalButton: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalButtonCancel: {
    backgroundColor: '#555555',
    marginRight: 10,
  },
  modalButtonSave: {
    backgroundColor: '#007AFF',
  },
  modalButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '500',
  },
  // Menü stilleri
  menuOption: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 15,
  },
  menuOptionText: {
    color: '#FFFFFF',
    fontSize: 16,
    flex: 1,
  },
  menuIcon: {
    marginLeft: 10,
  },
});

const markdownStyles = StyleSheet.create({
  text: { color: '#FFFFFF', fontSize: 16, /* selectable: true // Markdown içindeki Text'e bu prop'u iletmek zor olabilir */ },
  strong: { fontWeight: 'bold' },
  em: { fontStyle: 'italic' },
  heading1: { fontSize: 24, fontWeight: 'bold', color: '#FFFFFF', marginTop: 10, marginBottom: 5 },
  heading2: { fontSize: 20, fontWeight: 'bold', color: '#FFFFFF', marginTop: 8, marginBottom: 4 },
  bullet_list_icon: { color: '#FFFFFF', marginRight: 5, fontSize: 18, lineHeight: 24 },
  ordered_list_icon: { color: '#FFFFFF', marginRight: 5, fontSize: 16, lineHeight: 24 },
  code_block: { backgroundColor: '#2C2C2E', padding: 10, borderRadius: 5, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', color: '#E0E0E0', fontSize: 14, marginVertical: 5 },
  fence: { backgroundColor: '#2C2C2E', padding: 10, borderRadius: 5, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', color: '#E0E0E0', fontSize: 14, marginVertical: 5 },
  link: { color: '#00AFFF', textDecorationLine: 'underline' },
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

    if (typeof src !== 'string' || !src) {
      console.warn('Markdown image rule: src attribute is missing or not a string.', node.attributes);
      return null; // src yoksa veya string değilse, resim render etme
    }

    return (
      <Image
        key={node.key} // Anahtarı doğrudan iletiyoruz
        // @ts-ignore ruleStyles.image potansiyel olarak tanımsız olabilir, ancak kütüphane bunu yönetmeli
        style={[markdownStylesWithImage.image, ruleStyles.image, { resizeMode: 'contain' }]} // markdownStylesWithImage.image kullanıldı
        source={{ uri: src }}
        accessibilityLabel={alt || title || 'markdown image'}
      />
    );
  },
};
