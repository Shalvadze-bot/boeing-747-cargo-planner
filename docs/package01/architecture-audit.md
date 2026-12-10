# D01 ve D03 · Mimari denetim ve kaynak yapısı

10 Aralık 2026 · Cargo Planner Research & Engineering Lab

## Başlangıç

Çalışma, kullanıcının verdiği ChatGPT Sites projesinin V45 kaynağı `90a4a4d2f84e3bf8f6892cdc98290ca2d23887b7` üzerinden yapıldı. GitHub `main` ve `HEAD`, `7b5401597b8455f11ff5f95b39d25212fdcf6691` ile eşleşiyordu. İki tabanın `src/`, `worker/`, `tests/`, derleme betikleri ve paket sözleşmesi karşılaştırıldı. Uygulama dosyaları aynıydı. Tracking manifestindeki Site proje kimlikleri farklıydı. Yayımlanmamış geliştirme kopyasının manifesti kendi Site kimliğini taşır.

| Kaynak | İnceleme |
|---|---|
| R13 + Ek 01 | Yönetici özeti, ilgili teknik bölümler ve Ek 01 motor mimarisi okunarak uygulama ile karşılaştırıldı. Raporun geri kalanı bu kapsamda yeniden denetlenmedi. |
| Geometry Engine Analiz V1.0, 10 Aralık | Geometri, profil ayrımı, datum ve teknik kanıt bölümleri okundu. Analiz, P03.1 öncesindeki kodu anlatır. Güncel hedef doğrulaması için V45 ve P03.1 teslimi esas alındı. |
| R13 Açık Soru Sicili | 56 soruluk sicil ve özellikle G01–G12, P01–P06, A01–A05 incelendi. |
| P03.1 Validation Enforcement | `docs/p031/README.md`, `docs/p031/acceptance-matrix.md`, mevcut P03/P03.1 kaynak ve testleri okundu. |
| Güncel GitHub ve Sites | Kaynak, Worker, manifestler, yayın ayarları ve testler yerel checkout'larda incelendi. |
| Geometry Validator V1.1 Technical Specification R11, Cargo Planner Code Architecture, Mathematical Model Framework, P03 Master Development Prompt V2.0 | Bu adlarla istenen özgün belgeler doğrulanabilir biçimde bulunamadı. Erişilebilen V1.0 analizindeki atıflar ve depodaki kabul ölçütleri kullanıldı. |
| Orijinal `contour-check.html` | Ham belge erişilemedi. Depoda kayıtlı 500 kaynak çifti, eski kaynak modül dosya hash'i ve yayımlanmış profil kimliği bağımsız olarak yeniden hesaplandı. |

## Sorumluluk haritası

| Mevcut giriş | Taban sorumluluğu ve bağlantılar | Paket 01 sınırı |
|---|---|---|
| `PmcPlanner.jsx` | Girdi, oturum kaydı, Worker, AI kabulü, geçmiş, P03 raporu, profil kenar çubuğu, tablo, çıktı, transfer ve dış sohbet köprüsü | Girdi ve geçmiş hook'ları, Worker yaşam döngüsü, P03 değerlendirmesi, çıktı/transfer ve bağımsız sunum parçaları. Planner sonuç seçimini, AI kabul anını ve kompozisyonu koordine eder. |
| `App.jsx` | PMC/uçak gezinmesi, uçak kayıtları, tek sekme yazma kontrolü, atama, optimum öneri, demo kurtarma, sahne, diyaloglar ve sohbet bağlamı | Görünüm yüzeyi, kayıt/sekme eşzamanlaması, sürükleme ve JSON çıktısı ayrıldı. Atama ve diyalogların sahipliği App'te devam eder. |
| `CloudPlanGate.jsx`, `ProjectActivity.jsx` | Kimlikli proje listesi, açık proje, bulut kaydı, erişim, eşzamanlılık, paylaşım ve presence | Proje sınırı kendi modüllerinde. Browser aynı `/api/projects` sözleşmesini kullanır. |
| `pmc-engine.mjs`, `pmc-worker.mjs`, `pmc-ai-worker.mjs`, `pmc-search-strategies.mjs` | Mevcut cm motoru, girdi normalizasyonu, standart ve AI aday yürütmesi | Tek satır normalizasyonu, standart/AI/manuel Long çağrılarıyla paylaşılır. Arama stratejileri, diziler ve kısıtlar aynı yürütme yolunda. |
| `pmc-long-cargo.mjs`, `pmc-long-balance.mjs` | Yön/hizalama adayları, sınırlar, komşu hücreler, destek, yerleşim araması, denge ve çıktı | Beş alt modül ve eski giriş noktası. Denge hesapları mevcut denge modülünde. |
| `engine.mjs`, `aircraft-geometry.mjs`, `AircraftScene.jsx`, `pmc-aircraft.mjs` | Şematik atama, yerleşim optimizasyonu, görselleştirme ve onaylı simülasyon koordinat aktarımı | Model, slotlar ve limitler yerel kataloğa bağlı. `fit` ve hedef kapısı kullanımı sürer. |
| `geometry/`, `profiles/`, `pmc-right-contour.mjs` | Çakışma/destek ve koordinat yardımcıları, araştırma profilleri, cm tabanlı canlı kontur | cm ve araştırma arayüzleri korunur. Profil veri çözümleme merkezi sicilden gelir. |
| `p03/geometry`, `p03/validation`, `p03/adapters`, kabul kapıları | Kaynağa karşı mm geometri tekrar kontrolü, giriş imzası, profil, hedef, güncellik ve rapor | Profil/hashing uyumluluk girişleri yeni ortak katmana yönlenir. Bağımsız kontrol ve kabul koşulları kendi modüllerinde. |
| `PmcPlanView`, `PmcScene`, `P03Panel`, `LongCargoDetails` | Sahne, seçim, kolay okunur plan ve tanı; doğrudan kontur / sonuç okuması | Mevcut geometri adaptörlerinden okumaya devam eder. CSS ve P03 paneli değiştirilmedi. |
| `plan-history.mjs`, `demo-recovery.mjs`, `pmc-workbook.mjs` | Browser geçmişi, sürüm 1 kurtarma, XLSX çıktısı ve doğrulama | Mevcut wire formatı, isimler ve kabul kontrolü korunur. |
| `worker/index.js`, `worker/ai-route.mjs`, `worker/chat-route.mjs` | Sites kimliği, projeye erişim ve özel Supabase Edge Function. AI ve sohbet edit izni ve server-side bütçe | Sunucu ve veritabanı sınırı aynı dosyalarda. |

Taban borcu, tek bileşende biriken etkiler ve birden fazla teknik kayıt yoluydu. Canlı cm kontur, P02 JSON kaynak kayıtları, P03 hash'li mm görünümü ve uçak şeması farklı amaçlar taşıyordu. P03 taban boyutları ile canlı cm tabanı yineleniyordu. Sahnede de nominal boyut sabitleri vardı. Açık nokta olan fiziksel datum ve farklı kayıt kapsamları nedeniyle bu profiller teknik olarak birleştirilemezdi. Kayıtların kaynağı birleştirildi ve mevcut görünümleri korunarak ayrı çözüm yolları tanımlandı. Statik göreli import/re-export taraması `src` ve `worker` altında tabanda 71 modül / 164 bağlantı, teslimde 97 modül / 238 bağlantı buldu. İki ağaçta da döngü bulunmadı. Tarama dinamik URL ve Worker oluşturmayı kapsamadı.

## Önce ve sonra

| Giriş | Önce satır / bayt | Sonra satır / bayt |
|---|---:|---:|
| `src/PmcPlanner.jsx` | 556 / 45.746 | 321 / 26.654 |
| `src/App.jsx` | 153 / 31.232 | 142 / 25.283 |
| `src/pmc-long-cargo.mjs` | 529 / 26.659 | 66 / 5.368 |

Tabanda bu sorumluluklar düz `src/` girişleri ve mevcut `geometry/`, `p03/`, `packing/`, `profiles/` dizinleri arasındaydı. Teslimde eski giriş noktaları ve alttaki yeni yapı birlikte çalışır.

| Yeni yer | Sorumluluk |
|---|---|
| `features/pmc/CargoManifestTable.jsx`, `PmcPresentation.jsx` | Yük tablosu, kontur kesiti, araç çubuğu ve plan özeti |
| `features/pmc/use-cargo-manifest.mjs` | Satır kimliği, renk, yön düzenlemesi, içe aktarma, mevcut kayıt ve başlangıç ayarları |
| `features/pmc/use-packing-worker.mjs` | Worker, zaman aşımı, iptal, güncellik ve standart aday kapısı |
| `features/pmc/use-pmc-assessment.mjs`, `use-pmc-history.mjs` | Bağımsız inceleme raporu, eski planın kayıt ve yeniden doğrulaması |
| `features/pmc/plan-actions.mjs` | Doğrulamalı Excel ve PMC aktarım formu |
| `features/aircraft/AircraftCanvas.jsx`, `use-aircraft-drag.mjs` | 3D/üstten/dağılım sunumu, işaretçi etkileşimi |
| `features/aircraft/use-aircraft-persistence.mjs`, `aircraft-export.mjs` | Çakışmalı sekmelerde kayıt koruması, uçak JSON çıktısı ve raporları |
| `packing/long-cargo/geometry-bounds.mjs`, `occupancy.mjs` | Dış sınırlar, komşu hücre rezervasyonu, taşma çıktısı |
| `packing/long-cargo/candidates.mjs`, `placement-search.mjs`, `alignment.mjs` | Aday yönler ve ankrajlar, mevcut arama ve destek, grup hizalaması ve mevcut denge entegrasyonu |
| `profiles/local/`, `local-profile-provider.mjs`, `profile-registry.mjs`, `profile-snapshot.mjs`, `profile-hash.mjs` | Yerel veri, katalog, kimlik çözümleme, doğrulama/dondurma, kanonik SHA-256 |
| `engineering/contracts.mjs` | Mevcut veri şekilleri ve cm/mm sınırları için JSDoc sözleşmeleri |

## Kalıcılık ve bilinen borç

- `cargo-pmc-v1` cm tabanlı satırlar ve ayarları saklar. Uçak ve kurtarma kayıtları `demo-recovery.mjs`, PMC ve uçak geçmişleri `plan-history.mjs` üzerinden korunur. Cloud payload `version: 1` olarak kalır. Uçak ataması hedef kimliği, dönüş, imzalar ve mm koordinatlar taşır. Excel ve JSON kendi mevcut plan ve tanı sınıflarını kullanır.
- Şematik uçak sınırları ana güvertede pozisyon başına 6.000 kg / 260 cm, alt güvertede 2.000 kg / 150 cm örnek değerleridir. TC-MCZ kaydındaki ana güverte pozisyon limitleri ve RR çatışması ayrı kaynak kanıtıdır. P03 SBS yön kontrolü şematik hedef kimliklerini kullanır. Elde olmayan gerçek operasyon limitleri ve arka/alt güverte geometrisi UNKNOWN kalır.
- Mevcut standart üreticinin bazı yükseltilmiş taşma adaylarını önermesi ile P03.1'in tüm yüksekliklerde kenar payı uygulaması arasındaki fark önceki T01'de kayıtlıdır. Kapı bu adayları reddeder. Refaktör, bu ayrı davranışları korudu.
- Görsel profilin erişilebilirlik metninde taban payının “yalnızca tabanda” olduğu ifadesi tabanda zaten vardı. P03'ün dört kenarı tüm yüksekliklerde kontrol etmesi sürer. Kullanıcının davranış ve arayüzü koruma talebi nedeniyle metin Package 01'de değiştirilmedi.
- Kullanıcı, yükseltilmiş PMC kenar rayının içindeki gömülü yerleşim hakkında saha gözlemi bildirdi. P02/P06 açık kalır. Fiziksel ray boşluğu, tolerans, destek ofseti ve çizim datumu için yeni izin veya varsayılan ofset tanımlanmadı.
- Uçak atama, demo işlemleri ve diyalogların bir kısmı hâlâ App'te. Runtime profil seçimi, kaynak yayın onay akışı ve daha küçük derleme parçaları sonraki kararlar için açıktır. Vite, derleme sırasında mevcut 500 kB üstü parça uyarısını vermeyi sürdürür.
