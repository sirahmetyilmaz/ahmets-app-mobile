import { useLanguage } from '@/context/LanguageContext';
import { fetchCreditCardRates, getDefaultCreditCardRates } from '@/utils/creditCardRates';
import React, { useCallback, useEffect, useState } from 'react';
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

const KKDF_ORANI = 0.15; // %15
const BSMV_ORANI = 0.15; // %15

export default function KrediKartiGecikmeScreen() {
    const { tx } = useLanguage();
    const [odenmeyenAnapara, setOdenmeyenAnapara] = useState('');
    const [gecikmeGunSayisi, setGecikmeGunSayisi] = useState('');
    const [aylikAkdiFaiz, setAylikAkdiFaiz] = useState('5.00'); // Örnek varsayılan değer
    const [aylikGecikmeFaizi, setAylikGecikmeFaizi] = useState('5.30'); // Örnek varsayılan değer

    const [sonuclar, setSonuclar] = useState<{
        hesaplananFaiz: string;
        kkdf: string;
        bsmv: string;
        toplamGecikmeBedeli: string;
    } | null>(null);
    const [rateStatus, setRateStatus] = useState(tx('Varsayılan oranlar kullanılıyor.', 'Default rates are used.'));

    const loadRates = useCallback(async () => {
        try {
            const rates = await fetchCreditCardRates();
            setAylikAkdiFaiz(rates.monthlyContractRate.toFixed(2));
            setAylikGecikmeFaizi(rates.monthlyDelayRate.toFixed(2));
            setRateStatus(tx('Oranlar çevrimiçi kaynaktan güncellendi.', 'Rates updated from online source.'));
        } catch {
            const fallback = getDefaultCreditCardRates();
            setAylikAkdiFaiz(fallback.monthlyContractRate.toFixed(2));
            setAylikGecikmeFaizi(fallback.monthlyDelayRate.toFixed(2));
            setRateStatus(tx('Çevrimiçi oran alınamadı, varsayılan oranlar kullanıldı.', 'Online rates unavailable, default rates used.'));
        }
    }, [tx]);

    useEffect(() => {
        loadRates();
    }, [loadRates]);

    const handleHesapla = () => {
        Keyboard.dismiss();
        const anapara = parseFloat(odenmeyenAnapara);
        const gun = parseInt(gecikmeGunSayisi, 10);
        const akdiFaizOrani = parseFloat(aylikAkdiFaiz) / 100; // Yüzdeyi ondalığa çevir
        const gecikmeFaizOrani = parseFloat(aylikGecikmeFaizi) / 100; // Yüzdeyi ondalığa çevir

        if (isNaN(anapara) || anapara <= 0) {
            Alert.alert(tx('Hata', 'Error'), tx('Lütfen geçerli bir ödenmeyen anapara tutarı giriniz.', 'Please enter a valid unpaid principal amount.'));
            setSonuclar(null);
            return;
        }
        if (isNaN(gun) || gun <= 0) {
            Alert.alert(tx('Hata', 'Error'), tx('Lütfen geçerli bir gecikme gün sayısı giriniz.', 'Please enter a valid number of delay days.'));
            setSonuclar(null);
            return;
        }
        if (isNaN(akdiFaizOrani) || akdiFaizOrani < 0) {
            Alert.alert(tx('Hata', 'Error'), tx('Lütfen geçerli bir aylık akdi faiz oranı giriniz.', 'Please enter a valid monthly contract interest rate.'));
            setSonuclar(null);
            return;
        }
        if (isNaN(gecikmeFaizOrani) || gecikmeFaizOrani < 0) {
            Alert.alert(tx('Hata', 'Error'), tx('Lütfen geçerli bir aylık gecikme faizi oranı giriniz.', 'Please enter a valid monthly late interest rate.'));
            setSonuclar(null);
            return;
        }

        // HangiKredi'nin basit hesaplayıcısı "Aylık Gecikme Faizi Oranı"nı kullanıyor gibi görünüyor.
        // "Aylık Akdi Faiz Oranı" girdisi olmasına rağmen sonuçta doğrudan kullanılmıyor.
        // Biz de bu basitliği takip edeceğiz.
        const gunlukGecikmeFaiziOrani = gecikmeFaizOrani / 30;
        const hesaplananToplamFaiz = anapara * gunlukGecikmeFaiziOrani * gun;

        const kkdfTutari = hesaplananToplamFaiz * KKDF_ORANI;
        const bsmvTutari = hesaplananToplamFaiz * BSMV_ORANI;
        const toplamOdenecekGecikmeBedeli = hesaplananToplamFaiz + kkdfTutari + bsmvTutari;

        setSonuclar({
            hesaplananFaiz: `₺${hesaplananToplamFaiz.toFixed(2)}`,
            kkdf: `₺${kkdfTutari.toFixed(2)}`,
            bsmv: `₺${bsmvTutari.toFixed(2)}`,
            toplamGecikmeBedeli: `₺${toplamOdenecekGecikmeBedeli.toFixed(2)}`,
        });
    };

    const handleTemizle = () => {
        setOdenmeyenAnapara('');
        setGecikmeGunSayisi('');
        // Faiz oranlarını varsayılana döndürmek isteğe bağlı
        // setAylikAkdiFaiz('5.00');
        // setAylikGecikmeFaizi('5.30');
        setSonuclar(null);
        Keyboard.dismiss();
    };

    return (
        <SafeAreaView style={styles.container}>
            <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
                <ScrollView contentContainerStyle={styles.inner}>
                    <Text style={styles.header}>{tx('Kredi Kartı Gecikme Faizi Hesaplama', 'Credit Card Late Interest Calculator')}</Text>

                    <Text style={styles.label}>{tx('Ödenmeyen Anapara (TL):', 'Unpaid Principal (TL):')}</Text>
                    <TextInput style={styles.input} placeholder="Örn: 1000" keyboardType="numeric" value={odenmeyenAnapara} onChangeText={setOdenmeyenAnapara} />

                    <Text style={styles.label}>{tx('Gecikme Gün Sayısı:', 'Delay Days:')}</Text>
                    <TextInput style={styles.input} placeholder="Örn: 15" keyboardType="numeric" value={gecikmeGunSayisi} onChangeText={setGecikmeGunSayisi} />

                    <Text style={styles.label}>{tx('Aylık Akdi Faiz Oranı (%):', 'Monthly Contract Interest Rate (%):')}</Text>
                    <TextInput style={styles.input} placeholder="Örn: 5.00" keyboardType="decimal-pad" value={aylikAkdiFaiz} onChangeText={setAylikAkdiFaiz} />

                    <Text style={styles.label}>{tx('Aylık Gecikme Faizi Oranı (%):', 'Monthly Late Interest Rate (%):')}</Text>
                    <TextInput style={styles.input} placeholder="Örn: 5.30" keyboardType="decimal-pad" value={aylikGecikmeFaizi} onChangeText={setAylikGecikmeFaizi} />
                    <Button title={tx('Oranları Güncelle', 'Refresh Rates')} onPress={loadRates} color="#6C8DFF" />
                    <Text style={styles.rateStatusText}>{rateStatus}</Text>

                    <View style={styles.buttonContainer}>
                        <Button title={tx('Temizle', 'Clear')} onPress={handleTemizle} color="#ff3b30" />
                        <Button title={tx('Hesapla', 'Calculate')} onPress={handleHesapla} color="#007AFF" />
                    </View>

                    {sonuclar && (
                        <View style={styles.resultContainer}>
                            <Text style={styles.resultTitle}>{tx('Hesaplama Sonuçları', 'Calculation Results')}</Text>
                            <View style={styles.resultRow}>
                                <Text style={styles.resultLabel}>{tx('Hesaplanan Gecikme Faizi:', 'Calculated Late Interest:')}</Text>
                                <Text style={styles.resultValue}>{sonuclar.hesaplananFaiz}</Text>
                            </View>
                            <View style={styles.resultRow}>
                                <Text style={styles.resultLabel}>KKDF (%{KKDF_ORANI * 100}):</Text>
                                <Text style={styles.resultValue}>{sonuclar.kkdf}</Text>
                            </View>
                            <View style={styles.resultRow}>
                                <Text style={styles.resultLabel}>BSMV (%{BSMV_ORANI * 100}):</Text>
                                <Text style={styles.resultValue}>{sonuclar.bsmv}</Text>
                            </View>
                            <View style={[styles.resultRow, styles.totalRow]}>
                                <Text style={[styles.resultLabel, styles.totalLabel]}>{tx('Toplam Gecikme Bedeli:', 'Total Late Payment Cost:')}</Text>
                                <Text style={[styles.resultValue, styles.totalValue]}>{sonuclar.toplamGecikmeBedeli}</Text>
                            </View>
                        </View>
                    )}
                     <Text style={styles.disclaimer}>
                        Not: Faiz oranları ve vergiler güncel mevzuata göre değişiklik gösterebilir. Bu hesaplama aracı yalnızca bilgilendirme amaçlıdır.
                    </Text>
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
    },
    resultTitle: { fontSize: 20, fontWeight: 'bold', color: '#FFFFFF', textAlign: 'center', marginBottom: 15 },
    resultRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        marginBottom: 10,
        paddingVertical: 5,
        borderBottomWidth: 1,
        borderBottomColor: '#333',
    },
    resultLabel: { fontSize: 16, color: '#bbb' },
    resultValue: { fontSize: 16, color: '#FFFFFF', fontWeight: '500' },
    totalRow: { borderBottomWidth: 0, marginTop: 10, paddingTop: 10, borderTopWidth: 2, borderTopColor: '#007AFF' },
    totalLabel: { fontWeight: 'bold', color: '#00CF57' },
    totalValue: { fontWeight: 'bold', fontSize: 18, color: '#00CF57' },
    disclaimer: {
        fontSize: 12,
        color: '#777',
        textAlign: 'center',
        marginTop: 20,
        paddingHorizontal: 10,
    },
    rateStatusText: {
        color: '#8E8E93',
        fontSize: 12,
        marginTop: 8,
        marginBottom: 6,
    },
});
