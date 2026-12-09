> 🇬🇧 **English:** [README.md](README.md) · 🇹🇷 Türkçe (bu sayfa)

# Kino

Kino, Windows 11 x64 için arkadaşlarla özel ekran paylaşımı uygulaması.

## Arkadaş grubuyla internetten yayın

1. Aynı arkadaş grubu ZIP’ini yayıncıya ve izleyicilere ver. Herkes ZIP’i bir klasöre çıkarıp `Kino.exe` dosyasını açar ve bir görünen ad seçer.
2. Yayıncı **Yayın Başlat** ile pencereyi veya monitörü ve yayına gidecek ses kaynaklarını seçer. **Yayın ağı → İnternet** seçiliyken **Yayını Başlat** düğmesine basar.
3. Kino özel EasyTier ağını açarken Windows yönetici izni ister. İzin penceresi onaylandıktan sonra yayıncı ekrandaki **altı haneli kodu** arkadaşlarına gönderir.
4. İzleyiciler **Yayına Katıl** alanına kodu girer. Gerekirse Windows ağ iznini onaylar. Yayın, sohbet ve izleyici listesi aynı pencerede açılır.
5. **Yayını Bitir** düğmesine basınca kod geçersiz olur. EasyTier sanal ağı Kino’den çıkıldığında kapanır.

Arkadaşına doğrudan verdiğin **kurulum** paketi (`Kino-<sürüm>-win-x64-kurulum.zip`) arkadaş grubunun ağ anahtarını içerir; yalnızca gruba katılmasını istediğin kişilere ver. GitHub Releases'teki güncelleme paketi anahtarsızdır. Farklı grubun paketini kullanan kişiler aynı ağa katılmaz.

Kino, Piko’nun da kullandığı EasyTier 2.6.4 motoruyla özel bir sanal ağ kurar. Oda araması, yayın, sohbet ve izleyici listesi bu ağ içinde çalışır. EasyTier ilk bağlantıları kurmak için topluluk düğümlerini kullanır. Bağlantının durumuna göre veri doğrudan veya bu düğümler üzerinden taşınabilir. [EasyTier sanal ağ bağlantısı](https://doc.easytier.cn/en/guide/network/networking-without-public-ip.html)

## Yayın ayarları

Yayın sırasında görüntü kaynağı, çözünürlük, kare hızı, ses kaynakları ve sohbet katmanı değiştirilebilir. Ses listesinde bir uygulama görünmüyorsa o uygulamada ses çal ve **Yenile** düğmesine bas.

Hazırlıktaki **Dengeli** profil 1080p / 30 FPS kullanır. Hızlı oyunlar için **Oyun** (1080p / 60 FPS), daha düşük yük ve upload için **Hafif** (720p / 30 FPS) seçilebilir. Oynatıcının altındaki çözünürlük, FPS ve hız bilgisi gerçek izleyici bağlantılarından ölçülür. Birden fazla izleyici varsa hız toplam gönderimdir; ayrıntılar üzerine gelince görünür. Yayın her izleyiciye ayrı gönderildiğinden izleyici sayısı yükü ve upload ihtiyacını artırır.

Kino destekleyen cihazlarda H264 kodlamasını tercih eder. Görüntü gönderimi çözünürlük ve FPS'e göre sınırlandırılır; izleyicilerin toplam video bütçesi 24 Mb/sn'dir. Bağlantı yetersizse WebRTC gönderim hızını düşürür. Donanım kodlayıcı bulunmayan cihazlarda yazılımsal kodlama kullanılabilir.

**Yayını Dinle** ile kendi yayınının yerel oynatıcısını açıp sesini ayarlayabilirsin. Oynatıcı her yayında sessiz başlar. **Ses Kaynakları** bölümündeki düğmeler izleyiciye giden karışımı yönetir.

Normal kaynak önizlemesi ek video kodlamaz. **İzleyici testi**, kodlanmış görüntü ve sesi yerel olarak kontrol etmek içindir; tekrar basınca kapanır. Bu test internetin karşı ucundaki bağlantı kalitesini ölçmez.

## Tam ekran oyunlar ve sohbet

Listede görünmeyen bir oyun için **Yenile** ile pencere listesini güncelle veya oyunun bulunduğu monitörü seç. Windows'ta bulunup normal yakalama listesinde bulunmayan pencereler için **ekranın tamamı** etiketli seçenek gösterilir. Bu seçenek yalnız oyunu değil, monitördeki diğer pencereleri de paylaşır. Oyun simge durumundaysa yayında oyun görüntüsü oluşması için oyuna geri dön.

**Sohbet ayarları → Sohbet Katmanı** ile yazıları aç, konumu ve ekranı seç. Otomatik ekran seçimi pencerenin bulunduğu monitörü izler. Katman fareyi ve oyun klavyesini tutmaz. Oyun üzerindeki sohbet için **kenarlıksız tam ekran** kullan; gerçek özel tam ekranın üzerinde normal masaüstü katmanı görünmeyebilir. [Windows tam ekran ve katman davranışı](https://devblogs.microsoft.com/directx/demystifying-full-screen-optimizations/)

Oynatıcıdaki **Sinema modu** görüntüyü büyütür; **Tam ekran** düğmesi sohbetle birlikte tüm ekranı kullanır. Kino içindeyken **T** sinema modunu, **F** tam ekranı değiştirir. **Enter** sohbeti açar ve mesaj alanına geçer; mesajı Enter ile gönder. Yazı alanındayken harf kısayolları devreye girmez. Bunlar Kino penceresinin kısayollarıdır; oyun oynarken tuşlarını devralmaz.

Yeni gelen sohbet mesajında kısa ve düşük seviyeli ses çalar. **Sohbet ayarları** içinden kapatılabilir, seviyesi ayarlanabilir ve denenebilir. Kendi mesajların ve geçmiş mesajlar için ses çalmaz. Bu tercihler yeniden açıldığında korunur.

**Yerel ağ** modu yerleşik oda sunucusu ve yerel davet bağlantısıyla çalışır.

## Kaynaktan çalıştırma ve paketleme

Node.js, CMake, Visual Studio C++ Build Tools ve Windows SDK gerekir.

```powershell
npm ci
npm run build:native
npm run package
```

Paketleme varsayılan olarak komşu `hamachi-project` klasöründeki `artifacts/Nexora-0.5.2-win-x64` motor paketini kullanır. Gerekirse başka bir Piko proje klasörünün yolunu `SEYIR_PIKO_PATH` değişkenine ver.

Grup ayarı ilk paketlemede `%LOCALAPPDATA%\Seyir\friend-group-v2.json` dosyasında oluşturulur. Sonraki paketler aynı grubu kullanır. Ayrı bir arkadaş grubu paketi oluşturmak için `SEYIR_GROUP_FILE` değişkenine farklı bir dosya yolu ver. Motorun ikili dosyaları, eşleşen kaynak arşivleri ve üçüncü taraf lisansları ZIP’in içindedir.

`npm run package` anahtarlı portable klasörü üretir; `npm run setup` bundan **kurucu** yapar (`Kino-<sürüm>-Setup-kurulum.exe`) — arkadaşına doğrudan vereceğin, çift tıkla kurulan setup budur. `npm run release` ise GitHub Releases'e konacak **anahtarsız** güncelleme paketini (`Kino-<sürüm>-win-x64.zip` + `manifest.json`) üretir. Kurucu per-user kurar (`%LOCALAPPDATA%\Kino`) ve yönetici gerektirmez.

## Otomatik güncelleme

Kino, güncellemeleri herkese açık `0x7839332f/kino` deposundan alır. Arkadaş grubu anahtarı hiçbir güncelleme paketine girmez; kullanıcının veri klasöründe kalır ve güncellemeler ona dokunmaz. Arkadaşın yalnızca **ilk kurulumu** (anahtarlı `...-kurulum.zip`) senden doğrudan alır; sonraki sürümler uygulama içinden iner. Yeni sürüm yayımlama adımları: [docs/2026-11-30-github-guncelleme.md](docs/2026-11-30-github-guncelleme.md).

`npm test` oda, davet kodu, özel ağ adayları, medya ayarları, ses kuyrukları ve monitör eşlemesini sınar. `npm run test:audio` Windows uygulama sesini, `npm run test:desktop` yerel ağda iki gerçek izleyiciyle masaüstü yayınını, `npm run test:cinema` tam ekran sohbeti ve ayarların kalıcılığını, `npm run test:capture` ikinci monitörde gerçek pencere/ekran yakalamayı sınar. `npm run test:performance` dinamik gerçek pencereyi doğrudan, bir ve üç yerel kodlama testiyle ölçer; `SEYIR_PERF_SECONDS` her aşamanın ölçüm süresini belirler. Paketlenmiş EasyTier modunu iki ayrı Windows cihazıyla test etmek için yukarıdaki internet daveti adımlarını izle.
