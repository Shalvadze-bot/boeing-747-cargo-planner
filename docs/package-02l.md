# 02-L • Kayıt ve geri dönüş

## Yayın

1. V54'ün erişim ayarlarını ve önceki sürümünü koruyun. Mevcut kayıtların tamamını `supabase/checks/02jk.sql` ile karşılaştırın.
2. `20261213070000_native_project_writes.sql` dosyasını tek işlemde uygulayın. Var olan belgeleri topluca dönüştürmez. Bundan sonra denetim için `supabase/checks/02l.sql` kullanın.
3. `CARGO_SAVE_SCOPE=all`, `CARGO_SPLIT_READS=on` ve `CARGO_NATIVE_WRITES=on` ile yayımlayın. Eski sekmelerden gelen tam planlar sürüm ve sahiplik kontrolünden geçer.
4. İlk yazmada ana satırdaki eski belge yerini küçük bir başvuruya bırakır. Güncel plan, geçmiş ve arşiv özel tablolarda kalır. Başvuruyu tek başına yedeklemeyin. Kurtarma için proje ve erişim kayıtlarıyla birlikte cargo_split ve cargo_pilot şemalarını aynı tutarlı yedekte tutun.

## Geri dönüş

- Önce `CARGO_NATIVE_WRITES=compat` ile aynı sürümü yeniden yayımlayın. Diğer iki ayarı koruyun. Bu yol V54'ün sıkıştırılmış yazma biçimini kullanır. Veritabanındaki uyumluluk işlevi yeni arşiv girdilerini sırasını koruyarak ekler. Toplam arşiv yeniden gönderilmez.
- Uygulamanın V54 sürümüne dönmek gerekirse veritabanındaki 02-L okuyucularını ve ilk iki ayarı koruyun. V54 büyük kayıtları okuyabilir. Kendi yazma sınırına takılan düzenlemeler için compat yolunu kullanın.
- V53 veya 02-J/K öncesindeki veritabanı işlevlerine doğrudan dönmeyin. Yeni başvurular, ilgili tablolar ve okuyucular birlikte çalışır. Güncel kayıtların üstüne eski yedek yazmayın.
- Geri dönüşten önce ve sonra 02-L denetiminde tüm listelerin kapsandığını, bütünlük kontrollerinin geçtiğini ve bekleyen işlem kalmadığını doğrulayın.

## Boyut

1.900.000 baytlık toplam arşivli belge sınırı yeni kayıt yolunda uygulanmaz. Tarayıcı isteği başına 2.000.000 bayt, sıkıştırılmış etkin optimizasyon geçmişi için 820.000 bayt ve sunucu işleme sınırları geçerlidir. Ayrı kayıtlarla büyüyen arşiv bu iki kotaya dahil edilmez.
