# P04 · Otomatik PMC yerleşimi

## Kullanım

Standart modda **Paletlere yerleştir** birden fazla planı yerel hesaplama işçisinde karşılaştırır. Motor seçimi, yeni hesap veya dış AI çağrısı gerekmez. Kayıtlı geçerli bir plan açıldığında konumları korunur. Yeni bir hesaplama yapmak için mevcut düğmeyi kullanın.

Yatay düzlemde döndürme ve bir kutuyu yan yüzüne yatırma ayrı izinlerdir. Parça izni yük satırındaki varsayılanı geçersiz kılar. Yana yatırma izni olmayan parça dik kalır. Birden fazla yüzeye izin vermek bir yüzeyi zorunlu tutmaz. Bitmiş PMC'nin tamamını çevirmek de bağımsız bir izne bağlıdır.

## Yöntem ve sınırlar

- **04-A** · V59 temel motoru ve eski tek katlı V2'nin boş dikdörtgenleri bölme yöntemi karşılaştırıldı. V2'nin eski profil ve çıktı biçimi kullanılmıyor. Bağımsız, doğrulanabilir bir V3.1 uygulaması bulunamadı. Çok katlı arama güncel eğri ve mevcut 3D destek modeliyle çalışır.
- **04-B** · Her fiziksel parça için izinli yüzeyler ve yatay yönler hesaplanır. Karışık yön araması aynı satırdaki kutularda farklı yüzeyler deneyebilir. Özgün satırlar değişmez.
- **04-C** · Tam taban desteği zorunludur. Karşılaştırmada yükseklik / dar taban kenarı, yükseltilen yükler ve ağır kutuların hafif kutular üzerine binmesi kullanılır. Daha yüksek bir en büyük oran ancak daha hafif desteğin üzerinden tabana inen yükte, göreli merkez yüksekliği de azalıyorsa tercih edilebilir. Bu bir devrilme testi veya hızlanma sınırı değildir.
- **04-D** · Destekler eş düzlemde olmalı ve izinli yüzeylerin birleşimi tüm tabanı kaplamalıdır. Verilmiş istif kapasitesi için üstteki her yük, doğrudan ve dolaylı her destek yoluna muhafazakâr olarak tam ve bir kez sayılır. Ağırlığı eksik bir yükün sayısal sınırlı bir desteğe konulması kabul edilmez. Belirtilmemiş ambalaj dayanımı bilinmiyor.
- **04-E** · Her PMC için yük merkezi ayrı hesaplanır. Parça içindeki kütlenin düzgün dağıldığı varsayılır. Tam dara verisi yoksa hesap yalnızca yükün merkezidir. Eksik parça ağırlıkları sıfır sayılarak bir denge sonucu üretilmez. Tam hareket açıklığı bulunduğunda bütün palet yükü veya birbirine bağlı istifler birlikte ötelenebilir. Girilmiş brüt ve merkez sınırları kontrol edilemiyorsa yeni sonuç kabul edilmez.
- **04-F** · V59 ilk uygun yer araması, tek katlı boş alanlar, eşleşen şeritler, farklı parça sıralamaları, çok katlı yerleşim ve karışık yüzey denemeleri aynı kurallarla değerlendirilir. Süre yerine sabit iş sınırı kullanılır. Referans ve karışık denemelerde toplam 650.000 nokta, ek istif aramasında strateji başına 90.000 deneme vardır. Büyük listelerde karışık ek geçişler 80 parçaya, iki şeritli ek arama 12 farklı ene kadar uygulanır. Ana aramada tüm izinli yüzeyler denenebilir. Eksik kalan referans geçişi aday olmaz.
- **04-G** · Adaylar tekilleştirilir. Geçerli izinler, ölçüler, ağırlık ve istif sınırları, P03.1 geometrisi ve güncellik seçimden önce kontrol edilir. Önce yerleşen parça sayısı, eşitlikte uygun referansın palet sayısını aşmayan ve destek, şekil, yatay sapma ölçütlerini koruyan planlar değerlendirilir. İki tarafın konturuna uyum, palet sayısı ve denge seçimde kullanılır. Daha sıkı, daha dengeli ve daha fazla parça yerleştiren sonuçlar çakışabilir. Yalnızca seçilen sonuç kayda gider. En iyi çözüm garantisi yoktur.
- **04-H** · Aşağıdaki testler sabit girdilerle tekrarlanabilir. Özel yük listeleri ve kullanıcı bilgileri repoya alınmaz.
- **04-I** · Yeni hesaplarda motor sürümü `pmc-p04-r1` olarak kaydedilir. Yeni tablo, şema, kullanıcı arayüzü veya profil değişikliği yoktur. Eski hesaplar yeniden etiketlenmez. Uzun yük, elle konumlandırma, kayıtlı stratejilerin tekrarı ve uçak içindeki kilitler kendi yollarını korur. Uçak aktarımında nihai pozisyon ve izinler yeniden doğrulanır. Desteksiz taşma geçerli sayılamaz.

Geometri geçişi operasyonel uygunluk vermez. Sabitleme, ambalaj dayanımı, gerçek ağırlık merkezleri, uçak limitleri ve operatör onayı bağımsız kalır. Gerçek operasyon izinleri otomatik oluşturulmaz. Kullanıcının onaylamadığı 30 mm ilave pay etkinleştirilmedi.

## Tekrarlanabilir testler

```sh
node --test tests/p04-optimizer.test.mjs
node scripts/benchmark-p04.mjs
VITE_BASE_PATH=/boeing-747-cargo-planner/ npm run build
node --test tests/*.test.mjs
npm run build
node --test tests/sites-worker.test.mjs tests/p04-optimizer.test.mjs
```

GitHub Pages testi alt dizin derlemesini gerektirir. Sites yayını için son derleme kök dizine göre yapılır. Tarihsel uyumluluk testi için package-01a yönergesindeki değişmez P03.1 referansı kullanılır.

## Geri dönüş

Sorun görülürse Sites'ta arşivi bulunan V59 yeniden yayımlanabilir. Önce aktif sürümü ve eşzamanlı düzenlemeleri kontrol edin. V59 kaynak sürümü `34e2fbb686ea291e88ccbb63d29877b931e98290`. Veritabanını, kullanıcı izinlerini, geçmişi veya kilitleri silmeyin. V59 okuyucusuyla açma, aktarım, kilitler ve geometri kontrollerini tekrarlayın. GitHub kaydı ile Sites yayını bağımsızdır.
