# P03.1 — Doğrulama zorunluluğu, inceleme teslimi

10 Aralık 2026 · Yerel geliştirme dalı `codex/p031-validation`.

Desteklenen kabul akışlarına bağımsız P03 kontrolü eklendi. **Canlı siteye yayın, GitHub push veya main merge yapılmadı.** İnceleme adresi: http://127.0.0.1:5191/ . Yalnızca bu bilgisayarda çalışan sentetik verili önizlemedir; ChatGPT Sites geliştirme yayını değildir. API yanıtları taklit edilir; ücretli AI çağrısı yapılmaz.

## Sahip talimatının önceliği

Son talimat: **“Panel davranışı ve görünümü de aynen kalsın.”** Bu nedenle P03Panel.jsx, p03-panel.css, diğer CSS dosyaları, navbar ve PMC sahnesinin yerleşimi değiştirilmedi. Panel otomatik açılmaz. P03.1-T17 ve Gösterim D'nin otomatik açılma şartı açıkça kapsam dışında; başarılı test sayısına veya atlanan testlere eklenmedi.

Panelde yeni alan, izin düğmesi, kırmızı hedef pozisyon görselleştirmesi veya yeni bir hedef 3D penceresi oluşturulmadı. Mevcut hedef konumu ve varsayımsal 180° seçimleri mevcut sayısal raporu göstermeyi sürdürüyor. Ana PMC sahnesi kaynak planı gösterir. Uçak sahnesinin geometri verisi ve mevcut ayrıntı satırlarının değerleri ise kabul edilmiş dönüş kaydını kullanır. 180° için yeni kullanıcı izin akışı eklenmedi: motorun açık `rotationPermission:'allowed'` parametresi ve C sentetik örneği ile sınandı; normal aktarım kendiliğinden döndürmez.

Bu kapsam farklarıyla teknik incelemeye sunulmuştur; özgün brief'in tüm UI maddeleri uygulanmış veya P03 koşulsuz tamamlanmış olarak sunulmuyor.

## Başlangıç ve kaynak eşliği

- GitHub main tabanı: `9bc9b948377b30f47bc4cfae8abd6d5c77e86f37`.
- Canlı Sites V44 kaynak revizyonu: `3f8266d174998911a475260e2b6702b3b272c662`.
- Sites projesi: `appgprj_6af82e20bb348191b5c1d137e9c5733a`.
- V44 yayını: `appgdep_6b1a15da60dc8191849266cb0cf15c31`.
- GitHub tabanı ile mevcut Sites kaynak kopyasının tüm takip edilen `src/` dosyaları bayt düzeyinde eşleşti. [Karşılaştırma kaydı](evidence/baseline.json).
- Orijinal main checkout'u temiz kaldı. Değişiklikler yalnızca ayrı worktree içindedir.
- Aktif profil: `a330f-curved-v36`, revizyon 1, SHA-256 `0c5a5f6929c77da552ee7eac6f07becfa23322a9b242cbae931d8cfdac5e9f56`.
- 500 kaynak noktası, enterpolasyon, 2438,4 × 3175 mm taban, 85 mm kenar payı, 2268,4 × 3005 mm kullanılabilir taban ve 2436 mm üst sınır değişmedi. 30 mm tampon devre dışı.

Kaynak erişimi: P03.1 brief'i, üretim kaynak kodu, önceki P03 `presets.mjs`/`acceptance.mjs`, yerel R11 teknik şartnamesinin ilgili geometri/kanıt bölümleri ve yerel `contour-check.html` dosyasının hash'i incelendi. R11'in eski katalog ölçüleri güncel simülasyon ölçülerinin yerine geçirilmedi. R13 + Ek01, 10 Aralık Motor Analizi, Kontur Yönü ve Motor Mimarisi, R13 Açık Soru Sicili PDF'lerinin ve P03 Master Prompt V2.0'ın özgün tam dosyaları bu çalışmada doğrudan okunamadı. Önceki kayıtlar bu belgelerin güncel tam erişim kanıtı sayılmadı. 40 testin kimlikleri ve beklentileri eldeki özgün P03 fikstürlerinden aynen alındı.

## Uygulanan düzeltmeler

- `evaluateCandidate`: özgün manifest, profil, koordinatlar, girdi ve ayar imzaları üzerinden yeniden hesaplama. Standart/AI/geçmiş kabulünde uygulanabilir PASS; eski veya kanıtsız sonuçta ret. Tanı ve kısmi plan sınıfları ayrı.
- Standart ve AI worker sonuçları kapıdan geçer. PmcPlanner kabul anında güncel girdiyi kontrol eder. Reddedilen AI ve elle değişiklik önceki sonucu korur. Geçmişe yeni profil damgası vurulmaz; doğrulanamayan geçmiş tanı görünümü ve mevcut hata alanında açıklama ile korunur.
- Deneysel Long Cargo, `RESEARCH_UNVERIFIED` kapsamını korur. Bilinen çarpışma ve veri çelişkileri FAIL kalır. Long Cargo standart uçak transferine kabul edilmez.
- Yerleşim–palet üyeliği iki yönlü denetlenir: eksik, yinelenen, yanlış sahibi olan, farklı koordinatlı ve hayalî üyelik reddedilir. PLACED/UNPLACED/HELD sayımı ayrıdır.
- 18 SBS etiketi mevcut M01–M18 kimliklerine açık eşlenir. `fit` ortak yoluna bağlanan kontrol otomatik aktarımı, elle atamayı, taşımayı, optimizasyonu ve kayıt yüklemeyi kapsar. PP/RR/SS/TT ve alt güverte UNKNOWN kalır.
- 180° türetilmiş koordinatlar, kaynak/hedef imzaları, profil kimliği, izin kapsamı, imzalı pay ve hedef sonucu kaydedilir. Kaynak palet değişmez. Başarısız hedeflerin payları ve ret nedenleri de saklanır.
- Uçak çiziminde tek sabit metre ölçeği kullanılır. Yerel Y → uçak X, yerel X → eksi uçak Z; iki tarafta da aynı eksen dönüşümü uygulanır. Bu, ikinci bir palet aynalaması değildir. Uçak ayrıntılarındaki dönüş ve yük merkezi kabul edilen koordinatlarla eşleşir.
- Excel, çağıranın eski raporuna güvenmeden yeniden doğrular. Profil/revizyon/hash, doğrulama sürümü, bütünlük, güncellik, varsayımlar ve operasyonel UNKNOWN eklenir. Eski kabul çıktısı engellenir; geçersiz çıktı DIAGNOSTIC olarak adlandırılır. Uçak JSON çıktısı tam doğrulama raporlarını ve dönüş kayıtlarını içerir.
- Kaynak kayıt büyümesi sınandı. Her PMC kendi parça kapsamını, ilgili özgün satırları, kapsam dışındaki parça hesaplarını ve üst kaynak imzalarını taşır. Tam plan aktarım öncesi doğrulanır. Kaynak plan her PMC'ye bütünüyle çoğaltılmaz.

Dosya listesi: [changed-files.txt](changed-files.txt).

## C01–C10 kapsamı

| Kontrol | Uygulama ve sınır |
|---|---|
| C01 | Manifest, kimlik, ölçü, sayısal değer, palet sahibi ve kayıt tutarlılığı; bilinen çelişki FAIL |
| C02 | Gerçek temas yüzeyi ve yatay yön; eksik izin UNKNOWN, yasak izin FAIL |
| C03 | Her yükseklikte dört kenar ayak izi |
| C04 | Bağımsız 3D hacim çakışması; yüzey teması serbest; Long modelde bilinen çarpışma FAIL |
| C05 | Eş düzlem temas yüzeylerinin birleşimi, tam kapsama, destek zinciri ve istif izni; mekanik onay içermez |
| C06 | 85 mm simülasyon kuralı ile donanım/fiziksel datum UNKNOWN ayrı |
| C07 | Tüm kutu aralığında parça parça doğrusal minimum tavan; imzalı mm payı |
| C08 | Kaynak ve hedef ayrı değerlendirilir; 18 SBS, 0°/izinli varsayımsal 180°; diğer hedefler UNKNOWN |
| C09 | Standart komşu işgali/uygunsuz referans reddi; Long rezervasyonları fiziksel parça olarak tekrar sayılmaz |
| C10 | Operasyonel ve mekanik uygunluk UNKNOWN; `operationalApproved:false` |

## Gerçek test sonuçları

`VITE_BASE_PATH=/boeing-747-cargo-planner/ npm run build` başarılı. Ardından `node --test tests/*.test.mjs`: **224 test, 224 PASS, 0 FAIL, 0 skipped, 0 cancelled**. Bu sayı 161 mevcut test + 40 P03 kabul testi + onaylanan 23 P03.1 testidir. T17, sahibin talimatı nedeniyle uygulanmadı; test gibi sayılmadı. Son test çıktısı [regression.tap](evidence/regression.tap), derleme [build.log](evidence/build.txt).

[40 testlik sayısal matris](acceptance-matrix.md) ve [beklenenler/tüm gerçek raporlar](evidence/40-acceptance-reports.json) ayrı verildi. İhlal tespit eden geometrik FAIL, ilgili kabul testinin başarılı sonucu olabilir.

| P03.1 senaryoları | Gerçek çalıştırma yolu | Sonuç |
|---|---|---|
| T01 | Gerçek standart worker; eski motorun ürettiği iki parçalı üst taşma, zorunlu kapıda ret | PASS |
| T02 | Gerçek AI worker; geçersiz alternatif ret; Long ayrı araştırma sınıfı | PASS |
| T03 | React PmcPlanner + gerçek AI worker: apply çağrısı reddedildi, önceki sahne korundu | PASS |
| T04–T08 | Gerçek import/place: yanlış taraf, açık dönüş izni, bekleyen liste ve imzalı hedef payı | PASS |
| T09 | Gerçek optimize; kilitli denge paleti korunarak PMC uygun tarafa gerçekten atandı; yanlış kilitli hedef reddi | PASS |
| T10 | Gerçek çizim dönüşümü ve ayrıntı verisi; iki tarafta orta hatta yakınlık, kayıt değiştirilince ret | PASS |
| T11–T13 | Üyelik kaybı/yinelenme/koordinat çelişkisi | PASS |
| T14 | Gerçek snapshot genişletme ve restore kapısı, kaynak profil korunur | PASS |
| T15–T16 | Gerçek Excel üretimi: eski sonuç ret, bozuk sonuç DIAGNOSTIC | PASS |
| T17 | Otomatik panel açılması | Sahip talimatıyla kapsam dışında |
| T18 | Gerçek PmcPlanner DOM: etkilenen ID doğru SVG kutusunu seçer; panel kapalı kalır | PASS |
| T19–T24 | Arka/alt hedef UNKNOWN, kilitler, Long çarpışma, komşu işgali, ayrı durumlar, yerel PASS/hedef FAIL | PASS |

Ek sentetik ölçüm: 100 satır / 200 istek / 30 PMC aktarımı, yaklaşık 1,53 saniye; uçak kayıt boyutu 921.196 bayt. Bu süre tek yerel ölçümdür, performans garantisi değildir. [Ölçüm](evidence/large-transfer.json).

## Gerçek tarayıcı gösterimleri

Masaüstü 1600×1000 ve mobil 390×844 boyutlarında kontrol edildi. Mobilde belge genişliği 390 px; yatay sayfa taşması görülmedi. Tarayıcı konsolunda son kontrolde hata yoktu. Boyut override'ı sonunda sıfırlandı.

- A: 1/1 parça, yerel PASS, +436 mm, operasyonel doğrulanmadı.
- B: 3/3 parça, üç kat, alt destek zinciri REF:1 → REF:2 → REF:3, %100 geometrik destek, +660,26 mm minimum pay.
- C: ABL 0° için −864,38 mm FAIL; varsayımsal 180° için +436 mm PASS. Kaynak x/y=85/85 mm, türetilmiş x/y=1503,4/2240 mm. Gerçek fiziksel dönme izni UNKNOWN. Ayrı C sentetik kaydı açık simülasyon izniyle üretildi ve uçakta 180° / dönüştürülmüş yük merkezi gösterildi.
- A'nın gerçek aktarım düğmesiyle eklenen PMC otomatik ABR'ye atandı. ABL'ye elle taşıma reddedildi ve ABR ataması kaldı.
- D: kontrollü 2436 mm yüksekliğe ait −0,38 mm kontur ihlali; panel otomatik açılmadı. Elle açılan C07 içindeki ID doğru kırmızı kutuyu seçti. Kabul ret mesajı mevcut hata alanında göründü.
- E: profilsiz geçmiş plan kabul edilmedi, inceleme görünümü ve yeniden hesaplama açıklaması gösterildi. Geçersiz AI alternatifini koruma kontrolü gerçek React/worker entegrasyon testidir; tarayıcıda canlı AI servisiyle gösterilmiş sayılmıyor.

Ekranlar: [A](evidence/p031-A-standard.jpg), [B](evidence/p031-B-support.jpg), [yanlış hedef](evidence/p031-C-wrong-side.jpg), [varsayımsal dönüş](evidence/p031-C-rotated.jpg), [elle atama reddi](evidence/p031-C-manual-rejected.jpg), [uçakta kayıtlı dönüş](evidence/p031-C-aircraft-final.jpg), [D](evidence/p031-D-invalid.jpg), [E](evidence/p031-E-history.jpg), [mobil](evidence/p031-mobile.jpg).

![Son önizleme](evidence/p031-overview-final.jpg)

## Açık sınırlar ve yayın durumu

SBS geometrisi kabul edilmiş geliştirme simülasyonudur. Kontrollü operatör konturu, boyuna uygulanabilirlik, fiziksel datum, donanım, ölçüm toleransı, gerçek yüklü PMC döndürme izni, mukavemet, bağlama, yük aktarımı ve uçak ağırlık/denge onayı çözülmedi. G05/G06 kısmi kalır. RR 2150/2200 mm çelişkisi kapanmadı. PP/RR/SS/TT, alt güverte ve Long standart transferi için yeni geometri uydurulmadı.

Gerçek müşteri verisi kullanılmadı; üretim veritabanı, paylaşım, Site yayını veya GitHub main değiştirilmedi. Eski profilsiz ithal PMC kayıtları geometri PASS kazanmaz; mevcut veri korunur ve doğrulanmış atama için kaynaktan yeniden hesaplama gerekir. Yeni 180° izin arayüzü ve yeni hedef görseli, tasarım/davranış değişikliği gerektirdiğinden eklenmedi.

Yerel önizlemeyi yeniden başlatmak için proje kökünde:

```sh
npm run build
node scripts/p031-evidence.mjs
CARGO_AI_PREVIEW_PORT=5191 CARGO_AI_PREVIEW_FIXTURES=docs/p031/evidence/preview-fixtures.json npm run preview:ai -- --mock
```

Yayın ve main entegrasyonu için sahibin tamamlanmış uygulamayı inceleyip açık onay vermesi beklenir. P04 başlatılmadı.
