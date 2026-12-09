# Kino — GitHub ile otomatik güncelleme

Kino, güncellemeleri herkese açık bir GitHub deposundan (`0x7839332f/kino`) alır.
Arkadaş grubu anahtarı hiçbir zaman bu depoya girmez; anahtar kullanıcının veri
klasöründe durur ve güncellemeler ona dokunmaz.

## İki paket türü

`npm run package` ve `npm run release` iki ayrı paket üretir:

| Dosya | Komut | Anahtar | Ne için |
| --- | --- | --- | --- |
| `Kino-<sürüm>-Setup-kurulum.exe` | `npm run package` + `npm run setup` | **Var** | Arkadaşına **doğrudan** verdiğin kurulum (çift tıkla kurar) |
| `Kino-<sürüm>-win-x64.zip` | `npm run release` | Yok | GitHub Releases'e konan, uygulama içi **güncelleme** paketi |
| `Kino-<sürüm>-Setup.exe` | `npm run setup dist/Kino-<sürüm>-win-x64` | Yok | İsteğe bağlı: GitHub'dan yeni kuranlar için (anahtarı ayrıca içe aktarır) |

Kurucu (`Setup.exe`) **per-user** kurar (`%LOCALAPPDATA%\Kino`), yönetici gerektirmez;
Başlat menüsü ve masaüstü kısayolu ile kaldırıcı ekler. Uygulama içi güncelleme aynı
klasöre yazdığı için kurucu ile güncelleme birbirine karışmaz.

İlk kez: arkadaşına `...-Setup-kurulum.exe` dosyasını Discord/dosya aktarımıyla gönder.
Çift tıklayıp kurar; kurulumda anahtar, uygulamanın veri klasörüne (`%APPDATA%\Kino`)
kopyalanır. Sonraki her güncelleme GitHub'daki anahtarsız paketten iner ve bu anahtara dokunmaz.

> Anahtarlı kurucu (`...-Setup-kurulum.exe`) herkese açık repoya **konmaz**. Sadece anahtarsız
> `Kino-<sürüm>-win-x64.zip` ve `manifest.json` yayımlanır (istersen anahtarsız `...-Setup.exe` de).

## İlk kurulum (bir kez)

1. GitHub'da **herkese açık** bir repo aç: `0x7839332f/kino`.
2. Depo adını değiştireceksen `updater.cjs` içindeki `DEFAULT_REPO` değerini ve
   `scripts/publish-release.cjs` içindeki `REPO` değerini güncelle. (Şu an `0x7839332f/kino`.)
3. `npm run package` sonrası `npm run setup` ile anahtarlı kurucuyu üret:
   `dist/Kino-<sürüm>-Setup-kurulum.exe`. Bunu arkadaşına **doğrudan** gönder
   (herkese açık repoya koyma). O çift tıklayıp kurar; güncellemeleri uygulama içinden alır.

## Yeni sürüm yayımlama

1. `package.json` içindeki `version` değerini artır (ör. `0.7.0` → `0.7.1`).
2. Native değiştiyse `npm run build:native`.
3. Testler: `npm test` ve gerekiyorsa `npm run test:cinema`, `npm run test:desktop`.
4. Anahtarsız paketi üret: **`npm run release`** (PowerShell'de).
   Bu komut `dist/Kino-<sürüm>-win-x64.zip`, `dist/manifest.json` ve sha256 verir;
   pakette yanlışlıkla anahtar bulunursa durur.
5. GitHub Release oluştur (komutu `npm run release` çıktısı yazar):

   ```powershell
   gh release create v<sürüm> "dist\Kino-<sürüm>-win-x64.zip" "dist\manifest.json" --repo 0x7839332f/kino --title "Kino <sürüm>" --notes "Değişiklikler"
   ```

   `gh` yoksa: repo → Releases → Draft a new release → Tag `v<sürüm>` → iki dosyayı
   sürükle → Publish.

Yayımlandıktan sonra, arkadaşının açık uygulaması birkaç saniye içinde (veya profil
menüsündeki **Güncellemeleri denetle** ile) yeni sürümü görür. **Güncelle**'ye
basınca paket iner, sha256 doğrulanır, uygulama kapanıp dosyalar değişir ve yeniden açılır.

## Güvenlik notları

- Güncelleme yalnızca **sürüm numarası daha büyükse** ve indirilen paketin sha256'sı
  GitHub asset imzasıyla (veya `manifest.json` ile) **eşleşirse** kurulur. Eşleşmezse
  kurulmaz.
- Paket, uygulama klasörünün yanına açılır ve `robocopy` ile yerine taşınır; anahtarın
  bulunduğu veri klasörüne dokunulmaz.
- Repo herkese açıktır ama içinde grup anahtarı yoktur; anahtar yalnızca senin elden
  verdiğin ilk kurulumda ve kullanıcının kendi bilgisayarındadır.

## Doğrulananlar (2026-11-30)

- 25 birim/regresyon testi (5'i güncelleyici) geçti.
- Gerçek paketlenmiş **0.7.0** kurulumu, yerel bir sahte GitHub sürümünden (0.7.1)
  kendini güncelledi: indirme, sha256 doğrulama, çalışan exe kilidini bekleme,
  dosya değişimi ve yeniden başlatma. Kurulumdaki anahtar silindi, veri klasöründeki
  anahtar korundu.
- Anahtarlı kurulum paketinde grup anahtarı var ve yerelle eşleşiyor; anahtarsız
  sürüm paketinde grup anahtarı **yok**.
- Gerçek ağdaki ikinci fiziksel cihazla GitHub güncellemesi bu oturumda denenmedi;
  mekanizma yerel sahte sürümle doğrulandı.
