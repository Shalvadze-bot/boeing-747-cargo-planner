# D04 · Birleşik Teknik Profil Sicili

## Katalog ve kabul yolu

```mermaid
flowchart TD
    A["Yerel profil sağlayıcısı"] --> B["Birleşik profil sicili"]
    B --> C["Sürüm ve hash ile sabitlenen snapshot"]
    C --> D["cm uyumluluk geometrisi"]
    C --> E["Bağımsız mm doğrulayıcı"]
    D --> F["Standart, Long Cargo ve çizim"]
    F --> G["Kabul kapıları"]
    E --> G
    G --> H["Plan, geçmiş, aktarım ve Excel"]
```

`profiles/local-profile-provider.mjs` katalog ile yayımlanmış profil snapshot'larını sağlar. Her bilinen revizyon modül yüklenirken sabitlenmiş SHA-256 ile denetlenir ve iç nesneler dahil dondurulur. `listAvailableProfiles()`, `getProfile(id, revision)`, `resolveProfile({id, revision, hash})` ve `loadProfileSnapshot(reference, provider?)` ortak girişlerdir. `getProfile`, P03'ün mevcut kimlik ve revizyonla inceleme yolunu korur. Kabul ve geçmiş akışları ilgili imzayı ayrıca doğrular. Dış sağlayıcı bağımlılığı yalnızca yükleme adımındadır. Geçersiz tarihsel kimlik veya hash ile yeni profil varsayılmaz.

| Kimlik veya varlık | Uygulamadaki kapsam |
|---|---|
| A330-243F modeli | Kimlik ve metre cinsinden mevcut çizim boyutları |
| `a330-243f-schematic` rev.1 | Mevcut şematik konfigürasyon, kaynak ve uçak slotları. Gerçek tescil uygulanabilirliği UNKNOWN. |
| `PMC` ULD | 96 × 125 in fiziksel tip, 2438,4 × 3175 mm ve 2268,4 × 3005 mm net taban |
| `a330f-curved-v36` rev.1 | Aktif bombeli ZX-11 geliştirme simülasyonu. 500 nokta, 2436 mm maksimum ve 1079,2 mm üst düz bölüm. |
| `legacy-zx11` rev.1 | Tarihsel doğrusal simülasyon |
| `tc-mcz-a330-243f-sbs` rev.1 | Tescille ilişkili kaynak ölçüleri ve pozisyon kanıtı, çözümlenmiş çatı yok |
| `tc-mcz-a330-243f-sbs-conditional` rev.1 | Ayrı varsayımlı, kademeli SBS araştırması |
| Pozisyon, limit, kural, kaynak ve revizyon | Slot kimliği ve tarafı, şematik limitler, kayıtlı araştırma limitleri, uygulanmış veya bekleyen kural, kanıt referansları ve içerik imzası ayrı alanlardır. |

P02'nin tarihsel araştırma görünümü, özgün `{id, revision}` sözleşmesini korur. Yalnızca bu görünümde, argüman verilmediğinde tarihsel ZX-11 döner. Koşullu araştırma görünümü TC-MCZ uygulanabilirliğini kaynak kayıttan devralır. P03'ün önceki serialize edilmiş görünümü daha dar alanlara sahipti. İki görünüm aynı kaynaklardan üretilir ve eski dört P03 hash'i korunur. Profilsiz eski plan yalnızca inceleme kapsamını korur. Desteklenen geçmiş plan, imzalı referans ve güncel kısıtlarla tekrar değerlendirilir.

## Veri sözleşmesi

| Düzlem / veri | Birim ve kural |
|---|---|
| Fiziksel PMC altı | X en, Y boy, Z yukarı. Kargo destek yüzeyine fiziksel fark bilinmiyor. |
| Kargo destek düzlemi | P03 yerel mm, standart ve Long Cargo uyumluluk katmanı cm. Dönüşüm `geometry/coordinates.mjs` ve P03 adaptörlerinde. |
| Kullanılabilir ayak izi | 85 mm × dört kenar, tüm standart yükseklikler, `ALL_HEIGHTS`. Matematiksel sınır teması izinli, fiziksel tolerans açık. |
| Kontur çizimi | Kaynak çiftleri orijinal cm çizim ekseni ve sırada. Çatı için sıraya bağlı parça parça doğrusal sorgu. Geri dönen alt duvar yalnızca çizim zarfında. Gerçek fiziksel datum null. |
| Uçak pozisyonu | Hedef ID, yan, kaynak palet, kabul edilen rijit dönüş ve mm dönüş kaydı. 180° mevcut simülasyon izniyle kullanılabilir, fiili döndürme izni UNKNOWN. |
| Görselleştirme | Ayrı çizim koordinatları ve ölçek. P03 kabulü sahne koordinatlarına dayanmaz. |
| Manifest, yerleşim, palet planı | Ürün/parça kimliği, boyutlar ve yön/istif izinleri korunur. Birim ve y yerel/küresel uyumluluğu değişmez. |
| Doğrulama raporu ve uçak ataması | Geometri durumları PASS, FAIL, UNKNOWN, NOT_APPLICABLE. Tamamlanma ve operasyonel onay bağımsız alanlar. \`operationalApproved:false\`. |

30 mm düşey pay, yayınlanmış profil JSON'una eklenen bir sayı değildir. Mevcut kural kataloğunda \`active:false, proposedMm:30, appliedMm:0\` olarak kalır. Fiziksel destek ve çizim ofsetleri null'dır. Sahip onayı olmadan yeni mühendislik kuralı veya dönüş yetkisi etkinleşmez.

## Kontur ve hash uyumluluğu

- Sıralı çift başına \`round(cm * 100)\` ile tam sayı \`x,z\` metni, çiftler arası \`;\` kullanılarak FNV-1a yeniden hesaplandı. **500 nokta, \`3380b24a\`**. Bu değer kaynak veriyi kapsar.
- Aktif tam profil, yayımlanan \`canonicalJson\` sıralı nesne anahtarları, sıra koruyan diziler ve sayı serileştirmesi üzerinden SHA-256 **\`0c5a5f6929c77da552ee7eac6f07becfa23322a9b242cbae931d8cfdac5e9f56\`**. \`node:crypto\` ile bağımsız kontrol edildi.
- Profil kanıt alanındaki \`src/geometry/v36-curved-profile.mjs\` ve dosya SHA-256 kaydı P03.1 taban revizyonuna aittir. Taban dosyasının hash'i doğrulandı. Sayısal kaynak blokları \`profiles/local/v36-contour-source.mjs\` dosyasına taşındı. Kaynak referansı kendi tarihi bağlamıyla korunur. Böylece aynı revizyon altında yeni bir teknik veri veya hash atanmadı.
- \`pmc-right-contour.mjs\`, \`aircraft-profile.mjs\`, \`profiles/aircraft-profiles.mjs\`, \`profiles/pmc-deck.mjs\` ve P03 sicil/hashing modülleri önceki import yollarını korur. Üreticinin cm interpolasyonu ve bağımsız doğrulayıcının mm karar adımları ayrı çalışır.
