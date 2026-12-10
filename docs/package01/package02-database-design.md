# D05 · Package 02 veritabanı entegrasyonu taslağı

## Var olan sınır

Cargo Planner Private Plans projesinde \`public.cargo_projects\` ve \`cargo_sites_private.worker_credential\`, \`account_links\`, \`project_viewers\`, \`project_presence\`, \`profile_display_name_aliases\` salt okunur şema metadata'sında doğrulandı. Bu tablolar uygulama planları ve kimlik/paylaşım alanındadır. Worker mevcut Supabase Edge Function geçişini sürdürür. Paket 01 kapsamında hiçbir üretim kaydı, şema, Edge Function, yetki, RLS veya sır yazılmadı. Aşağıdaki kayıtlar Package 02 tasarımıdır.

| Önerilen varlık | İçerik ve ilişki |
|---|---|
| Uçak modelleri | Model kimliği, üretici, mevcut ölçü ve kaynak ilişkileri |
| Konfigürasyonlar | Model FK, güverte ve yük düzeni, geometri/ağırlık kural setlerinin seçimi |
| Tescil uygulanabilirliği | Konfigürasyon/revizyon ve tescil ilişkisi. Etkinlik ve kanıt ayrı alanlar. |
| ULD tipleri | Kimlik, nominal ölçüler, birim, destek/ofset durumu, kaynak |
| Kontur profilleri | Konfigürasyon/ULD bağlamı ve şekil ailesi. Çatı, alt duvar ve boyuna kapsam ayrı. |
| Sıralı kontur noktaları | Revizyon FK, dizi/segment rolü ve ordinal. \`(revision, role, ordinal)\` benzersiz. Dışa aktarılan diziler ordinal sırasına göre. |
| Uçak pozisyonları | Güverte, istasyon, taraf, slot kimliği, kontur ve ULD uygulanabilirliği |
| Pozisyona özel limitler | Miktar, birim, koşul, kanıt, durum, varsa açık simülasyon seçim kararı. Birbiriyle çelişen kaynak değerler ayrı kalır. |
| Mühendislik kuralları | Tür, kapsam, birim, onay durumu, değişmez kural revizyonu |
| Teknik kaynaklar | Belge sürümü, sayfa/figür, kanıt sınıfı, kaynak dosya hash'i |
| Profil revizyonları | \`(profile_id, revision)\`, şema sürümü, kanonik hash, yayın kapsamı, üretim tarihi ve onay kaydı |
| Açık sorular ve geliştirme fazları | R13 soru kimliği, ilgili varlık/kural, kanıt boşluğu, faz ve kapanış kararı |
| Doğrulama kontrolleri ve kabul testleri | Sürüm, kontrol kimliği, girdi fikstürü kimliği ve beklenen statü/pay |
| Onay ve karar geçmişi | Yetkili aktör, karar, kapsam, gerekçe ve referans. Yayınlama ile operasyonel kabul ayrı alanlar. |

## Runtime entegrasyonu

\`\`\`mermaid
sequenceDiagram
    participant U as Planlama oturumu
    participant R as Profil sicili
    participant P as DB sağlayıcısı
    participant E as Motor ve doğrulayıcı
    U->>R: Kimlik, revizyon, güvenilir hash
    R->>P: Bir revizyon yükle
    P-->>R: Sıralı snapshot verisi
    R->>R: Kimlik, şema, SHA-256 ve dondurma
    R-->>U: İmzalı değişmez snapshot
    U->>E: Aynı snapshot ile hesapla
\`\`\`

Gelecekteki sağlayıcı, \`getProfile(id, revision)\` ile JSON biçiminde snapshot verir. \`loadProfileSnapshot\` çağıranın güvenilen yayın kaydından aldığı hash'i karşılaştırır, ardından doğrulanmış kopyayı dondurur. Sağlayıcı için Package 01'de DB uygulaması yoktur. V1 imza uyumluluğu için mevcut sayı serileştirmesi, kaynak kanıt alanları, diziler ve null alanları korunur. V2 şema gerekiyorsa V1 geçmiş doğrulaması için zaman içinde çözümlenebilir kalır. Aynı ID ve revizyonla iki farklı içerik yayımlanamaz.

Çalışma başlangıcı profil/revizyon/hash'i sabitler. Worker sınırında yapılandırılmış kopya veya aynı doğrulanmış immutable yerel veri kullanılır. Geometri döngülerinde ağ çağrısı yapılmaz. İlk dikey kesitte tek bir simülasyon profili yükleme, kabul, geçmiş ve dışa aktarma zinciri baştan sona doğrulanır. Diğer kapsamlar, farklı datum veya algoritma ihtiyaçları ve yeni uçak modelleri ayrı kabul çalışması gerektirir.

Dönüşüm sırası mevcut kaynakları kataloglamak, kanıt ve varsayımları ayrıştırmak, yazıma kapalı geliştirme kopyasına karşı paralel çıktı karşılaştırmak, sonra kontrollü yeni revizyon ile kabul testi çalıştırmaktır. Taslak ve yayın iş akışı için rol kontrolü sunucu sınırında tasarlanır. Kaynak belgelerine veya taslak teknik kayıtlara doğrudan tarayıcı yazımı gerekmez. Yayın değişikliğinde eski referansların çözümlenmesi ve tek bir hesapta snapshot'ın değişmemesi Package 02 kabul şartlarıdır.
