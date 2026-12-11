# Otomatik dengeli PMC aktarımı — yerel inceleme

Durum: ayrı geliştirme kopyasında tamamlandı; yayınlanmadı. Temel Sites sürümü V47, kaynak `d1ebf2cdd6044736ad06f409c0e50228aa1bef5b`. Başlangıçta GitHub main `8be7d5a433c61de2113328014e4f177bbad23f7b` olarak doğrulandı.

## Davranış

Mevcut “Ekle ve uçakta göster” işlemi yeni paletleri tek bir grup olarak değerlendirir. Önceki tüm konumlar, yerleştirilmemiş eski yükler, dolu ve boş kilitler korunur. Yalnızca yeni gelen paletler boş, kilitsiz konumlarda aranır.

Öncelik dengeli yerleştirilebilen yeni palet sayısıdır. Aynı sayıda palet içeren adaylar boyuna ve sol–sağ denge yakınlığıyla sıralanır. Her yerleştirme sayısı için 64 aday saklanan sınırlı arama kullanılır; en iyi çözüm garantisi verilmez. Geometri her aday hedef için bağımsız kontrol edilir, son plan ayrıca tüm kısıtlarla yeniden doğrulanır. Mevcut genel “Yerleşim öner” algoritması değişmez.

Kapasite, kontur veya denge nedeniyle yer bulunamazsa yeni paletler yük listesinde/bekleyenlerde tutulur. Mevcut planın dengesi yeni paletlerle düzeltilemiyorsa eski plan değiştirilmez ve mevcut uyarısı gizlenmez. Geçersiz mevcut geometri aktarımı engeller. Dönüş izinleri kendiliğinden genişletilmez; kaynak parçaların düzeni değişmez.

## Doğrulama

- Tam test paketi: **287/287 geçti**, sıfır atlanan test. Bunlardan 12'si yeni dengeleme testidir.
- Pages alt yolu için derleme ve test paketi geçti. Sites kök yolu için ayrıca derleme ve 4/4 paketleme/Worker testi geçti.
- Gerçek yerel tarayıcı: yeni 4 paleti mevcut düğmeyle aktar, kaydet, yeniden aç → 4/4 yerleşti, denge uygun; boyuna değer %50,30, sol–sağ fark %0.
- Gerçek yerel tarayıcı: 2 mevcut palet üzerine 4 yeni palet aktar, kaydet, yeniden aç → 6/6 yerleşti. Eski iki konum ve yük verisi aynı, M09 kilidi ve boş M12 rezervasyonu aynı; denge uygun.
- 39 parçalık özel örnek: önceden onaylanmış dönüş izinleriyle her hedef tekrar doğrulandı; yeni yerleştirme araması 10/10 paleti yaklaşık 835 ms içinde yerleştirdi. Boyuna değer %48,46, sol–sağ fark %4,60; parça düzeni aynı. Tarayıcıda 10/10 ve “Uygun” doğrulandı. Bu deney mevcut canlı planı yeniden yerleştirmedi; ayrı boş plan kullandı.
- Aynı 39 parçalık girdilerin sıfırdan aktarımı, varsayılan bilinmeyen palet dönüş izniyle: 39 parça/10 palet yük listesinde korundu, 10 palet bekliyor. Test brüt ağırlıkları, yeni paketleme gruplarının bilinen yükü + palet başına 100 kg varsayımıdır. Bu durum başarılı tam aktarım olarak sayılmadı. Tüm hedefleri yalnızca aynı tarafta doğrulanan bir yük için denge sağlanamadığında izin uydurulmaz.
- 200 şematik gelen paletle yalnızca denge araması yaklaşık 1,78 saniye: 22 yerleştirildi, 178 bekliyor. Bu ölçüm PMC geometri hazırlığı dahil uçtan uca süre değildir.
- 25 JSX/CSS dosyasının 24'ü birebir aynı. App.jsx'te yalnızca mevcut aktarım bildiriminin metni değişti; JSX, panel davranışı, stiller ve yerleşim aynı.

Özel veri, ekran görüntüleri ve test günlükleri kaynak deposu dışında kardeş `auto-balance-evidence-2026-12-11` klasöründe tutulur. Üretim veritabanına yazılmadı; Sites sürümü kaydedilmedi/yayınlanmadı; GitHub main değiştirilmedi.

## Yeniden çalıştırma

```sh
VITE_BASE_PATH=/boeing-747-cargo-planner/ npm run build
node --test tests/*.test.mjs
npm run build
node --test tests/sites-worker.test.mjs
```

Sonuçlar mevcut örnek simülasyon limitlerine aittir; operasyonel ağırlık merkezi veya uçuş onayı değildir. Yayın için kullanıcı onayı bekleniyor.
