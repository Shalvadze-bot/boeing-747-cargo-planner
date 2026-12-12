# 02-O ve 02-P

## Kayıt yolu

800.000 baytı aşan bulut değişiklikleri en çok 480.000 ham baytlık parçalara bölünür. Tek tarayıcı isteği için 2.000.000 baytlık denetim korunur. Bir değişiklik paketi en fazla 3.600.000 bayttır. Bu sayı veritabanındaki tüm liste ve arşivin boyutunu belirtmez. Bağlı projenin sıkıştırılmış etkin geçmiş sınırı 2.200.000 bayttır. Bağlanmamış taslaklarda sınır 820.000 bayt kalır. Tarayıcı kotaları, açılmış veri ve sunucu tarafındaki diğer boyut kontrolleri de geçerlidir.

Parçalar yalnızca imzalı Sites oturumundan gelen kullanıcı adına, Worker kimlik doğrulaması ve proje sahipliği kontrolünden sonra saklanır. Son parçada boyut, sıra ve SHA-256 denetlenir. Önceki sürüm kontrolü ve asıl kayıt işlemi yine standart bulut yolu üzerinden gerçekleşir. Yarım parçaların geçerliliği 30 dakikadır. Süresi geçenler sonraki aktarımda temizlenir. Yanıtın kaybolması halinde güncellemeler aynı istek kimliğiyle yeniden gönderilir. Yeni liste oluştururken yanıt kaybolursa yeniden oluşturmadan önce yük listesini kontrol edin.

## Yedek ve kurtarma

İlk kurulumda tüm listeler, sonraki başarılı içerik ve ad değişikliklerinde yeni sürümler aynı PostgreSQL veritabanında erişimi kapalı cargo_vault şemasına kaydedilir. Aynı içerik ve arşiv önekleri paylaşılır. Otomatik silme yoktur. Depolama tüketimini izleyin. Bunlar veritabanının tamamının kaybına karşı ayrı bir ortam yedeği sağlamaz.

Yetkili veritabanı yöneticisi supabase/checks/02op.sql ile güncel kayıtları doğrular. Seçilen proje kimliğini parametre olarak bağlayıp yalnızca ilgili sürümleri listeleyin. Geri yükleme için istenen sürümü ve yeni bir ad kullanın. Önce ayrı test ortamında deneyin.

```sql
select seq,taken,n from cargo_vault.snapshots where project=$1 order by seq desc;
select cargo_vault.restore_copy($1,$2);
```

İkinci sorgudaki parametreler sırasıyla sürüm numarası ve yeni liste adıdır. İşlem önce özeti ve arşiv zincirini doğrular. Kopya özgün sahibine açılır. Önceki paylaşım izinleri kopyaya aktarılmaz. Erişim, üyelik ve kimlik bilgileri geri yüklenmez. Sonucu 02op.sql ile tekrar denetleyin. supabase/checks/02p-local-test.sql yalnızca geçici test veritabanında çalıştırılır.

## Geri dönüş

Sites V58 yeniden yayınlanabilir. Mevcut veri biçimi ve eski okuyucu korunmuştur. V58 büyük listeleri okuyabilir ancak önceki düzenleme sınırlarını uygular. Bekleyen büyük yüklemeleri önce tamamlayın. Kayıtlar, yedekler ve veritabanı şemaları silinmez. V58 ile yedekleme çalışmaya devam eder.

Yalnızca yedekleme hatası kayıtları durduruyorsa yetkili yönetici aşağıdaki işlemi ayrı olarak yapabilir. Devre dışıyken ara sürümler yedeklenmez.

```sql
alter table public.cargo_projects disable trigger cargo_vault_after_save;
```

Sorun giderilince güncel kayıtları aynı işlemde tekrar eşitleyin ve 02op.sql sonucunu doğrulayın.

```sql
begin;
alter table public.cargo_projects enable trigger cargo_vault_after_save;
select cargo_vault.capture(p) from public.cargo_projects p;
commit;
```
