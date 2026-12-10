# Cargo Planner · Package 01 teknik teslimi

10 Aralık 2026 · Post-P03.1 / Pre-P04 · Geliştirme incelemesi

ChatGPT Sites V45 kaynağı `90a4a4d2f84e3bf8f6892cdc98290ca2d23887b7` ana tabandır. Karşılaştırma için GitHub `main` `7b5401597b8455f11ff5f95b39d25212fdcf6691` kullanıldı. Uygulama, Worker ve test ağaçları iki tabanda eşleşti. Sites geliştirme kopyası, yayındaki proje ve derleme manifesti kimliklerinden bağımsızdır. GitHub için ayrılan geliştirme dalı değişiklik kaydıdır.

| Teslim | Sonuç |
|---|---|
| D01 / D03 · Denetim ve dosya yapısı | [Mimari denetim](architecture-audit.md) |
| D02 · Refaktör | `src/features/`, `src/packing/long-cargo/` ve `src/profiles/` altındaki modüller. Eski uygulama girişleri çalışır. |
| D04 · Ortak teknik profil | [Profil sicili, uyumluluk ve mimari](profile-registry.md) |
| D05 · Package 02 hazırlığı | [Veritabanı ve entegrasyon tasarımı](package02-database-design.md) |
| D06 · Mühendislik eşdeğerliği | [Sayısal çıktı ve senaryo imzaları](equivalence.json) |
| D07 · Test raporu | Aşağıdaki sonuçlar ve kabul eşlemesi |
| D08 · İzole önizleme | Sites geliştirme kaynağından alınan kök yol derlemesi, yerel sentetik API ile çalışır. Kurulum komutları aşağıda. |
| D09 · Teknik teslim | Bu rapor. Kaynaklar, sınırlar, eşdeğerlik ve Package 02 hazırlığı bağlantılı teslimlerdedir. |

## Gerçek sayısal karşılaştırma

| Senaryo | Her iki revizyonda ölçülen |
|---|---|
| Tek kat | 1/1, 1 PMC, 8,5 / 8,5 / 0 cm, +436 mm C07, PASS |
| Çok kat | 3/3, 1 PMC, z=0 / 45 / 90 cm, S1:1 → S1:2 → S1:3 destek zinciri, +274,948 mm en düşük C07, PASS |
| Kısmi yerleşim | 2 istek, 1 yerleşen, 1 yerleşemeyen, 1 PMC. Yerleşen geometri PASS ve bütünlük PARTIAL. |
| Long Cargo | 2/2, 1 fiziksel PMC, 3 şematik pozisyon, seçilen ortalı parçada 41,25 cm ön taşma, UNKNOWN |
| Manuel Long Cargo | X ankrajı, boyuna ve yön kaydı ile eşleşiyor. 2/2, 1 fiziksel PMC, 3 şematik pozisyon, UNKNOWN |
| Uçak | ABL 0° ret. ABR otomatik atama. Açık varsayımsal izin ile ABL 180° kabul. Türev tek palet kapsamındaki diğer parçanın HELD sayısı 1. |
| Tarihsel plan | Aynı snapshot genişletme ve kabul. Değişen manifestte STALE ve ret. |
| Excel | Üç sayfanın XML verisi ve paket içeriği eşdeğer. ZIP kapsayıcısı yerine açılmış içerik karşılaştırıldı. |
| Aktif kontur | Her iki tarafın çizimi, 2.440 yükseklik örneklemi, ters sınır sorguları, alan ve dört profildeki tüm revizyon hash'leri aynı. |

Aynı manifest, ayar, yön ve istif izinleri ile deterministik mevcut arama kullanıldı. Geometri, koordinatlar, destek, raporlar ve sonuçlar kanonik JSON'la karşılaştırıldı. Tarihçe oluşturma zamanı karşılaştırmadan çıkarıldı. Önce ve sonra dosyaları bayt düzeyinde aynıydı. Kanıt dosyası SHA-256 değeri `b9b3adf118fbd2f6ee13aa09eaaf2092bb5eb9c56075b42db8286c257da1f328`.

```sh
# Her iki checkout'ta npm ci tamamlandıktan sonra
node scripts/package01-equivalence.mjs /abs/path/baseline > /tmp/cargo-before.json
node scripts/package01-equivalence.mjs . > /tmp/cargo-after.json
cmp /tmp/cargo-before.json /tmp/cargo-after.json
```

## Gerçek test ve derleme sonuçları

Node v24.22.3. Depo CI sırası, önce GitHub Pages taban yoluyla derleme ve sonra test.

| Çalıştırma | Toplam | Geçti | Başarısız | Atlandı | Süre |
|---|---:|---:|---:|---:|---:|
| GitHub tabanı | 224 | 224 | 0 | 0 | 33,42 sn |
| Sites V45 tabanı | 224 | 224 | 0 | 0 | 24,04 sn |
| PMC ara aşama | 224 | 224 | 0 | 0 | 23,84 sn |
| Uçak ara aşama | 224 | 224 | 0 | 0 | 23,93 sn |
| Long Cargo odaklı | 53 | 53 | 0 | 0 | 0,53 sn |
| Profil/P03 entegrasyonu odaklı | 46 | 46 | 0 | 0 | 5,52 sn |
| Nihai tam regresyon | 230 | 230 | 0 | 0 | 24,28 sn |

`VITE_BASE_PATH=/boeing-747-cargo-planner/ npm run build` geçti (Vite 7,71 sn). `npm run build` ile Sites kök URL derlemesi geçti (Vite 7,74 sn), Worker giriş modülü ve Sites manifesti üretildi. Ön kontrolde derlemesiz test çalıştırıldığında dist isteyen kontroller, kök derlemenin ardından Pages testi beklenen taban yolu nedeniyle başarısız oldu. Nihai çalıştırma depodaki doğru derleme ve test sırasını kullandı.

| Zorunlu kapsam | Test kanıtı |
|---|---|
| Yerel çözümleme, bilinmeyen ID, revizyon, hash, immutable veri, tarihsel profil, eğri ve tampon | 5 yeni test (`tests/profile-registry.test.mjs`), mevcut P02/P03 testleri |
| 85 mm sınır teması ve tüm yükseklikler | P03-T01, T08, T09, P03.1-T01 ve karşılaştırma betiği |
| Tek kat, çok kat, Long Cargo | Mevcut motor/Long Cargo testleri, P03 kabul matrisi ve kanonik karşılaştırma |
| Standart kapı, geçersiz AI, eski plan ve rapor | P03.1-T01–T03, T14–T15, P03-T34, P03-T35 |
| Yanlış taraf ve mevcut 180° simülasyonu | P03.1-T04–T10 |
| Excel | P03.1-T15–T16, workbook testi ve gerçek tarayıcı indirmesi |
| Proje düzenle/görüntüle | `load-list-home.test.mjs` artık görüntüleyicinin açabildiğini, kayıt yazamadığını ve yönetim kontrollerinin gösterilmediğini kontrollü API ile test eder. Mevcut AI ve sohbet izin testleri geçti. |

Orijinal 224 testin kapsamı duruyor. Testlerin import yolları değişmedi. P03.1'in önceki sahip kararı olan otomatik panel açmama sürüyor.

## Gerçek tarayıcı doğrulaması

Sentetik, yerel API ile önce ve sonra karşılaştırıldı. Masaüstünde 1.348 px belge ve kaydırma genişliği eşleşti. 390 × 844 px mobil çerçevede kaydırma çubuğuyla kalan belge genişliği 375 px ve belge kaydırma genişliği 375 px olarak eşleşti. Gezinme, PMC araç çubuğu, yük tablosu ve kapalı P03 panelinin ölçüleri ve metinleri aynıydı. Geniş tablo, mevcut iç kaydırma alanında kaldı.

- P03 varsayılan kapalı olarak açıldı, detay düğmesiyle açıldı ve tekrar kapanabildi. PMC 2D/3D, standart yerleşim ve mevcut AI düğmesi çalıştı. AI, simüle servisle 3 yerel motor denemesi tamamladı.
- XLSX tarayıcı indirme olayını üretti. Transfer diyaloğu açıldı ve iptal edildi. Sonraki sentetik transferde üç PMC uçak listesine yerleşti, ABR'de PAL-09 göründü.
- 400 cm tek parça Long Cargo testinde fiziksel PMC özeti ve teknik inceleme uyarısı göründü. Sayfayı yeniledikten sonra uzunluk ve mod geri geldi. Daha büyük karışık Long Cargo denemesinde P03, `LOCAL_GEOMETRY_FAIL` ile önceki sonucu korudu. Bu gözlem bir mühendislik kuralı değişikliğine dönüştürülmedi.
- Uçak üstten görünümde 22 ana güverte düğmesi göründü. Tarayıcı WebGL bağlamı açamadığı için gerçek GPU çizimi yerine mevcut 3D hata görünümünü gösterdi. Uçak 3D çizimi bu tarayıcıda doğrulanamadı. Uçak sahne geometrisi ve dönüşümleri otomatik testlerde doğrulandı.
- Canlı Sites oturumu, gerçek müşteri erişimi, Supabase proje yazımı ve ücretli OpenAI çağrısı bu önizlemede kullanılmadı. Proje ve AI yetkisi mevcut Worker ve kontrollü entegrasyon testleriyle değerlendirildi.

Yerel inceleme bir kök yol derlemesi gerektirir. Uygulama sentetik proje ile açılır.

```sh
npm ci
npm run build
npm run preview:ai -- --mock
```

## Package 02 hazırlığı ve açık maddeler

Yerel sağlayıcı, revizyon ve içerik hash'i doğrulayan bir sözleşme sunuyor. DatabaseProfileProvider, yeni şema ve teknik veri taşıma Package 02'ye aittir. Gerçek TC-MCZ limitleri, RR çelişkisi, ray geometrisi, datum, fiziksel dönüş izni ve 30 mm tampon kararı açık. Aktif simülasyon profili ile şematik uçak limitleri mevcut kapsamlarında. 85 mm yatay kuralı tüm standart yüksekliklerde uygulanıyor. P04 ve P14 geliştirmeleri bu paketin dışında.

Kod çalışma dallarında incelenebilir. Üretim Sites yayını veya GitHub main entegrasyonu, sahibin ayrı yayın onayıyla ele alınır.

## Değişen uygulama ve test dosyaları

```text
A	scripts/package01-equivalence.mjs
M	src/App.jsx
M	src/PmcPlanner.jsx
M	src/aircraft-profile.mjs
M	src/engine.mjs
A	src/engineering/contracts.mjs
A	src/features/aircraft/AircraftCanvas.jsx
A	src/features/aircraft/aircraft-export.mjs
A	src/features/aircraft/use-aircraft-drag.mjs
A	src/features/aircraft/use-aircraft-persistence.mjs
A	src/features/pmc/CargoManifestTable.jsx
A	src/features/pmc/PmcPresentation.jsx
A	src/features/pmc/plan-actions.mjs
A	src/features/pmc/use-cargo-manifest.mjs
A	src/features/pmc/use-packing-worker.mjs
A	src/features/pmc/use-pmc-assessment.mjs
A	src/features/pmc/use-pmc-history.mjs
M	src/geometry/v36-curved-profile.mjs
M	src/p03/geometry/pallet-transform.mjs
M	src/p03/geometry/profile-hash.mjs
M	src/p03/geometry/profile-registry.mjs
M	src/p03/geometry/vertical-policy.mjs
A	src/packing/long-cargo/alignment.mjs
A	src/packing/long-cargo/candidates.mjs
A	src/packing/long-cargo/geometry-bounds.mjs
A	src/packing/long-cargo/occupancy.mjs
A	src/packing/long-cargo/placement-search.mjs
M	src/pmc-aircraft.mjs
M	src/pmc-long-cargo.mjs
M	src/pmc-search-strategies.mjs
M	src/profiles/aircraft-profiles.mjs
A	src/profiles/local-profile-provider.mjs
A	src/profiles/local/engineering-rules.mjs
A	src/profiles/local/pmc-definition.mjs
A	src/profiles/local/profile-data.mjs
A	src/profiles/local/schematic-aircraft.mjs
A	src/profiles/local/v36-contour-source.mjs
M	src/profiles/pmc-deck.mjs
A	src/profiles/profile-hash.mjs
A	src/profiles/profile-registry.mjs
A	src/profiles/profile-snapshot.mjs
M	tests/load-list-home.test.mjs
A	tests/profile-registry.test.mjs
```
