# Package 01-A — Kayıt güvenliği ve geriye uyumluluk

**Durum:** Testleri tamamlandı; sahip incelemesine hazır. Yayın onayı verilmedi.

## Kaynak ve kapsam

Geliştirme ChatGPT Sites projesinin gerçek kaynak kopyasında yapıldı:
`appgprj_6af82e20bb348191b5c1d137e9c5733a`.
Başlangıç: Sites V45, `90a4a4d2f84e3bf8f6892cdc98290ca2d23887b7`.
GitHub karşılığı: `7b5401597b8455f11ff5f95b39d25212fdcf6691`.
GitHub yalnızca kaynak ve test kanıtlarının kayıt kopyasıdır. Bu paket main'e
birleştirilmez ve canlı Sites yayını yapılmaz.

Bu teslimat, onaylanan dar kapsam olan kayıt koruma aşamasıdır. Kayıt boyutu
optimizasyonu, veri tabanı geçişi, ortak profil sicili ve P04 geliştirmesi değildir.

## Değişen davranış

- Doğrulanamayan uçak kaydı otomatik boşaltılıp kaydedilmez. Tarihsel pozisyonlar
  ve kilitler inceleme için korunur; bu kayda uçak düzenleme uygulanmaz.
- Bozuk JSON ve tanınmayan kayıtlar örnek veriyle sessizce değiştirilmez.
  Mevcut uçak JSON indirmesi tanısal kayıtta özgün ham veriyi de taşır.
- Geçmişte üç görünür kayıt sınırı korunur. Bu sınırdan veya boyut kırpmasından
  çıkan kayıtlar önce bağımsız, değişmez yerel arşive alınır. Yedek yazılamazsa
  geçmiş değiştirilmez. Önceden silinmiş kayıtlar geri getirilemez.
- Geçmiş sonuçları görüntülemek özgün nesneleri değiştirmez.
- Yerel PMC/uçak/geçmiş yazımları mevcut ortak Web Lock üzerinden sıralanır;
  eski kayıt belirteci veya başka proje oturumu üzerine yazma reddedilir.
- Proje açılırken çok anahtarlı önbellek değişimi günlüklenir. Yarım işlemde önceki
  tam kayıt geri yüklenir; toparlama tamamlanmadan yeni kayıt kabul edilmez.
- Bulut kaydı bozuk veriyi null'a çeviremez. Ağ hatası ve 409 çakışmasında yerel
  kayıt korunur. Başka sekmede açılan projenin verisi yanlış projeye gönderilmez.
- Bilinmeyen uyumlu alanlar, tarihsel profil/yerleşim kanıtları ve eski hash
  algoritması korunur. Tanısal kayıt simülasyon kabulü veya operasyon onayı değildir.

## Tasarım koruması

CSS, CargoNavbar, P03Panel, PmcPlanView, PmcScene ve P03 geometri dosyaları
başlangıç sürümüyle birebir aynıdır. `evidence/unchanged-ui-geometry.json` SHA-256
kanıtlarını içerir. Panel açılma davranışı, ölçüler, renkler ve yerleşim değişmedi.
Hatalar mevcut bildirim alanlarında gösterilir.

## Sonuç

249/249 uygulama testi (224 mevcut + 25 yeni), 17/17 aday uyumluluk testi,
29/29 izole referans testi ve 16/16 P03.1 kaynak testi geçti. Hiçbir test atlanmadı.
Yerel tarayıcıda standart yerleştirme, kaydetme, yeniden açma ve geçersiz tarihsel
uçak kaydının salt inceleme akışı kontrol edildi. Tarayıcı konsolunda hata yoktu.
Geometri paneli kapalı kaldı. `desktop.jpg` ve `legacy-diagnostic.jpg` ekran kanıtlarıdır.
Üretim API veya veritabanına bu testlerde istek gönderilmedi.

## Testlerin ayrımı

- `evidence/candidate.tap`: mevcut 224 test ve Package 01-A uygulama testleri.
- `evidence/compatibility-candidate.tap`: verilen bağımsız paketin 17 kabul testi;
  `tests/compatibility/candidate.mjs` gerçek Sites kodunu doğrudan dışa aktarır.
- `evidence/compatibility-isolated.tap`: 29 eski davranış testi.
- `evidence/compatibility-native.tap`: P03.1 referansına karşı 16 entegrasyon testi.
  N13 eski boşaltma hatasını yeniden üretir; bu test yeni adayın hedefi değildir.
- `evidence/pages-build.txt`, `evidence/sites-build.txt`: iki dağıtım yolu için
  derleme kanıtı. Pages yolu yalnızca regresyon kontrolüdür, yayın değildir.

İlk başlangıç koşusunda 223/224 geçti: mevcut Sites kök-yol derlemesi, Pages'ın
alt-yol beklentisini sağlamadı. Doğru VITE_BASE_PATH ile derleme yapıldıktan sonra
adayın tam test turu bu testi de içerir. İlk ayrı GitHub çalışma kopyasındaki
node_modules yazma izni hataları uygulama hatası sayılmadı; geliştirme başlamadan
Sites kaynak kopyasına geçildi.

## Doğrulama sınırları ve sonraki aşama

- Testler sentetik kayıtlar, gerçek uygulama modülleri ve izole HTTP yanıtları
  kullanır. Üretim Supabase kayıtları değiştirilmedi; gerçek DB kesintisi denendi
  veya bütün eski müşteri kayıtları taşındı iddiası yoktur.
- 921.196 bayt arşiv testi sentetik sınır kaydıdır; gerçek 30 PMC verisinin boyut
  optimizasyonu sonucu değildir.
- Yerel arşiv bu tarayıcıya aittir; bulut yedeği değildir. Tarayıcı verileri
  silinirse bu arşiv de silinir. Kalıcı, referans tabanlı bulut arşivi sonraki
  kayıt mimarisi aşamasında ele alınmalıdır.
- 820.000 bayt geçmiş ve 2.000.000 bayt HTTP sınırları yükseltilmedi. Büyük kayıt
  sınırı aşarsa işlem veriyi koruyarak durur. Boyutu azaltmak ayrı aşamadır.
- Web Locks olmayan ortamda güvenli yazım durur. Arşiv kapasitesi dolarsa eski
  kayıtları silmek yerine işlem reddedilir.
- Yeni profil revizyonu, yeni kontur, 30 mm pay, yeni motor veya admin paneli yoktur.

## Yeniden çalıştırma

```sh
VITE_BASE_PATH=/boeing-747-cargo-planner/ npm run build
node --test tests/*.test.mjs
node --test tests/compatibility/tests/isolated.test.mjs
# CARGO_ROOT: değişmez P03.1 referans checkout'u; aday dizini değildir.
CARGO_ROOT=/path/to/p031 node --test tests/compatibility/tests/native.test.mjs
CARGO_ROOT=/path/to/p031 CARGO_ADAPTER="$PWD/tests/compatibility/candidate.mjs" node --test tests/compatibility/tests/migration.test.mjs
npm run build
CARGO_AI_PREVIEW_PORT=5191 node scripts/ai-preview.mjs --mock
```

## Geri dönüş

Yeni yerel arşiv ve işlem günlüğü ayrı anahtarlardır. Eski V1 kayıt biçimi ve
hash'ler değiştirilmedi. Kod geri alınmadan önce işlem günlüğünün toparlanması
bitmeli ve yerel arşivler korunmalıdır. Canlı veri geçişi yapılmadığı için bu
pakette üretim veri tabanı geri alma işlemi yoktur.
