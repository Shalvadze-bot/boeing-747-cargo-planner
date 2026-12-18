# Standart PMC karşılaştırması

- `npm run test:benchmark` mevcut çözücüyü altı sentetik girdide kayıtlı referans ile karşılaştırır. Belirli bir sürüm için `npm run test:benchmark -- 124` kullanılır. Desteklenmeyen sürüm veya farklı plan başarısız sayılır.
- `npm run benchmark:versions -- --output /tmp/sonuc.json` yerel Sites geçmişindeki motorları ve çalışma kopyasını yeniden ölçer. Geçmiş kaynakları Git nesne deposunda bulunmalıdır. Yalnızca güvenilen sürümler kullanılmalıdır.
- Yeni sürümde `--version 126 --previous <V125-Sites-commit-SHA>` ekleyin. Gerçek senaryolar için `--input /özel/dizin/cases.json` kullanın. JSON içindeki full, garment ve industrial girdilerinin her biri rows ve config içerir. Müşteri girdilerini depoya eklemeyin.
- Bir ısınma ve üç ölçüm turu yapılır. Sıra her turda ters çevrilir. Yalnızca çözüm süresi ölçülür. Karşılaştırma aynı profil ve girdi özetlerini gerektirir. Destek, istif, geometri, parça kimlikleri veya tekrarlanabilirlik kontrolü başarısızsa rapor üretilmez.
- Plan değiştiğinde ölçütleri ve gerilemeleri inceleyin. Süre medyanı hem %25 hem 50 ms artarsa yeniden ölçün. Süre uyarısı tek başına kalite hatası sayılmaz. Bilinmeyen ağırlıkla merkez sonucu verilmez.
- Tam raporu inceleyip onayladıktan sonra worker/benchmark-history.json dosyasını güncelleyin. Bu dosya yalnızca yöneticiye sunulur. Eksik sentetik raporu canlıya taşımayın. Komutlar kendiliğinden yayın yapmaz.
