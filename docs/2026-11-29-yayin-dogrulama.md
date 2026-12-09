# Seyir 0.5.0 doğrulama notları

İstek: tek izleyicide bir süre sonra artan bilgisayar yükü, düşük görüntü kalitesi, listede bulunmayan tam ekran oyunlar, sinema ve tam ekranda sohbet, oyun üzerinde mesajlar, kısa mesaj sesi ve grafit/turuncu görünüm.

## Saptanan nedenler ve değişiklik

- Eski kaynak önizlemesi sessizken bile ek bir WebRTC kodlayıcı/çözücü çalıştırıyordu. Şimdi doğrudan kaynak oynatılır; kodlanmış **İzleyici testi** açılıp kapatılabilir.
- Çözünürlük/FPS kontrolleri sadece yakalama kaynağına uygulanıyordu. Eski yerel testte 1904×992 / 60 FPS kaynak VP8 yazılım kodlamasıyla 350×182'ye düşüyordu. Yeni gönderici ayarları H264'ü tercih eder, çözünürlüğü korur ve kare/bit hızını yönetir. Dengeli başlangıç 1080p / 30 FPS'tir.
- Ses işleyicisi kaynak çıkarıldıktan sonra sürekli `true` döndürüyordu. Artık bitiş mesajıyla işlemci sonlanır ve port kapanır.
- Native PCM her parçada sınırsız IPC kuyruğuna ekleniyordu. Yeni taşıma 80 ms ana kuyruk, tek onaysız paket ve 80 ms işleyici kuyruğuyla sınırlandırıldı. Eski oturum onayı yeni kaynağı açamaz.
- Pencere kaynaklarında monitör bilgisi boş olabiliyordu. Native HWND/monitör eşlemesi ve açıkça tüm ekran olduğu yazan monitör alternatifi eklendi. Katman ekranı otomatik veya elle seçilebilir.

## Gerçek uygulama kontrolleri

- Kaynaktan açılmış gerçek Electron arayüzünde yayıncı + iki ayrı izleyici: pencere/monitör görüntüsü, native uygulama tonu, yerel dinleme sesinin bağımsızlığı, kaynak değiştirme, çözünürlük/FPS, sohbet, ad değişikliği, izleyici listesi, katman ve oda kapatma geçti.
- Sinema, gerçek Fullscreen API ile tam ekran, Enter ile paneli açma ve mesaj gönderme, metin yazarken F/T'nin kısayol olmaması, Esc odağı, uzun Türkçe ad/mesaj ve 800×650 pencere denendi.
- Mesaj sesi gerçek Windows süreç sesi kaydında karşıdan mesaj gelince duyulabilir sinyal verdi; kendi mesajında sinyal üretmedi. OfflineAudioContext ölçümü 150 ms'den kısa ve düşük seviyeli tonu doğruladı. Ses tercihi uygulama kapatılıp açılınca korundu.
- İkinci monitörde (1080×1920, negatif Y konumu) gerçek pencere yakalama, simge durumunda monitör alternatifi, otomatik katman konumu ve ekranı elle değiştirme geçti.
- 21 birim/regresyon testi: odalar/kodlar/ICE/Unicode, medya bütçesi/istatistik/fallback, işleyici sonlanması, 20 saniye durmuş renderer, eski ACK, bölünmüş PCM çerçevesi ve kapatma.
- Bağımsız kod incelemesinde engelleyici bulgu çıkmadı. İşlem sürerken kaynak seçiminin yanlış görünmesi ve yeni bağlanan ekran listesinin yenilenmemesi düzeltildi.

## Performans ölçümü

Windows üzerinde hareketli gerçek pencere, NVIDIA GeForce RTX 5070 Ti + AMD iGPU. Test fixture'ı da aynı Electron uygulamasında çizilir; aşağıdaki CPU yüzdeleri fixture dahil `app.getAppMetrics()` toplamıdır. Eski ve yeni ölçüm farklı FPS/kodlayıcı ayarları kullandığından kesin bir CPU azalma yüzdesi çıkarılmaz.

60 saniyelik her aşamada:

| Senaryo | Kaydedilen görüntü | Kodlayıcı | Ortalama hız | Sınırlama |
| --- | --- | --- | --- | --- |
| Bir kodlanmış yerel izleyici | 1904×992, 30.00 FPS | NVIDIA donanım H264 | 7.57 Mb/sn | Yok |
| Üç kodlanmış yerel izleyici | Her biri 1904×992, 30.00 FPS | NVIDIA donanım H264 | Her biri 7.56–7.70 Mb/sn | Yok |

240 saniyelik tek kodlanmış izleyici örneğinde 1904×992 / 29.99 FPS, 7.65 Mb/sn ve kare başına 2.95 ms kodlama gözlendi; kalite sınırlaması yoktu. Renderer çalışma belleği 60. saniyede 130.96 MiB, 120. saniyede 131.02 MiB, 180. saniyede 131.14 MiB ve 240. saniyede 131.26 MiB idi. Isınma sonrasında sürekli bellek artışı gözlenmedi. Bu örnek saatler süren oyun yayını için garanti değildir.

Paket üzerinden 60 FPS hedefli oyun profili de hareketli kaynakla denendi: 1904×992, yaklaşık 57 FPS, donanım H264 ve kalite sınırlaması olmadan görüntü gitti. Hedef FPS; kaynağın çizimi, cihaz ve bağlantıya göre değişebilir.

Ham çıktılar `dist/qa/performance-2026-11-29.txt`, `dist/qa/performance-single-viewer-2026-11-29.txt` ve `dist/qa/performance-game-60fps-2026-11-29.txt` içindedir. Native Release derlemesi ve 21 test yeniden geçti.

## Paket doğrulaması

`dist/Seyir-0.5.0-friends-win-x64.zip` (174.0 MiB) oluşturuldu. İçindeki Seyir.exe normal uygulama akışıyla açıldı. İki izleyicili masaüstü/ses testi, sinema/tam ekran sohbet/gerçek mesaj sesi/ayarların kalıcılığı ve gerçek ikinci monitörde yakalama/katman/fallback testleri paket üzerinden geçti. Uygulama dosyaları ve native yardımcılar kaynak çıktılarıyla hash karşılaştırmasında eşleşti. ZIP girişleri doğrulandı. Arkadaş grubu ayarı ve EasyTier ikili dosyaları önceki grupla aynı kaldı.

## Doğrulama sınırları

Bu oturumda TF2'nin gerçek özel tam ekran görüntüsüyle test yapılmadı. Native pencere ve monitör davranışı gerçek ayrı süreçli pencereyle test edildi. Kenarlıksız tam ekran oyun üzerinde normal masaüstü katmanı kullanılabilir; gerçek özel tam ekran için oyun içi çizim entegrasyonu yapılmadı. [Microsoft tam ekran açıklaması](https://devblogs.microsoft.com/directx/demystifying-full-screen-optimizations/)

Farklı ağdaki ikinci fiziksel cihazla bu sürüme özel yeni internet testi yapılmadı; özel EasyTier bağlantı mantığı korunuyor. Donanım kodlama bu bilgisayarda gözlendi; her bilgisayarda aynı kodlayıcı garantisi yoktur. Kullanıcının süresi bilinmeyen tek izleyici kasılması birebir yeniden üretilemedi; bilinen birikim yolları ve gereksiz işlem giderildi.
