// Legal texts (Aydınlatma Metni / Gizlilik Politikası and Kullanım Koşulları).
// Pure data, kept BYTE-IDENTICAL with recto/constants/legalTexts.ts (check with Get-FileHash).
// Draft prepared without a lawyer's review: have it checked before relying on it.

/** Rendered in order: paragraphs, bullets, after. */
export type LegalSection = { title: string; paragraphs?: string[]; bullets?: string[]; after?: string[] };

export const LEGAL_VERSION = '2026-11-23';
export const LEGAL_UPDATED_AT = '23 Kasım 2026';

export const LEGAL_CONTROLLER = {
  name: 'Ahmet Yılmaz',
  email: 'iletisim@ahmetyilmaz.me',
  web: 'https://ahmetyilmaz.me/app',
};

/** Text of the (not pre-ticked) consent checkbox on sign-up. */
export const LEGAL_CONSENT_LABEL =
  'Aydınlatma Metni’ni okudum ve Kullanım Koşulları’nı kabul ediyorum. Uygulamaya girdiğim verilerin (ilaç gibi sağlıkla ilgili bilgiler dahil) hizmetin sunulması için yurt dışındaki sunucularda işlenmesine ve aktarılmasına açık rıza veriyorum.';

export const PRIVACY_SECTIONS: LegalSection[] = [
  {
    title: '1. Veri sorumlusu',
    paragraphs: [
      `Bu uygulama (web: ahmetyilmaz.me/app ve mobil uygulama) kişisel bir projedir. 6698 sayılı Kişisel Verilerin Korunması Kanunu (“KVKK”) kapsamında veri sorumlusu ${LEGAL_CONTROLLER.name}’dır. İletişim: ${LEGAL_CONTROLLER.email}.`,
      'Bu metin, hangi kişisel verilerini neden ve nasıl işlediğimizi, kimlere aktardığımızı ve haklarını anlatır.',
    ],
  },
  {
    title: '2. İşlenen veriler',
    bullets: [
      'Hesap bilgileri: e-posta adresin, kayıtta yazdığın ad ve şifren (şifre bizde değil, kimlik doğrulama hizmetinde şifrelenmiş olarak tutulur).',
      'Uygulamaya girdiğin içerik: notlar, takvim etkinlikleri, yapılacaklar, geri sayımlar, sinema ve kitap listeleri, alışkanlıklar, tarifler, alışveriş listeleri, seyahat planları, doğum günleri ve hediye fikirleri, çekiliş listeleri, çeviri geçmişi, yapay zekâ sohbetleri ve ayarların.',
      'Finans kayıtları: bütçe, gelir-gider, abonelik, fatura, kredi kartı borç planı, altın-döviz ve yatırım hesaplarına girdiğin bilgiler. Banka şifresi, kart numarası gibi bilgiler istenmez; yazmamanı rica ederiz.',
      'Sağlıkla ilgili bilgiler: Su & İlaç aracına girdiğin ilaç adları, dozlar ve kullanım kayıtları. Bunlar KVKK’ya göre özel nitelikli kişisel veridir ve yalnızca açık rızanla işlenir.',
      'Konum: hava durumu için mobilde cihaz konumunu izin verirsen anlık olarak kullanırız; konumun kaydedilmez. Elle girdiğin şehir/ilçe adı ayar olarak saklanır.',
      'Teknik kayıtlar: hizmeti korumak için IP adresi ve istek bilgileri, altyapı sağlayıcılarının güvenlik ve hız sınırlama sistemlerinde kısa süreli işlenir.',
    ],
  },
  {
    title: '3. İşleme amaçları ve hukuki sebepler',
    bullets: [
      'Hesabını oluşturmak, girdiğin verileri saklamak, cihazların arasında senkronlamak ve yedeklemek: sözleşmenin kurulması ve ifası (KVKK m.5/2-c).',
      'Hizmetin güvenliği, kötüye kullanımın ve aşırı yüklenmenin önlenmesi: meşru menfaat (KVKK m.5/2-f).',
      'Sağlıkla ilgili bilgilerin işlenmesi ve verilerin yurt dışındaki sunuculara aktarılması: açık rıza (KVKK m.6 ve m.9).',
      'İsteğe bağlı özellikler (çeviri, yapay zekâ sohbeti, film/dizi arama, hava durumu): yalnızca o özelliği kullandığında, isteğini yerine getirmek için.',
    ],
    after: [
      'Verilerini reklam, profilleme veya satış amacıyla kullanmayız ve üçüncü kişilere satmayız. Uygulamada reklam ya da izleme (analitik) aracı yoktur.',
    ],
  },
  {
    title: '4. Verilerin aktarıldığı yerler',
    paragraphs: [
      'Hizmet, aşağıdaki altyapı ve servis sağlayıcılarıyla çalışır. Sunucuları Türkiye dışında (çoğunlukla ABD ve AB) bulunur; bu nedenle verilerin yurt dışına aktarılır:',
    ],
    bullets: [
      'Google Firebase (kimlik doğrulama ve bulut veritabanı): hesap bilgilerin ve uygulamaya girdiğin tüm içerik.',
      'Cloudflare (web sitesi ve sunucu altyapısı): web sitesine ve uygulama sunucusuna giden istekler.',
      'Google Gemini, Groq ve OpenRouter (AhmetGPT): yalnızca AhmetGPT’ye yazdığın mesajlar ve sohbet geçmişi. Bu ücretsiz servisler mesajları saklayabilir ve model eğitiminde kullanabilir.',
      'DeepL (çeviri): çevirmek için yazdığın metin.',
      'TMDb ve OMDb (film/dizi bilgileri): aradığın başlıklar.',
      'Open-Meteo ve OpenWeather (hava durumu): konumun ya da girdiğin şehir.',
      'Expo (mobil uygulama güncellemeleri): uygulama güncellemesi indirilirken cihaz ve sürüm bilgileri.',
    ],
  },
  {
    title: '5. Saklama süresi',
    paragraphs: [
      'Verilerin hesabın açık olduğu sürece saklanır. Bir kaydı sildiğinde kayıt arşive taşınır ve arşivden kalıcı olarak silinebilir. Hesabını ve buluttaki tüm verilerini Ayarlar > Hesabı sil bölümünden kendin, anında ve kalıcı olarak silebilirsin; bunu e-postayla da talep edebilirsin, bu durumda yasal saklama yükümlülükleri saklı kalmak üzere makul süre içinde silinir. Altyapı sağlayıcılarının yedeklerinden silinme, onların kendi sürelerine tabidir.',
    ],
  },
  {
    title: '6. Haklar (KVKK m.11)',
    paragraphs: ['Veri sorumlusuna başvurarak:'],
    bullets: [
      'Kişisel verilerinin işlenip işlenmediğini öğrenme ve işlenmişse bilgi talep etme,',
      'İşlenme amacını ve amacına uygun kullanılıp kullanılmadığını öğrenme,',
      'Yurt içinde veya yurt dışında aktarıldığı üçüncü kişileri bilme,',
      'Eksik veya yanlış işlenmişse düzeltilmesini isteme,',
      'KVKK m.7 çerçevesinde silinmesini veya yok edilmesini isteme,',
      'Düzeltme ve silme işlemlerinin aktarılan üçüncü kişilere bildirilmesini isteme,',
      'Otomatik sistemlerle analiz sonucu aleyhine bir sonuç çıkmasına itiraz etme,',
      'Kanuna aykırı işleme nedeniyle zarara uğrarsan zararın giderilmesini talep etme haklarına sahipsin.',
    ],
  },
  {
    title: '7. Başvuru ve iletişim',
    paragraphs: [
      `Haklarınla ilgili taleplerini, hesabının e-posta adresinden ${LEGAL_CONTROLLER.email} adresine yazarak iletebilirsin. Talebin en geç 30 gün içinde ücretsiz olarak sonuçlandırılır. Verilerinin bir kopyasını uygulamadaki Yedekler sayfasından kendin de indirebilirsin. Açık rızanı dilediğin zaman geri alabilirsin; bu durumda rızaya dayalı işleme durur, ancak hizmetin bir kısmı (örneğin bulut senkronu) kullanılamayabilir.`,
      'Başvurunun sonuçsuz kalması halinde Kişisel Verileri Koruma Kurulu’na şikâyette bulunma hakkın saklıdır.',
    ],
  },
  {
    title: '8. Çerezler ve cihazda saklanan veriler',
    paragraphs: [
      'Web sitesi ve mobil uygulama, yalnızca çalışmak için gerekli bilgileri cihazında saklar: oturum bilgisi, çevrimdışı çalışma için verilerinin yerel kopyası ve görünüm tercihlerin (ör. menünün daraltılması). Reklam, izleme veya analitik çerezi kullanılmaz.',
    ],
  },
  {
    title: '9. Güvenlik',
    paragraphs: [
      'Verilerin yalnızca kendi hesabınla erişilebilecek şekilde saklanır; bağlantılar şifrelidir (HTTPS). Yine de internet üzerinden hiçbir aktarım tamamen risksiz değildir. Hesabın için güçlü ve başka yerde kullanmadığın bir şifre seçmeni öneririz.',
    ],
  },
  {
    title: '10. Yaş sınırı',
    paragraphs: [
      'Uygulama 18 yaşından küçüklere yönelik değildir. 18 yaşından küçüksen uygulamayı veli veya vasinin onayıyla kullanmalısın.',
    ],
  },
  {
    title: '11. Değişiklikler',
    paragraphs: [
      `Bu metin gerektiğinde güncellenebilir; güncel sürüm her zaman uygulamada yayımlanır. Son güncelleme: ${LEGAL_UPDATED_AT}.`,
    ],
  },
];

export const TERMS_SECTIONS: LegalSection[] = [
  {
    title: '1. Hizmet',
    paragraphs: [
      `Bu uygulama, ${LEGAL_CONTROLLER.name} tarafından kişisel bir proje olarak ücretsiz sunulan; takvim, notlar, listeler, hesaplayıcılar ve benzeri araçlardan oluşan bir hizmettir. Hesap oluşturarak bu koşulları kabul etmiş olursun.`,
    ],
  },
  {
    title: '2. Hizmetin niteliği',
    paragraphs: [
      'Hizmet “olduğu gibi” ve “mevcut olduğu sürece” sunulur. Kesintisiz, hatasız çalışacağı veya her özelliğin sürekli var olacağı garanti edilmez. Özellikler değiştirilebilir, eklenebilir veya kaldırılabilir.',
    ],
  },
  {
    title: '3. Tavsiye değildir',
    bullets: [
      'Borç, faiz, yatırım, döviz ve benzeri hesaplamalar yaklaşık ve bilgilendirme amaçlıdır; finansal tavsiye değildir. Önemli kararlarda bankana veya bir uzmana danış.',
      'Su & İlaç hatırlatmaları yalnızca yardımcı bir araçtır; tıbbi tavsiye değildir ve bildirimlerin zamanında gelmesi garanti edilemez. İlaç kullanımında doktorunun ve eczacının talimatlarını esas al.',
      'AhmetGPT’nin yanıtları ücretsiz yapay zekâ servislerinden gelir ve hatalı olabilir; önemli konularda doğrula.',
    ],
  },
  {
    title: '4. Kullanıcının sorumlulukları',
    bullets: [
      'Hesabının ve şifrenin güvenliğinden sen sorumlusun.',
      'Uygulamayı hukuka aykırı amaçlarla, başkalarının haklarını ihlal edecek şekilde veya sistemi aşırı yükleyecek/bozacak biçimde kullanamazsın.',
      'Uygulamaya başkalarına ait kişisel verileri girersen, bunun için gerekli izinlere sahip olmak senin sorumluluğundadır.',
      'Banka şifresi, kart numarası, kimlik numarası gibi hassas bilgileri uygulamaya yazmamanı öneririz.',
    ],
  },
  {
    title: '5. Veriler ve yedek',
    paragraphs: [
      'Verilerin bulutta saklanır ve senkronlanır; yine de teknik aksaklıklara karşı önemli verilerinin yedeğini Yedekler sayfasından düzenli olarak almanı öneririz. Yürürlükteki mevzuatın izin verdiği ölçüde, veri kaybından ve hizmetin kullanımından doğan dolaylı zararlardan sorumluluk kabul edilmez.',
    ],
  },
  {
    title: '6. Hesabın sonlandırılması',
    paragraphs: [
      'Hesabını dilediğin zaman Ayarlar > Hesabı sil bölümünden kalıcı olarak silebilirsin; silinen hesap ve veriler geri getirilemez. Bu koşulları ihlal eden veya hizmete zarar veren hesaplar uyarı yapılarak ya da gerekirse uyarısız askıya alınabilir veya kapatılabilir.',
    ],
  },
  {
    title: '7. Kişisel veriler',
    paragraphs: ['Kişisel verilerinin nasıl işlendiği Aydınlatma Metni / Gizlilik Politikası’nda anlatılır.'],
  },
  {
    title: '8. Değişiklikler ve uygulanacak hukuk',
    paragraphs: [
      `Bu koşullar güncellenebilir; güncel sürüm uygulamada yayımlanır. Bu koşullara Türkiye Cumhuriyeti hukuku uygulanır. İletişim: ${LEGAL_CONTROLLER.email}. Son güncelleme: ${LEGAL_UPDATED_AT}.`,
    ],
  },
];
