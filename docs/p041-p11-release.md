# P04.1–P11 — Yerleşim kalitesi ve doğrulama

Temel sürüm: ChatGPT Sites V64 (`16130e4`). V60 GitHub kaynakları, V64'ün
yerine geçmez. Bu çalışma mevcut yerleşim motorunu korur.

| Aşama | İncelenen/eklenen çalışma |
|---|---|
| P04.1 | Onaylı model adaylarında taban doluluğu ve en büyük boş taban dikdörtgeni. Mevcut aramadan sonra kalan bütçeyle iki taban öncelikli aday; daha iyi görünen ancak mevcut öneriyi gerileten aday kabul edilmez. |
| P05 | Tekrarlanabilir çevrimdışı A/B ölçümü: `node scripts/benchmark-floor-quality.mjs`. Aynı girdiler, bağımsız geometri kontrolü, tekrarlı süre ölçümü; yalnızca sentetik girdiler. |
| P06 | Mevcut uyumlu ölçü/izin kümeleri ve eş genişlikli adaylar. |
| P07 | Mevcut yüzey teması ve boşluk skoru; yeni taban ölçüsü hacim doluluğu ile aynı şey değildir. |
| P08 | Mevcut sınırlı sök/yeniden yerleştir araması; kilitli parçalar ve destek zincirleri korunur. |
| P09 | Mevcut uzamsal indeksin, tam taramayla eş yerleşim veren regresyon testi. Ölçülemeyen hız kazanımı iddia edilmez. |
| P10 | Mevcut geometrik destek ve verilmiş statik sınır kontrolleri; ambalaj dayanımı ve operasyon uygunluğu doğrulanmış sayılmaz. |
| P11 | Mevcut 3D boşluk ve destek yüzeyi adayları, P03 denetiminden geçmeden seçilemez. |

Yeni ölçümler görüntüleme özetindedir; kayıt veya aktarım şemasına girmez.
Büyük taban örneklerinde boş dikdörtgen ölçümü atlanabilir; yüzde yine gösterilir.
AWB akışının arama sırası ve doğrulama imzaları değiştirilmez. Uzun yük,
özel taşma, eski motor ve kayıtlı planlar kendi mevcut yollarında kalır.
TEST 3/4 gerçek kayıtları ve BD-001/002 kaynak verileri bu sentetik paketin
bir parçası değildir. Testler uçuşa veya gerçek yüklemeye onay vermez.

## Sürüm kapısı

Sites derlemesi ve 477 uygulama testi geçti; GitHub Pages alt-yol derlemesi
kendi 1 testiyle ayrıca geçti. 19 eş girdili sentetik A/B karşılaştırmasında
parça kaybı, gereksiz PMC artışı veya model ihlali görülmedi. Bir örnekte aynı
parça/PMC ve taban oranıyla en büyük boş dikdörtgen 0,789 → 0,855 m² oldu.
Diğer 18 örneğin taban ölçümleri değişmedi. Bu bir genel optimum iddiası değil.
Chromium'da izole örnek projede yerleştirme, “En dengeli” önizlemesi ve
“Plana dön” kontrolü yeni ölçülerle çalıştı; üretim listeleri kullanılmadı.
