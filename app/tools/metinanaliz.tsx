import { useLanguage } from '@/context/LanguageContext';
import { getStorageItem, setStorageItem } from '@/utils/storage';
import React, { useEffect, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

// Bu, senin metinanalizindex.html dosyanın React Native versiyonu

export default function MetinAnalizScreen() {
  const { tx } = useLanguage();
  const METIN_ANALIZ_TEXT_KEY = '@MetinAnaliz:text';
  const [text, setText] = useState('');
  const hasLoadedRef = useRef(false);

  useEffect(() => {
    const loadSavedText = async () => {
      try {
        const savedText = await getStorageItem(METIN_ANALIZ_TEXT_KEY);
        if (savedText !== null) {
          setText(savedText);
        }
      } catch (error) {
        console.error('Metin analizi verisi yüklenirken hata:', error);
      } finally {
        hasLoadedRef.current = true;
      }
    };

    loadSavedText();
  }, []);

  useEffect(() => {
    if (!hasLoadedRef.current) return;
    const saveText = async () => {
      try {
        await setStorageItem(METIN_ANALIZ_TEXT_KEY, text);
      } catch (error) {
        console.error('Metin analizi verisi kaydedilirken hata:', error);
      }
    };
    saveText();
  }, [text]);

  const updateStats = (inputText: string) => {
    setText(inputText);
  };

  const handleBulkDelete = () => {
    if (!text.trim()) {
      return;
    }
    Alert.alert(tx('Metni Temizle', 'Clear Text'), tx('Tüm metni silmek istiyor musun?', 'Do you want to clear all text?'), [
      { text: tx('Vazgeç', 'Cancel'), style: 'cancel' },
      { text: tx('Sil', 'Delete'), style: 'destructive', onPress: () => setText('') },
    ]);
  };

  const charCount = text.length;
  const wordCount = text.trim().split(/\s+/).filter(word => word).length;
  const charCountNoSpaces = text.replace(/\s/g, '').length;
  const paragraphCount = text.trim().split(/\n+/).filter(p => p).length;

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView contentContainerStyle={styles.inner}>
        <Text style={styles.header}>{tx('Metin Analizi', 'Text Analysis')}</Text>
        <TextInput
          style={styles.textArea}
          placeholder={tx('Metninizi buraya yazınız...', 'Type your text here...')}
          placeholderTextColor="#888"
          multiline={true}
          value={text}
          onChangeText={updateStats}
        />
        <TouchableOpacity style={styles.clearButton} onPress={handleBulkDelete}>
          <Text style={styles.clearButtonText}>{tx('Toplu Sil', 'Clear All')}</Text>
        </TouchableOpacity>
        <View style={styles.statsContainer}>
          <View style={styles.statBox}>
            <Text style={styles.statValue}>{charCount}</Text>
            <Text style={styles.statLabel}>{tx('Karakter Sayısı', 'Character Count')}</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statValue}>{wordCount}</Text>
            <Text style={styles.statLabel}>{tx('Sözcük Sayısı', 'Word Count')}</Text>
          </View>
          <View style={styles.statBox}>
            <Text style={styles.statValue}>{charCountNoSpaces}</Text>
            <Text style={styles.statLabel}>{tx('Boşluksuz Karakter', 'Chars (No Spaces)')}</Text>
          </View>
           <View style={styles.statBox}>
            <Text style={styles.statValue}>{paragraphCount}</Text>
            <Text style={styles.statLabel}>{tx('Paragraf Sayısı', 'Paragraph Count')}</Text>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  inner: {
    padding: 24,
  },
  header: {
    fontSize: 28,
    fontWeight: 'bold',
    color: '#FFFFFF',
    textAlign: 'center',
    marginBottom: 20,
    marginTop: 20,
  },
  textArea: {
    height: 200,
    backgroundColor: '#1C1C1E',
    color: '#FFFFFF',
    paddingHorizontal: 15,
    paddingTop: 15,
    borderRadius: 10,
    fontSize: 16,
    textAlignVertical: 'top',
  },
  statsContainer: {
    marginTop: 30,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
  },
  clearButton: {
    marginTop: 12,
    backgroundColor: '#5a1f1f',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  clearButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  statBox: {
    backgroundColor: '#1C1C1E',
    borderRadius: 10,
    padding: 20,
    width: '48%', // İki sütunlu yapı için
    alignItems: 'center',
    marginBottom: 15,
  },
  statValue: {
    fontSize: 24,
    fontWeight: 'bold',
    color: '#007AFF', // Mavi renk ile vurgu
  },
  statLabel: {
    fontSize: 14,
    color: '#999',
    marginTop: 5,
  },
});
