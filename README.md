# Ahmet's App Mobile

Expo ve React Native tabanlı Ahmet's App mobil uygulaması. Web uygulamasıyla aynı Firebase hesabını, Firestore veri düzenini ve Cloudflare Worker API katmanını kullanır.

## Kurulum

```powershell
cd C:\Users\RRR\Desktop\projects\recto
npm install
npx expo start
```

Expo Go temel ekranların hızlı kontrolü için uygundur. Bildirim, OCR ve üretim davranışlarını doğrulamak için preview APK kullan.

## Ortam Değişkenleri

Yerel `.env` dosyasında şu alanlar bulunmalıdır:

```text
EXPO_PUBLIC_FIREBASE_API_KEY=
EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN=
EXPO_PUBLIC_FIREBASE_PROJECT_ID=
EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET=
EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=
EXPO_PUBLIC_FIREBASE_APP_ID=
EXPO_PUBLIC_WORKER_BASE_URL=
```

Firebase istemci ayarları gizli anahtar değildir. OpenRouter, DeepL, hava durumu, Google Calendar, OMDb ve TMDb gizli anahtarları mobil uygulamaya konmaz; Cloudflare Worker secret olarak tutulur.

## Kontroller

```powershell
npm run typecheck
npm run lint
npx expo-doctor
```

## Android Preview APK

```powershell
npx eas-cli login
npx eas-cli build -p android --profile preview
```

Git kurulu değilse geçici olarak:

```powershell
$env:EAS_NO_VCS=1
npx eas-cli build -p android --profile preview
```

## Veri Güvenliği

- Web ve mobil aynı yönetilen veri anahtarlarını senkronlar.
- Bekleyen yerel değişiklik buluta ulaşmadan çıkış yapılmaz.
- Bulut, bekleyen yerel değişiklik yoksa doğru kaynak kabul edilir; silinen kayıt eski cihazdan geri gelmez.
- Tam yedekler son 30 kayıtla, tek bölüm geçmişleri son 30 sürümle sınırlıdır.
- Yeni yedekler içerik bütünlüğü ve bölüm sayısı doğrulanarak geri yüklenir.
- Yedekler JSON olarak dışa aktarılabilir ve dosyadan geri alınabilir.

Firestore kuralları yalnızca oturum sahibinin `users/{uid}` ağacına erişmesine izin vermelidir. Worker tüm API çağrılarında Firebase oturumunu doğrular ve kullanıcı bazlı istek sınırı uygular.
