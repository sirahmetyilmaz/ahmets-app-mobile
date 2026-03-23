import { Stack, useLocalSearchParams } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function MessageDetailScreen() {
  // Get parameters passed from the previous screen
  const params = useLocalSearchParams();
  const messageText = params.text as string | undefined;
  const sender = params.sender as string | undefined;
  const timestamp = params.timestamp ? parseInt(params.timestamp as string, 10) : undefined;

  const [editableMessageText, setEditableMessageText] = useState(messageText || '');

  useEffect(() => {
    setEditableMessageText(messageText || '');
  }, [messageText]);

  const formattedTimestamp = timestamp ? new Date(timestamp).toLocaleString('tr-TR') : 'Bilinmiyor';
  const senderLabel = sender === 'user' ? 'Siz' : sender === 'gemini' ? 'AhmetGPT' : 'Bilinmiyor';

  return (
    <SafeAreaView style={styles.container}>
      <Stack.Screen options={{ title: 'Mesaj Detayı' }} />
      <View style={styles.inner}>
        <View style={styles.headerInfo}>
          <Text style={styles.senderText}>Gönderen: {senderLabel}</Text>
          {timestamp && <Text style={styles.timestampText}>Zaman: {formattedTimestamp}</Text>}
        </View>
        <View style={styles.textContainer}>
          <TextInput
            style={styles.messageTextInput}
            value={editableMessageText}
            onChangeText={setEditableMessageText}
            multiline
            editable={true} // Make it editable
            selectionColor="#007AFF50" // Selection color
          />
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  inner: {
    flex: 1,
    padding: 16,
  },
  headerInfo: {
    marginBottom: 15,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#3A3A3C',
  },
  senderText: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#FFFFFF',
    marginBottom: 5,
  },
  timestampText: {
    fontSize: 14,
    color: '#8E8E93',
  },
  textContainer: {
    flex: 1,
    backgroundColor: '#1C1C1E',
    borderRadius: 8,
    padding: 10,
  },
  messageTextInput: {
    flex: 1, // Allow TextInput to expand
    color: '#FFFFFF',
    fontSize: 16,
    textAlignVertical: 'top', // Start text from the top
  },
});
