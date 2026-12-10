# P03 sayısal kabul matrisi

Her satır özgün kabul fikstürüyle gerçek üretim doğrulayıcısını çalıştırır. İhlal bekleyen testte geometri FAIL olması, testin başarılı sonucudur. Tam raporlar: [40-acceptance-reports.json](evidence/40-acceptance-reports.json).

| Test | Senaryo | Ölçülen yerel / hedef durum | C07 payı (mm) | Test |
|---|---|---|---:|---|
| P03-T01 | Dört kenarda tam temas | PASS / — | 1035.6199999999994 | PASS |
| P03-T02 | Konturda +0,62 mm boşluk | PASS / — | 0.6199999999998909 | PASS |
| P03-T03 | Konturda −0,38 mm ihlal | FAIL / — | -0.38000000000010914 | PASS |
| P03-T04 | Sağ konumda doğru yön | PASS / PASS | 436 | PASS |
| P03-T05 | Aynı paletin sola aktarımı | PASS / FAIL | 436 | PASS |
| P03-T06 | Sola aktarımda varsayımsal 180° dönüş | PASS / PASS | 436 | PASS |
| P03-T07 | RR konumunda çelişen tavan ölçüleri | PASS / UNKNOWN | 436 | PASS |
| P03-T08 | 1 mm kenar ihlali | FAIL / — | 2336 | PASS |
| P03-T09 | Üst katta 1 mm kenar ihlali | FAIL / — | 2236 | PASS |
| P03-T10 | İki kutu arasında yüzey teması | PASS / — | 2336 | PASS |
| P03-T11 | Hacimsel çakışma | FAIL / — | 2336 | PASS |
| P03-T12 | Desteksiz yükseltilmiş kutu | FAIL / — | 2334 | PASS |
| P03-T13 | İkinci katın tam desteği | PASS / — | 2236 | PASS |
| P03-T14 | Üçüncü katın tam desteği | PASS / — | 2136 | PASS |
| P03-T15 | Yan yana iki desteğin birleşimi | PASS / — | 2236 | PASS |
| P03-T16 | Destekler arasında 10 mm boşluk | FAIL / — | 2236 | PASS |
| P03-T17 | Örtüşen destek yüzeylerinin birleşimi | FAIL / — | 2236 | PASS |
| P03-T18 | İstiflemeye kapalı alt kutu | FAIL / — | 2236 | PASS |
| P03-T19 | Alt kutunun istif izni bilinmiyor | UNKNOWN / — | 2236 | PASS |
| P03-T20 | İzinsiz yatay dönüş | FAIL / — | 2316 | PASS |
| P03-T21 | İzinsiz yan yatırma | FAIL / — | 2346 | PASS |
| P03-T22 | Kutu ölçüsünün değiştirilmesi | FAIL / — | 2336 | PASS |
| P03-T23 | Yinelenen fiziksel parça kimliği | FAIL / — | 2336 | PASS |
| P03-T24 | Hesaba katılmayan parça | FAIL / — | 2336 | PASS |
| P03-T25 | Açıkça yerleştirilmemiş parça | PASS / — | 2336 | PASS |
| P03-T26 | Boş plan | UNKNOWN / — | — | PASS |
| P03-T27 | Sonlu olmayan ve geçersiz sayılar | FAIL / — | — | PASS |
| P03-T28 | İç kırılma noktasında alçalan tavan | PASS / — | 2336 | PASS |
| P03-T29 | Kademeli tavanda tam sınır teması | PASS / — | 2336 | PASS |
| P03-T30 | 18 SBS konumunda yön eşlemesi | PASS / PASS | 436 | PASS |
| P03-T31 | İki kez 180° döndürme | PASS / PASS | 436 | PASS |
| P03-T32 | Bilinmeyen palet döndürme izni | PASS / PASS | 436 | PASS |
| P03-T33 | Profil içeriği ile kayıtlı imza uyuşmuyor | UNKNOWN / — | — | PASS |
| P03-T34 | Kargo değiştiğinde eskiyen rapor | PASS / — | 2336 | PASS |
| P03-T35 | Geçmiş planda tanımsız profil | UNKNOWN / — | — | PASS |
| P03-T36 | mm ve cm gidiş dönüşü | PASS / — | 2336 | PASS |
| P03-T37 | Fiziksel referans düzlemi bilinmiyor | PASS / — | 2336 | PASS |
| P03-T38 | Uzun yükün uçak konumuna aktarımı | UNKNOWN / UNKNOWN | 436 | PASS |
| P03-T39 | 30 mm düşey tampon devre dışı | PASS / — | 0.6199999999998909 | PASS |
| P03-T40 | Operasyonel onay sınırı | PASS / PASS | 2336 | PASS |
