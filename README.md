# Ahmet's App — Mobil

Takvim, notlar, film ve kitap listeleri, yapay zekâ sohbeti, çeviri ve onlarca küçük aracı tek hesapta toplayan kişisel asistan uygulamasının Android sürümü. Expo ve React Native ile geliştirildi; [web sürümüyle](https://github.com/sirahmetyilmaz/ahmets-app-web) aynı hesabı, aynı verileri ve aynı API katmanını paylaşır.

![Expo](https://img.shields.io/badge/Expo-SDK%2054-000020?logo=expo&logoColor=white)
![React Native](https://img.shields.io/badge/React%20Native-0.81-61DAFB?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![Firebase](https://img.shields.io/badge/Firebase-Auth%20%2B%20Firestore-FFCA28?logo=firebase&logoColor=black)
![Android](https://img.shields.io/badge/Platform-Android-3DDC84?logo=android&logoColor=white)

[![APK'yı indir](https://img.shields.io/github/v/release/sirahmetyilmaz/ahmets-app-mobile?label=APK%27y%C4%B1%20indir&logo=android&logoColor=white&color=3DDC84&style=for-the-badge)](https://github.com/sirahmetyilmaz/ahmets-app-mobile/releases/latest)

<table>
  <tr>
    <td><img src="docs/screenshots/mobil-anasayfa.png" alt="Ana sayfa" width="240"></td>
    <td><img src="docs/screenshots/mobil-takvim.png" alt="Takvim" width="240"></td>
    <td><img src="docs/screenshots/mobil-sinema.png" alt="Sinema" width="240"></td>
  </tr>
  <tr>
    <td align="center">Ana sayfa ve günün odağı</td>
    <td align="center">Takvim ve özel günler</td>
    <td align="center">Sinema listesi ve istatistikler</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/mobil-ceviri.png" alt="Çeviri" width="240"></td>
    <td><img src="docs/screenshots/mobil-ahmetgpt.png" alt="AhmetGPT" width="240"></td>
    <td><img src="docs/screenshots/mobil-araclar.png" alt="Araçlar" width="240"></td>
  </tr>
  <tr>
    <td align="center">Çevrimdışı İngilizce-Türkçe sözlük</td>
    <td align="center">AhmetGPT: çoklu model sohbet</td>
    <td align="center">Araçlar ve favoriler</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/mobil-oyunlar.png" alt="Oyunlar" width="240"></td>
    <td><img src="docs/screenshots/mobil-oyunlar-steam.png" alt="Steam hesapları" width="240"></td>
    <td><img src="docs/screenshots/mobil-oyunlar-ne-oynasam.png" alt="Ne oynasam?" width="240"></td>
  </tr>
  <tr>
    <td align="center">Oyunlar ve istatistikler</td>
    <td align="center">Steam: birden fazla hesap</td>
    <td align="center">Ne oynasam: süre ve platforma göre öneri</td>
  </tr>
</table>

## Neler var?

- **Alt menü kişiselleştirilebilir:** en sık kullanılan araçlar sekmelere, geri kalanı favorili "Araçlar" ekranına yerleşir.
- **Günlük:** ana sayfa özeti, checklist ve "bugünün odağı", takvim, not defteri, hatırlatıcılar ve bildirimler.
- **Çeviri sözlüğü:** uygulamayla gelen yerel İngilizce-Türkçe sözlük sayesinde internetsiz çalışır, gerekirse DeepL'e başvurur. Kamerayla metin okuma (OCR), sesli telaffuz ve kelime kartları da var.
- **AhmetGPT:** Gemini, Groq ve OpenRouter arasında seçim yapılabilen ya da otomatik model seçen sohbet.
- **Medya:** oyun listesi (IGDB verisi, Backloggd içe aktarma, birden fazla Steam hesabından oynama süresi ve istek listesi, "ne oynasam?"), film ve dizi listesi (TMDb/OMDb verisiyle), kitaplık, çekiliş.
- **Finans:** bütçe, abonelik ve fatura takibi; kredi kartı asgari ödeme ve gecikme faizi; taksitli nakit avans; borç ve yatırım hesaplayıcı; altın ve döviz portföyü; BIST ve ABD hisseleri için borsa ekranı (piyasa özeti, takip listesi, grafikler, portföy ve kâr/zarar).
- **Yaşam:** su ve ilaç takibi, alışkanlıklar, tarifler, alışveriş listesi, seyahat, hediyeler, not ortalaması, metin okuma (TTS), metin analizi.
- **Yedekler:** bulut yedekleri, geri yükleme önizlemesi, JSON dışa/içe aktarma, arşiv.

## Mimari

Web ve mobil istemciler aynı Firestore veri düzenini kullanır; bir cihazda yapılan değişiklik diğerine senkronlanır. Üçüncü parti servisler (yapay zekâ modelleri, DeepL, hava durumu, Google Calendar, TMDb/OMDb) yalnızca [web reposundaki](https://github.com/sirahmetyilmaz/ahmets-app-web) Cloudflare Worker üzerinden çağrılır. Worker her istekte Firebase oturumunu doğrular ve istek sınırı uygular; uygulamanın içinde hiçbir gizli anahtar bulunmaz.

### Senkron ve veri güvenliği

- Firestore kuralları yalnızca oturum sahibinin kendi `users/{uid}` verisine erişmesine izin verir.
- Cihaz yalnızca kendisinde değişen bölümleri buluta yazar; aynı anda değişen listeler birleştirilir.
- Bekleyen yerel değişiklik buluta ulaşmadan çıkış yapılmaz. Bekleyen değişiklik yoksa bulut doğru kaynak kabul edilir; silinen kayıt eski cihazdan geri gelmez.
- Tam yedekler son 30 kayıtla, bölüm geçmişleri son 30 sürümle sınırlıdır. Geri yükleme, eklenecek/değişecek/silinecek kayıtlar önizlendikten sonra yapılır.

## Teknolojiler

| Katman | Teknoloji |
| --- | --- |
| Uygulama | Expo SDK 54, React Native 0.81, Expo Router, TypeScript |
| Kimlik doğrulama ve veri | Firebase Authentication, Cloud Firestore |
| API katmanı | Cloudflare Workers |
| Dağıtım | EAS Build (APK) ve EAS Update (OTA güncelleme) |

## Proje yapısı

```
app/
  (tabs)/       alt menü ekranları: ana sayfa, takvim, not defteri, çeviri, AhmetGPT, araçlar
  tools/        diğer araçlar: sinema, kitaplık, para, yatırım, yedekler, ...
  auth/         giriş, kayıt, gizlilik metni, kullanım koşulları
components/     ekran bileşenleri ve ortak arayüz
utils/          senkron, yedekleme, hesaplama yardımcıları
assets/sozluk/  çevrimdışı İngilizce-Türkçe sözlük
```

## Yerelde çalıştırma

```bash
npm install
npx expo start
```

Kök dizinde `.env.example` dosyasını `.env` olarak kopyalayıp Firebase ve Worker adresini doldur. Expo Go temel ekranları denemek için yeterlidir; bildirim, OCR ve üretim davranışları için preview APK kullanılır:

```bash
npx eas-cli build -p android --profile preview
```

Kontroller:

```bash
npm run typecheck
npm run lint
npx expo-doctor
```

## Lisans

Bu depo portfolyo amacıyla herkese açıktır. Tüm hakları saklıdır; kod izin alınmadan kopyalanamaz veya dağıtılamaz.
