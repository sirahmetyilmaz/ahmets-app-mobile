# Ahmet's App — Mobil

Günlük hayatı tek yerde toplayan kişisel asistan uygulaması Ahmet's App'in mobil sürümü. Expo ve React Native ile geliştirildi; [web sürümüyle](https://github.com/sirahmetyilmaz/ahmets-app-web) aynı hesabı, aynı verileri ve aynı API katmanını paylaşır.

## Özellikler

- **Ana sekmeler:** anasayfa, takvim, not defteri, çeviri, AhmetGPT (yapay zekâ sohbeti), araçlar
- **Hatırlatıcılar ve bildirimler**
- **Sinema ve kitaplık:** film arama, izleme ve okuma listeleri
- **Finans araçları:** kredi kartı asgari ödeme ve gecikme faizi, taksitli nakit avans, borç hesaplayıcı, altın/döviz, yatırım ve para takibi
- **Günlük araçlar:** alışkanlıklar, alışveriş listesi, tarifler, seyahat, hediyeler, not ortalaması, çekiliş, metin analizi, metin okuma (TTS)
- **Yedekler ve arşiv:** bulut yedekleri, sürüm geçmişi, JSON dışa/içe aktarma

## Teknolojiler

| Katman | Teknoloji |
| --- | --- |
| Uygulama | Expo, React Native, Expo Router, TypeScript |
| Kimlik doğrulama ve veri | Firebase Authentication, Cloud Firestore |
| API katmanı | Cloudflare Workers (web projesinde, `cloudflare/`) |
| Dağıtım | EAS Build ve EAS Update |

## Mimari

Web ve mobil istemciler aynı Firestore veri düzenini kullanır; bir cihazda yapılan değişiklik diğerine senkronlanır. Üçüncü parti servisler (AI, DeepL, hava durumu, Google Calendar, TMDb/OMDb) yalnızca Cloudflare Worker üzerinden çağrılır. Worker her istekte Firebase oturumunu doğrular ve istek sınırı uygular, bu yüzden uygulamanın içinde hiçbir gizli anahtar bulunmaz.

### Veri güvenliği

- Firestore kuralları yalnızca oturum sahibinin kendi `users/{uid}` verisine erişmesine izin verir.
- Bekleyen yerel değişiklik buluta ulaşmadan çıkış yapılmaz.
- Bekleyen yerel değişiklik yoksa bulut doğru kaynak kabul edilir; silinen kayıt eski cihazdan geri gelmez.
- Tam yedekler son 30 kayıtla, tek bölüm geçmişleri son 30 sürümle sınırlıdır.
- Yedekler içerik bütünlüğü ve bölüm sayısı doğrulanarak geri yüklenir.

## Yerelde çalıştırma

```bash
npm install
cp .env.example .env   # Firebase ve Worker adresini doldur
npx expo start
```

Expo Go temel ekranları denemek için yeterlidir. Bildirim, OCR ve üretim davranışları için preview APK kullanılır:

```bash
npx eas-cli build -p android --profile preview
```

Kontroller:

```bash
npm run typecheck
npm run lint
npx expo-doctor
```

Firebase istemci ayarları (`EXPO_PUBLIC_FIREBASE_*`) Firebase'in tasarımı gereği gizli değildir; asıl güvenlik Firestore kuralları ve Worker doğrulamasındadır.

## Lisans

Bu depo portfolyo amacıyla herkese açıktır. Tüm hakları saklıdır; kod izin alınmadan kopyalanamaz veya dağıtılamaz.
