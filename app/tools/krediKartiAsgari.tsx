import { useLanguage } from '@/context/LanguageContext';
import React, { useState } from 'react';
import {
    Alert,
    Button,
    Keyboard,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableWithoutFeedback,
    View
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

export default function KrediKartiAsgariScreen() {
    const { tx } = useLanguage();
    const [donemBorcu, setDonemBorcu] = useState('');
    const [kartLimiti, setKartLimiti] = useState('');
    const [asgariOdeme, setAsgariOdeme] = useState<string | null>(null);

    const handleHesapla = () => {
        Keyboard.dismiss();
        const borc = parseFloat(donemBorcu);
        const limit = parseFloat(kartLimiti);

        if (!isNaN(borc) && !isNaN(limit) && limit < borc) {
            Alert.alert(tx('Hata', 'Error'), tx('Kart limiti, dönem borcundan az olamaz.', 'Card limit cannot be less than statement balance.'));
            setAsgariOdeme(null);
            return;
        }
        if (!isNaN(limit) && limit > 999999) {
            Alert.alert(tx('Hata', 'Error'), tx('Kart limiti 999.999 TL\'den fazla olamaz.', 'Card limit cannot exceed 999,999 TL.'));
            setAsgariOdeme(null);
            return;
        }
        if (isNaN(borc) || borc <= 0) {
            Alert.alert(tx('Hata', 'Error'), tx('Lütfen geçerli bir dönem borcu giriniz.', 'Please enter a valid statement balance.'));
            setAsgariOdeme(null);
            return;
        }
        if (isNaN(limit) || limit <= 0) {
            Alert.alert(tx('Hata', 'Error'), tx('Lütfen geçerli bir kart limiti giriniz.', 'Please enter a valid card limit.'));
            setAsgariOdeme(null);
            return;
        }

        let hesaplananAsgari;

        if (limit <= 50000) {
            hesaplananAsgari = borc * 0.20;
        } else { // limit > 50000
            hesaplananAsgari = borc * 0.40;
        }
        // Eğer hesaplanan asgari ödeme, dönem borcundan fazlaysa, asgari ödeme dönem borcu kadardır.
        if (hesaplananAsgari > borc) {
            hesaplananAsgari = borc;
        }

        // Asgari ödeme tutarı çok küçükse (örneğin 1 TL'den az), borcun tamamı olabilir veya banka politikasına göre değişir.
        // HangiKredi'de belirli bir alt limit belirtilmemiş, bu yüzden bu adımı atlıyoruz.
        // Genelde 50 TL gibi bir alt sınır olabilir.

        setAsgariOdeme(`₺${hesaplananAsgari.toFixed(2)}`);
    };

    const handleTemizle = () => {
        setDonemBorcu('');
        setKartLimiti('');
        setAsgariOdeme(null);
        Keyboard.dismiss();
    };

    return (
        <SafeAreaView style={styles.container}>
            <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
                <ScrollView contentContainerStyle={styles.inner}>
                    <Text style={styles.header}>{tx('Kredi Kartı Asgari Ödeme Hesaplama', 'Minimum Credit Card Payment')}</Text>

                    <Text style={styles.label}>{tx('Dönem Borcu (TL):', 'Statement Balance (TL):')}</Text>
                    <TextInput
                        style={styles.input}
                        placeholder={tx('Örn: 15000', 'Ex: 15000')}
                        placeholderTextColor="#888"
                        keyboardType="numeric"
                        value={donemBorcu}
                        onChangeText={setDonemBorcu}
                    />

                    <Text style={styles.label}>{tx('Kart Limiti (TL):', 'Card Limit (TL):')}</Text>
                    <TextInput
                        style={styles.input}
                        placeholder={tx('Örn: 20000', 'Ex: 20000')}
                        placeholderTextColor="#888"
                        keyboardType="numeric"
                        value={kartLimiti}
                        onChangeText={setKartLimiti}
                    />

                    <View style={styles.buttonContainer}>
                        <Button title={tx('Temizle', 'Clear')} onPress={handleTemizle} color="#ff3b30" />
                        <Button title={tx('Hesapla', 'Calculate')} onPress={handleHesapla} color="#007AFF" />
                    </View>

                    {asgariOdeme !== null && (
                        <View style={styles.resultContainer}>
                            <Text style={styles.resultLabel}>{tx('Asgari Ödeme Tutarınız:', 'Your Minimum Payment:')}</Text>
                            <Text style={styles.resultValue}>{asgariOdeme}</Text>
                        </View>
                    )}
                </ScrollView>
            </TouchableWithoutFeedback>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#000000' },
    inner: { padding: 24, flexGrow: 1 },
    header: { fontSize: 24, fontWeight: 'bold', color: '#FFFFFF', textAlign: 'center', marginBottom: 30, marginTop: 20 },
    label: { fontSize: 16, color: '#999', marginBottom: 8 },
    input: {
        height: 50,
        backgroundColor: '#1C1C1E',
        color: '#FFFFFF',
        paddingHorizontal: 15,
        borderRadius: 10,
        fontSize: 16,
        marginBottom: 20,
    },
    buttonContainer: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        marginTop: 10,
        marginBottom: 30,
    },
    resultContainer: {
        marginTop: 20,
        padding: 20,
        backgroundColor: '#1C1C1E',
        borderRadius: 10,
        alignItems: 'center',
    },
    resultLabel: {
        fontSize: 18,
        color: '#999',
        marginBottom: 10,
    },
    resultValue: {
        fontSize: 28,
        fontWeight: 'bold',
        color: '#00CF57', // Yeşil bir renk
    },
});
