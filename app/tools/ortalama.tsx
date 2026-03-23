import { useLanguage } from '@/context/LanguageContext';
import { getStorageItem, setStorageItem } from '@/utils/storage';
import { Ionicons } from '@expo/vector-icons'; // Ayarlar ikonu için
import React, { useEffect, useState } from 'react';
import {
    Alert,
    Button,
    Keyboard,
    Modal,
    ScrollView,
    StyleSheet, Text,
    TextInput,
    TouchableOpacity,
    TouchableWithoutFeedback,
    View
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function OrtalamaHesaplamaScreen() {
  const { tx } = useLanguage();
  // State değerleri
  const [vize, setVize] = useState('');
  const [final, setFinal] = useState('');
  const [vizeYuzde, setVizeYuzde] = useState('40'); // Varsayılan vize yüzdesi
  const [finalYuzde, setFinalYuzde] = useState('60'); // Varsayılan final yüzdesi
  const [sonuc, setSonuc] = useState('');

  // Ayarlar için state'ler
  const [modalVisible, setModalVisible] = useState(false);
  const [passingAverageConfig, setPassingAverageConfig] = useState('60'); // Varsayılan geçme ortalaması
  const [minFinalGradeConfig, setMinFinalGradeConfig] = useState('50'); // Varsayılan min final notu

  // Modal içindeki geçici state'ler
  const [tempVizeYuzde, setTempVizeYuzde] = useState(vizeYuzde);
  const [tempFinalYuzde, setTempFinalYuzde] = useState(finalYuzde);
  const [tempPassingAverage, setTempPassingAverage] = useState(passingAverageConfig);
  const [tempMinFinalGrade, setTempMinFinalGrade] = useState(minFinalGradeConfig);

  // Ayarları yükleme ve kaydetme anahtarları
  const VİZE_YUZDE_KEY = '@OrtalamaApp:vizeYuzde';
  const FİNAL_YUZDE_KEY = '@OrtalamaApp:finalYuzde';
  const PASSING_AVERAGE_KEY = '@OrtalamaApp:passingAverage';
  const MIN_FİNAL_GRADE_KEY = '@OrtalamaApp:minFinalGrade';

  // Uygulama yüklendiğinde ayarları AsyncStorage'dan çek
  useEffect(() => {
    const loadSettings = async () => {
      try {
        const savedVizeYuzde = await getStorageItem(VİZE_YUZDE_KEY);
        const savedFinalYuzde = await getStorageItem(FİNAL_YUZDE_KEY);
        const savedPassingAverage = await getStorageItem(PASSING_AVERAGE_KEY);
        const savedMinFinalGrade = await getStorageItem(MIN_FİNAL_GRADE_KEY);

        if (savedVizeYuzde !== null) setVizeYuzde(savedVizeYuzde);
        if (savedFinalYuzde !== null) setFinalYuzde(savedFinalYuzde);
        if (savedPassingAverage !== null) setPassingAverageConfig(savedPassingAverage);
        if (savedMinFinalGrade !== null) setMinFinalGradeConfig(savedMinFinalGrade);

        // Modal için geçici state'leri de güncelle (ilk açılışta senkronize olsunlar)
        if (savedVizeYuzde !== null) setTempVizeYuzde(savedVizeYuzde);
        if (savedFinalYuzde !== null) setTempFinalYuzde(savedFinalYuzde);
        if (savedPassingAverage !== null) setTempPassingAverage(savedPassingAverage);
        if (savedMinFinalGrade !== null) setTempMinFinalGrade(savedMinFinalGrade);

      } catch (e) {
        console.error('Ayarları yüklerken hata oluştu:', e);
        Alert.alert("Hata", "Ayarlar yüklenirken bir sorun oluştu.");
      }
    };

    loadSettings();
  }, []);

  // Girdi değiştiğinde sonucu sıfırlamak için yardımcı fonksiyon
  const resetSonucOnInputChange = () => {
    if (sonuc !== '') {
      setSonuc('');
    }
  };

  const handleVizeChange = (text: string) => {
    setVize(text);
    resetSonucOnInputChange();
  };

  const handleFinalChange = (text: string) => {
    setFinal(text);
    resetSonucOnInputChange();
  };

  const openSettingsModal = () => {
    // Modalı açarken, geçici state'leri mevcut ana state'lerle senkronize et
    setTempVizeYuzde(vizeYuzde);
    setTempFinalYuzde(finalYuzde);
    setTempPassingAverage(passingAverageConfig);
    setTempMinFinalGrade(minFinalGradeConfig);
    setModalVisible(true);
  };

  const handleSaveSettings = async () => {
    const numTempVizeYuzde = parseFloat(tempVizeYuzde);
    const numTempFinalYuzde = parseFloat(tempFinalYuzde);
    const numTempPassingAverage = parseFloat(tempPassingAverage);
    const numTempMinFinalGrade = parseFloat(tempMinFinalGrade);

    if (isNaN(numTempVizeYuzde) || isNaN(numTempFinalYuzde) || numTempVizeYuzde < 0 || numTempFinalYuzde < 0) {
      Alert.alert("Ayar Hatası", "Vize ve Final ağırlık yüzdeleri geçerli sayılar olmalıdır (0'dan küçük olamazlar).");
      return;
    }
    if (isNaN(numTempPassingAverage) || numTempPassingAverage < 0 || numTempPassingAverage > 100) {
      Alert.alert("Ayar Hatası", "Minimum geçme ortalaması 0 ile 100 arasında bir sayı olmalıdır.");
      return;
    }
    // Minimum final notu boş bırakılabilir. Boş değilse 0-100 arasında olmalı.
    if (tempMinFinalGrade.trim() !== '' && (isNaN(numTempMinFinalGrade) || numTempMinFinalGrade < 0 || numTempMinFinalGrade > 100)) {
      Alert.alert("Ayar Hatası", "Minimum final notu boş bırakılabilir veya 0 ile 100 arasında bir sayı olmalıdır.");
      return;
    }

    try {
      await setStorageItem(VİZE_YUZDE_KEY, tempVizeYuzde);
      await setStorageItem(FİNAL_YUZDE_KEY, tempFinalYuzde);
      await setStorageItem(PASSING_AVERAGE_KEY, tempPassingAverage);
      await setStorageItem(MIN_FİNAL_GRADE_KEY, tempMinFinalGrade.trim());

      setVizeYuzde(tempVizeYuzde);
      setFinalYuzde(tempFinalYuzde);
      setPassingAverageConfig(tempPassingAverage);
      setMinFinalGradeConfig(tempMinFinalGrade.trim());
      setSonuc('');
      setModalVisible(false);
      Alert.alert("Başarılı", "Ayarlar kaydedildi!");
    } catch (e) {
      console.error('Ayarları kaydederken hata oluştu:', e);
      Alert.alert("Hata", "Ayarlar kaydedilirken bir sorun oluştu.");
    }
  };

  const hesapla = () => {
    Keyboard.dismiss();

    const vizeYuzdeNumRaw = parseFloat(vizeYuzde); // Ana state'den oku
    const finalYuzdeNumRaw = parseFloat(finalYuzde); // Ana state'den oku

    if (isNaN(vizeYuzdeNumRaw) || isNaN(finalYuzdeNumRaw) || vizeYuzdeNumRaw < 0 || finalYuzdeNumRaw < 0) {
      Alert.alert("Hata", "Vize ve Final ağırlık yüzdeleri ayarlarda geçersiz. Lütfen ayarlar üzerinden kontrol edin.");
      setSonuc(''); // Hata durumunda önceki sonucu temizle
      return;
    }

    const currentMinPassingAverage = parseFloat(passingAverageConfig);
    
    const parsedMinFinalGradeFromConfig = parseFloat(minFinalGradeConfig);
    const useMinFinalGradeConstraint = minFinalGradeConfig.trim() !== '' && !isNaN(parsedMinFinalGradeFromConfig);
    const currentMinFinalGradeToPass = useMinFinalGradeConstraint ? parsedMinFinalGradeFromConfig : 0;

    if (isNaN(currentMinPassingAverage) || currentMinPassingAverage < 0 || currentMinPassingAverage > 100) {
      Alert.alert("Hata", "Ayarlarda geçersiz geçme ortalaması tanımlı. Lütfen ayarlar üzerinden kontrol edin.");
      setSonuc('');
      return;
    }
    if (minFinalGradeConfig.trim() !== '' && (isNaN(parsedMinFinalGradeFromConfig) || parsedMinFinalGradeFromConfig < 0 || parsedMinFinalGradeFromConfig > 100)) {
      Alert.alert("Hata", "Ayarlarda geçersiz minimum final notu tanımlı. Lütfen ayarlar üzerinden kontrol edin.");
      setSonuc('');
      return;
    }
    const vizeAgirlik = vizeYuzdeNumRaw / 100;
    const finalAgirlik = finalYuzdeNumRaw / 100;

    const vizeNotuStr = vize.trim();
    const finalNotuStr = final.trim();

    const vizeNotu = parseFloat(vizeNotuStr);
    const finalNotu = parseFloat(finalNotuStr);

    // Boş değilse bireysel not girişlerini doğrula
    if (vizeNotuStr !== '' && (isNaN(vizeNotu) || vizeNotu < 0 || vizeNotu > 100)) {
      Alert.alert("Hata", "Vize notu 0 ile 100 arasında geçerli bir sayı olmalıdır.");
      setSonuc('');
      return;
    }
    if (finalNotuStr !== '' && (isNaN(finalNotu) || finalNotu < 0 || finalNotu > 100)) {
      Alert.alert("Hata", "Final notu 0 ile 100 arasında geçerli bir sayı olmalıdır.");
      setSonuc('');
      return;
    }

    if (vizeNotuStr !== '' && finalNotuStr !== '') {
      // Senaryo 1: Hem vize hem de final girilmiş
      const ortalama = (vizeNotu * vizeAgirlik) + (finalNotu * finalAgirlik);
      let durum = "";

      if (ortalama >= currentMinPassingAverage) {
        if (useMinFinalGradeConstraint && finalNotu < currentMinFinalGradeToPass) {
          durum = `FİNAL NOTUNUZ ${currentMinFinalGradeToPass}'DEN KÜÇÜK OLDUĞU İÇİN KALDINIZ 😔`;
        } else {
          durum = "GEÇTİNİZ 🎉";
        }
      } else { // ortalama < currentMinPassingAverage
        if (useMinFinalGradeConstraint && finalNotu < currentMinFinalGradeToPass) {
          durum = `ORTALAMANIZ ${currentMinPassingAverage}'DAN KÜÇÜK VE FİNAL NOTUNUZ ${currentMinFinalGradeToPass}'DEN KÜÇÜK OLDUĞU İÇİN KALDINIZ 😔`;
        } else {
          durum = `ORTALAMANIZ ${currentMinPassingAverage}'DAN KÜÇÜK OLDUĞU İÇİN KALDINIZ 😔`;
        }
      }
      setSonuc(`Ortalamanız: ${ortalama.toFixed(2)}\nDurum: ${durum}`);

    } else if (vizeNotuStr !== '' && finalNotuStr === '') {
      // Senaryo 2: Sadece vize girilmiş, minimum final notunu hesapla
      if (finalAgirlik <= 0) { // finalAgirlik 0 ise bölme hatası olur
        Alert.alert("Hata", "Minimum final notunu hesaplamak için final ağırlığı 0'dan büyük olmalıdır.");
        setSonuc('');
        return;
      }

      // MIN_PASSING_AVERAGE için gereken final notu
      let minFinalGerekli = (currentMinPassingAverage - (vizeNotu * vizeAgirlik)) / finalAgirlik;
      if (useMinFinalGradeConstraint) {
        minFinalGerekli = Math.max(currentMinFinalGradeToPass, minFinalGerekli);
      }
      // Öğrencinin geçmesini sağlamak için 2 ondalık basamağa yukarı yuvarla
      minFinalGerekli = Math.ceil(minFinalGerekli * 100) / 100; 

      let passConditionMessage = `ortalama ${currentMinPassingAverage}`;
      if (useMinFinalGradeConstraint) {
          passConditionMessage += ` ve final en az ${currentMinFinalGradeToPass}`;
      }

      if (minFinalGerekli > 100) {
        const maxOrtalamaWith100Final = (vizeNotu * vizeAgirlik) + (100 * finalAgirlik);
        setSonuc(`Bu vize notuyla (${vizeNotu}) geçmek (${passConditionMessage}) mümkün değil.\nFinalden 100 alsanız bile ortalamanız ${maxOrtalamaWith100Final.toFixed(2)} olur.`);
      } else {
        setSonuc(`Geçmek için (${passConditionMessage}) almanız gereken minimum final notu: ${minFinalGerekli.toFixed(2)}`);
      }
    } else if (vizeNotuStr === '' && finalNotuStr !== '') {
      // Senaryo 3: Sadece final girilmiş
      Alert.alert("Hata", "Lütfen vize notunu da giriniz veya sadece vize notunu girerek gerekli final notunu hesaplayınız.");
      setSonuc('');
    } else { // Hem vize hem de final boş
      Alert.alert("Hata", "Lütfen hesaplama yapmak için en azından vize notunu ve ağırlıkları giriniz.");
      setSonuc('');
    }
  };

  return (
    <SafeAreaView style={styles.container}>
      <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
        <View style={styles.inner}>
          <Text style={styles.header}>{tx('Ortalama Hesaplama', 'Average Calculator')}</Text> 

          <View style={styles.settingsButtonContainer}>
            <TouchableOpacity style={styles.settingsButtonAction} onPress={openSettingsModal}>
              <Ionicons name="settings-outline" size={24} color="#007AFF" />
              <Text style={styles.settingsButtonText}> {tx('Geçme Kriterleri ve Ağırlıklar', 'Passing Criteria and Weights')}</Text>
            </TouchableOpacity>
          </View>

          <TextInput
            // @ts-ignore TODO: style array type issue
            style={styles.input}
            placeholder={tx('Vize Notu', 'Midterm Grade')}
            placeholderTextColor="#888"
            keyboardType="numeric"
            value={vize}
            onChangeText={handleVizeChange}
          />
          <TextInput
            // @ts-ignore TODO: style array type issue
            style={styles.input}
            placeholder={tx('Final Notu', 'Final Grade')}
            placeholderTextColor="#888"
            keyboardType="numeric"
            value={final}
            onChangeText={handleFinalChange}
          />

          <Button title={tx('HESAPLA', 'CALCULATE')} onPress={hesapla} color="#007AFF" />

          {sonuc ? (
            <Text style={styles.result}>{sonuc}</Text>
          ) : null}
        </View>
      </TouchableWithoutFeedback>

      <Modal
        animationType="slide"
        transparent={true}
        visible={modalVisible}
        onRequestClose={() => {
          setModalVisible(!modalVisible);
        }}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalView}>
            <ScrollView>
              <Text style={styles.modalTitle}>{tx('Ayarlar', 'Settings')}</Text>

              <Text style={styles.modalLabel}>{tx('Vize Yüzdesi (%):', 'Midterm Weight (%):')}</Text>
              <TextInput
                style={styles.modalInput}
                keyboardType="numeric"
                value={tempVizeYuzde}
                onChangeText={setTempVizeYuzde}
                placeholder={tx('Örn: 40', 'Ex: 40')}
                placeholderTextColor="#888"
              />
              <Text style={styles.modalLabel}>{tx('Final Yüzdesi (%):', 'Final Weight (%):')}</Text>
              <TextInput
                style={styles.modalInput}
                keyboardType="numeric"
                value={tempFinalYuzde}
                onChangeText={setTempFinalYuzde}
                placeholder={tx('Örn: 60', 'Ex: 60')}
                placeholderTextColor="#888"
              />
              <Text style={styles.modalLabel}>{tx('Minimum Geçme Ortalaması:', 'Minimum Passing Average:')}</Text>
              <TextInput
                style={styles.modalInput}
                keyboardType="numeric"
                value={tempPassingAverage}
                onChangeText={setTempPassingAverage}
                placeholder={tx('Örn: 60', 'Ex: 60')}
                placeholderTextColor="#888"
              />
              <Text style={styles.modalLabel}>{tx('Minimum Final Notu (Geçmek için):', 'Minimum Final Grade (to pass):')}</Text>
              <TextInput
                style={styles.modalInput}
                keyboardType="numeric"
                value={tempMinFinalGrade}
                onChangeText={setTempMinFinalGrade}
                placeholder={tx('Örn: 50', 'Ex: 50')}
                placeholderTextColor="#888"
              />
              <View style={styles.modalButtonContainer}>
                <Button title={tx('İptal', 'Cancel')} onPress={() => setModalVisible(false)} color="#ff3b30" />
                <Button title={tx('Kaydet', 'Save')} onPress={handleSaveSettings} color="#007AFF" />
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

// Stil tanımlamaları
const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000', // Tam siyah arkaplan
  },
  inner: {
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  settingsButtonContainer: { 
    alignItems: 'center', 
    marginBottom: 25, 
    marginTop: -10, // Başlığa biraz daha yakınlaştırmak için
  },
  settingsButtonAction: { 
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 20,
    backgroundColor: '#1C1C1E', // Inputlarla aynı arka plan
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#007AFF', // Buton rengiyle uyumlu çerçeve
  },
  settingsButtonText: {
    color: '#007AFF', 
    marginLeft: 10,
    fontSize: 16,
    fontWeight: '500',
  },
  welcomeTitle: {
    fontSize: 32, // Ana başlık için boyutu artırdık
    fontWeight: 'bold',
    color: '#FFFFFF',
    textAlign: 'center',
    marginBottom: 30, // Ayarlar butonuyla arasına biraz daha boşluk
  },
  header: {
    fontSize: 32, // Ana başlık olarak güncellendi
    fontWeight: 'bold', // Kalın yapıldı
    color: '#FFFFFF', // Tam beyaz renk
    textAlign: 'center',
    marginBottom: 40,
  },
  label: {
    fontSize: 16,
    color: '#999',
    marginBottom: 8,
    alignSelf: 'flex-start', // Etiketi sola yasla
  },
  input: {
    height: 50,
    backgroundColor: '#1C1C1E', // Koyu gri input alanı
    color: '#FFFFFF',
    paddingHorizontal: 15,
    borderRadius: 10,
    fontSize: 16,
    marginBottom: 20,
  },
  result: {
    marginTop: 30,
    fontSize: 18,
    textAlign: 'center',
    color: '#FFFFFF',
    lineHeight: 28,
  },
  // Modal Styles
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.6)', // Yarı saydam arka plan
  },
  modalView: {
    margin: 20,
    backgroundColor: '#1C1C1E', // Koyu tema modal arkaplanı
    borderRadius: 20,
    padding: 25,
    alignItems: 'stretch', // İçerik genişlesin
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 5,
    width: '90%', // Ekran genişliğinin %90'ı
    maxHeight: '80%', // Maksimum yükseklik, ScrollView için önemli
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: 'bold',
    color: '#FFFFFF',
    marginBottom: 20,
    textAlign: 'center',
  },
  modalLabel: {
    fontSize: 16,
    color: '#bbb', // Biraz daha açık gri
    marginBottom: 8,
    marginTop: 10,
  },
  modalInput: {
    height: 50,
    backgroundColor: '#2C2C2E', // Input için biraz daha açık koyu gri
    color: '#FFFFFF',
    paddingHorizontal: 15,
    borderRadius: 10,
    fontSize: 16,
    marginBottom: 15,
  },
  modalButtonContainer: {
    flexDirection: 'row',
    justifyContent: 'space-around', // Butonları aralıklı yap
    marginTop: 20,
  },
});
