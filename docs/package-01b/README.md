# Package 01-B — Kayıt boyutu ve kalıcı geçmiş

Durum: inceleme için taslak. Yayın ve GitHub main birleştirmesi yapılmadı.
Geliştirme ana Sites kaynağında yapıldı; GitHub ayrı kayıt kopyasıdır.
Başlangıç Sites V46: `2d792c439533e8877911bbcb5fba7d83d241e98c`.
GitHub başlangıcı: `c338ca7e7d04b7960173593461ea2869b609de18`.

## Sonuç ve kapsam

- Tekrarlanan JSON alt ağaçları ve uzun dizeler ortak sözlükte tutulur. Fiziksel
  yerleşimler, yükler, kilitler, tarihler, bilinmeyen alanlar ve tarihsel profil
  sürümleri kayıpsız geri açılır. Çözülmüş nesneler birbirinden bağımsızdır.
- Yerel geçmiş ve buluta giden istek yalnızca sözlük daha küçükse dönüştürülür.
  Görünür üç geçmiş kaydı ve panelin davranışı değişmez.
- Bulut planı ve değişmez geçmiş arşivi mevcut cargo_projects.payload alanında
  aynı sürüm kontrollü işlemle saklanır. Ayrı yükleme veya yeni tablo yoktur.
  Çakışmada plan ve arşiv birlikte reddedilir. Ağ hatasında yerel veri korunur.
- Yeni biçime ilk kayıtta önceki bulut belgesinin tamamı legacy-payload olarak
  korunur. Güncel ve önceki görünür geçmişler arşivlenir; tekrarlı kayıt aynı
  arşiv girdisini çoğaltmaz. Profil veya kayıt hash'i yeniden damgalanmaz.
- Yeni yerel geçmiş arşivleri proje kimliği taşır. Yalnızca açık projenin
  kayıtları gönderilir. Önceden proje kimliği olmadan birikmiş 01-A yerel arşivi
  yanlış projeye bağlanmaması için otomatik yüklenmez; yerinde korunur.
- Yeni Worker, eski istemcilere açılmış V1 plan verir; eski istemci kaydı da
  mevcut bulut arşivini silemez. Arşiv `GET /api/projects/:id?archive` üzerinden
  yalnızca proje sahibine sunulur. Görüntüleyici normal planı görmeye devam eder.
- Arşiv için yeni düğme veya panel eklenmedi. Görünür üç kaydın dışındaki
  geçmişlere bu pakette kullanıcı arayüzünden geri yükleme eklenmedi.

## Ölçümler

Gerçek mevcut motor çalıştırıldı; yükler sentetiktir. Seyrek örneklerde PMC
başına bir, sık örneklerde PMC başına altı parça bulunur. Dört tarihli geçmiş
kopyası kullanıldı. Bunlar gerçek müşteri verisi veya filo benchmark'ı değildir.

| PMC / parça | Geçmiş önce | Geçmiş sonra | Azalma |
| --- | ---: | ---: | ---: |
| 1 / 1 | 39.592 B | 12.711 B | %67,9 |
| 1 / 6 | 46.100 B | 14.633 B | %68,3 |
| 10 / 10 | 55.736 B | 17.593 B | %68,4 |
| 10 / 60 | 121.316 B | 36.939 B | %69,6 |
| 30 / 30 | 92.032 B | 28.547 B | %69,0 |
| 30 / 180 | 290.228 B | 87.076 B | %70,0 |

30 PMC / 180 parça örneğinde istek 290.554 B'dan 87.294 B'a iner.
Özgün belge ve dört geçmiş kaydı dahil ilk bulut belgesi 88.171 B'dır.
Kabul eşiği: bu altı örnekte en az %60 küçülme ve birebir veri eşitliği; geçti.
Benzersiz verilerden oluşan çok farklı plan geçmişlerinde aynı oran beklenmez.

## Doğrulama

- 275/275 uygulama testi: mevcut 249 + yeni 26. Atlanan test yok.
- 17/17 bağımsız aday uyumluluk testi.
- Sites kök yolu ve GitHub Pages alt yolu derlemeleri başarılı.
- Gerçek React kayıt katmanı → gerçek Worker → atomik RPC test modeli zinciri:
  büyük plan, sıkıştırılmış istek, proje ayrımı, eski sekme ve arşiv koruması.
- Worker testleri: eski istemci, iki yazıcı çakışması, ağ kesintisi, bozuk referans,
  kapasite aşımı, izleyici reddi, oturumsuz ve farklı origin isteğinin reddi.
- 50 üretilmiş iç içe JSON örneği, Unicode, __proto__ anahtarı, referans döngüsü,
  içerik özeti uyuşmazlığı, bağımsız nesneler ve eski belgenin geri çıkarılması.
- Yerel tarayıcıda 12 parçanın 3 PMC'ye yerleşmesi, Kaydet ve sayfayı yeniden açma
  kontrol edildi. Geometri Uygun, panel kapalı, konsol hatası yok.
- Tasarım/panel/geometriyle ilgili 18 dosya V46 ile birebir aynı. SHA-256
  kanıtı evidence/unchanged-ui-geometry.json içinde; tüm JSX görünümü korundu.

Üretim veritabanında yalnızca işlev kaynaklarının özeti okundu. `request` ve
`activity_request` kaynaklarının yerel migration metinleriyle eşleştiği doğrulandı
(boşluklar ayıklandı): 6c717e282ee2206e67f746ebe4461c51 ve
4745a9f7e1a75ea0120f7847866ccd9f. Üretim kayıtlarına veya şemasına yazılmadı;
canlı Supabase üzerinde yeni biçimde kaydetme/geri okuma testi yapılmadı.
Tarayıcı ve entegrasyon testleri izole, sentetik API verileri kullandı.

## Sınırlar ve geri dönüş

- Bu arşiv proje belgesinin parçasıdır: tarayıcı temizlenmesinden bağımsızdır,
  fakat proje silinirse arşivi de silinir. Ayrı felaket kurtarma yedeği değildir.
- Sınırsız geçmiş vaadi yoktur. 820.000 B yerel geçmiş, 2.000.000 B HTTP sınırları
  korunur; bulut depolama zarfı 1.900.000 B ve açılmış belge 8.000.000 B ile
  sınırlıdır. Sınırda veri silmek yerine kayıt reddedilir. Yerel arşiv kotası
  dolarsa 01-A'nın koruma davranışı sürer.
- Yeni Worker eski V1 istemciyle uyumludur. Ancak yeni depolama biçimiyle kayıt
  yapıldıktan sonra eski V46 Worker'ını doğrudan geri yayınlamak güvenli değildir.
  Geri dönüşte önce yazımlar durdurulur; her proje `openCloudRecord` ile açılıp
  payload ve arşiv ayrı yedeklenir. Güncel payload V1 biçiminde geri yazılmalı,
  yerel sözlük geçmişi `expandJson` ile açılmalı; arşiv yedeği korunmalıdır.
  Bu araçların kayıpsız açma davranışı test edildi; canlı toplu geri dönüş yapılmadı.
  Daha güvenli kod geri dönüşü sözlük okuyucusu ve Worker uyumluluk katmanını korur.
- Yeni profil, kontur, 30 mm pay, paketleme motoru veya operasyon onayı yoktur.

## Yeniden çalıştırma

```sh
node scripts/benchmark-persistence.mjs
VITE_BASE_PATH=/boeing-747-cargo-planner/ npm run build
node --test tests/*.test.mjs
CARGO_ROOT=/path/to/p031 CARGO_ADAPTER="$PWD/tests/compatibility/candidate.mjs" node --test tests/compatibility/tests/migration.test.mjs
npm run build
CARGO_AI_PREVIEW_PORT=5191 node scripts/ai-preview.mjs --mock
```
