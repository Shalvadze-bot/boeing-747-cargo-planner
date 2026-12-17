# V86 · Cihaz bazlı oturum

Beni bu cihazda hatırla varsayılan olarak kapalıdır. Önceki oturumlar ve normal girişler en fazla bir saat sürer. OTP yine altı hane, 10 dakika, beş denemedir. Yeni tercih her tarayıcı profili ve alan adı için ayrıdır.

Sunucu, seçili girişte doğrulanmış oturum kimliğini 365 günlük kayan süreyle kaydeder. Bir sonraki korumalı istekten önce veya sekme yeniden görünür olunca kısa ömürlü erişim belirtecinin süresi kontrol edilir. Yenileme gerektiğinde aynı kaynaktan POST yapılır. Yenileme belirteci AES-GCM ile şifrelenmiş, kaynağa bağlı Secure, HttpOnly, SameSite=Strict çerezinde tutulur. Anahtar sunucunun mevcut gizli değerinden türetilir. Bu değeri değiştirmek hatırlanan cihazlarda yeniden giriş gerektirir. Üyelik, yetki ve Supabase oturumu kontrolleri korunur. Oturumu yenilemek bir kargo yazma isteğini tekrarlamaz.

Çıkış yalnız bu oturumu sonlandırır. Abone erişimini kapatmak ilgili tüm oturumların kayıtlarını iptal eder. Aynı yük listesinin eşzamanlı değişikliklerinde mevcut kayıt sürümü denetimi devam eder. Sağlayıcı, tarayıcı veya cihaz politikaları daha erken giriş gerektirebilir.

V85'e dönüş için önce önceki site sürümünü yayımla, sonra rollback-remember-v86.sql dosyasını tek işlem olarak uygula. Bu geri dönüşte hatırlanan cihazların tekrar kod alması gerekir. Yük listelerinde ve sahiplikte dönüşüm yoktur.
