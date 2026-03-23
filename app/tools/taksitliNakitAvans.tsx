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

export default function TaksitliNakitAvansScreen() {
    const { tx } = useLanguage();
    const [nakitAvansTutari, setNakitAvansTutari] = useState('');
    const [taksitSayisi, setTaksitSayisi] = useState('');
    const [aylikFaizOrani, setAylikFaizOrani] = useState('5.00'); // Örnek varsayılan değer

    const [sonuclar, setSonuclar] = useState<{
        aylikTaksit: string;
        toplamFaiz: string;
        kkdf: string;
        bsmv: string;
        toplamGeriOdeme: string;
    } | null>(null);
    const [rateStatus, setRateStatus] = useState(tx('Varsayılan oranlar kullanılıyor.', 'Default rates are used.'));

    const loadRates = useCallback(async () => {
        try {
            const rates = await fetchCreditCardRates();
            setAylikFaizOrani(rates.monthlyCashAdvanceRate.toFixed(2));
            setRateStatus(tx('Oranlar çevrimiçi kaynaktan güncellendi.', 'Rates updated from online source.'));
        } catch {
            const fallback = getDefaultCreditCardRates();
            setAylikFaizOrani(fallback.monthlyCashAdvanceRate.toFixed(2));
            setRateStatus(tx('Çevrimiçi oran alınamadı, varsayılan oranlar kullanıldı.', 'Online rates unavailable, default rates used.'));
        }
    }, [tx]);

    useEffect(() => {
        loadRates();
    }, [loadRates]);

    const handleHesapla = () => {
        Keyboard.dismiss();
        const P = parseFloat(nakitAvansTutari); // Anapara
        const n = parseInt(taksitSayisi, 10); // Taksit sayısı
        const r_aylik_nominal = parseFloat(aylikFaizOrani) / 100; // Aylık nominal faiz oranı

        if (isNaN(P) || P <= 0) {
            Alert.alert(tx('Hata', 'Error'), tx('Lütfen geçerli bir nakit avans tutarı giriniz.', 'Please enter a valid cash advance amount.'));
            setSonuclar(null);
            return;
        }
        if (isNaN(n) || n <= 0) {
            Alert.alert(tx('Hata', 'Error'), tx('Lütfen geçerli bir taksit sayısı giriniz.', 'Please enter a valid installment count.'));
            setSonuclar(null);
            return;
        }
        if (isNaN(r_aylik_nominal) || r_aylik_nominal < 0) {
            Alert.alert(tx('Hata', 'Error'), tx('Lütfen geçerli bir aylık faiz oranı giriniz.', 'Please enter a valid monthly interest rate.'));
            setSonuclar(null);
            return;
        }

        // Aylık taksit (sadece anapara + nominal faiz üzerinden)
        let aylikTaksitNominal;
        if (r_aylik_nominal === 0) { // Faizsiz durum
            aylikTaksitNominal = P / n;
        } else {
            aylikTaksitNominal = P * (r_aylik_nominal * Math.pow(1 + r_aylik_nominal, n)) / (Math.pow(1 + r_aylik_nominal, n) - 1);
        }

        const toplamGeriOdemeNominal = aylikTaksitNominal * n;
        const toplamFaizNominal = toplamGeriOdemeNominal - P;

        const kkdfTutari = toplamFaizNominal * KKDF_ORANI;
        const bsmvTutari = toplamFaizNominal * BSMV_ORANI;

        const toplamVergiler = kkdfTutari + bsmvTutari;
        const toplamGeriOdenecekTutar = P + toplamFaizNominal + toplamVergiler;
        const aylikTaksitVergilerDahil = toplamGeriOdenecekTutar / n;

        setSonuclar({
            aylikTaksit: `₺${aylikTaksitVergilerDahil.toFixed(2)}`,
            toplamFaiz: `₺${toplamFaizNominal.toFixed(2)}`,
            kkdf: `₺${kkdfTutari.toFixed(2)}`,
            bsmv: `₺${bsmvTutari.toFixed(2)}`,
            toplamGeriOdeme: `₺${toplamGeriOdenecekTutar.toFixed(2)}`,
        });
    };

    const handleTemizle = () => {
        setNakitAvansTutari('');
        setTaksitSayisi('');
        // setAylikFaizOrani('5.00'); // İsteğe bağlı
        setSonuclar(null);
        Keyboard.dismiss();
    };

    return (
        <SafeAreaView style={styles.container}>
            <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
                <ScrollView contentContainerStyle={styles.inner}>
                    <Text style={styles.header}>{tx('Taksitli Nakit Avans Hesaplama', 'Installment Cash Advance Calculator')}</Text>

                    <Text style={styles.label}>{tx('Nakit Avans Tutarı (TL):', 'Cash Advance Amount (TL):')}</Text>
                    <TextInput style={styles.input} placeholder="Örn: 5000" keyboardType="numeric" value={nakitAvansTutari} onChangeText={setNakitAvansTutari} />

                    <Text style={styles.label}>{tx('Taksit Sayısı (Ay):', 'Installment Count (Month):')}</Text>
                    <TextInput style={styles.input} placeholder="Örn: 12" keyboardType="numeric" value={taksitSayisi} onChangeText={setTaksitSayisi} />

                    <Text style={styles.label}>{tx('Aylık Faiz Oranı (%):', 'Monthly Interest Rate (%):')}</Text>
                    <TextInput style={styles.input} placeholder="Örn: 5.00" keyboardType="decimal-pad" value={aylikFaizOrani} onChangeText={setAylikFaizOrani} />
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
                                <Text style={styles.resultLabel}>{tx('Aylık Taksit Tutarı:', 'Monthly Installment Amount:')}</Text>
                                <Text style={styles.resultValue}>{sonuclar.aylikTaksit}</Text>
                            </View>
                            <View style={styles.resultRow}>
                                <Text style={styles.resultLabel}>{tx('Toplam Faiz Tutarı:', 'Total Interest Amount:')}</Text>
                                <Text style={styles.resultValue}>{sonuclar.toplamFaiz}</Text>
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
                                <Text style={[styles.resultLabel, styles.totalLabel]}>{tx('Toplam Geri Ödeme:', 'Total Repayment:')}</Text>
                                <Text style={[styles.resultValue, styles.totalValue]}>{sonuclar.toplamGeriOdeme}</Text>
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
