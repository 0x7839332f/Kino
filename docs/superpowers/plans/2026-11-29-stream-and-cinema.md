# Seyir yayın performansı ve sinema modu

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans for integration. Independent media and native-capture investigations use superpowers:dispatching-parallel-agents.

**Goal:** Oyun yayını sürerken gereksiz yükü kaldırmak, kaynak seçimini iyileştirmek ve grafit/turuncu arayüzde tam ekranda sohbet etmek.

**Architecture:** Electron / WebRTC korunur. Ana önizleme doğrudan yakalanan akışı kullanır; kodlanmış yerel test kullanıcı açınca çalışır. Görüntü göndericileri çözünürlük/kare hızına uygun sınırlanır; ses işleyicileri kapatıldığında gerçekten sonlanır. Native pencere bilgisi kaynakları doğru monitöre eşler; Chromium'un sunmadığı pencereler için tüm ekran olduğu belirtilen monitör seçeneği sunulur.

**Tech Stack:** Electron 45, vanilla JavaScript/CSS, WebRTC, Windows C++17, Playwright.

**Spec:** Kullanıcının 2026-11-29 isteği ve bu dosyadaki kabul işleri.

## Global Constraints

- Windows ve mevcut özel EasyTier arkadaş grubu korunacak. Cloudflare/iPhone/depo yayını yok.
- Gerçek özel tam ekranın üzerinde Electron katmanı garantisi verilmeyecek; kenarlıksız tam ekran önerisi gösterilecek.
- Nötr grafit yüzeyler, sarıya yakın parlak turuncu vurgu. Yayın ve sohbet ana odak.
- Mevcut uygulama klasörü kullanılacak; Git deposu olmadığı için worktree/commit yok.
- Hiçbir grup anahtarı günlüğe veya rapora yazılmayacak.

## Review Focus

- Yayından çıkma, yeniden girme, kaynak değiştirme ve ses aç/kapa sonrasında medya kaynakları kapanmalı.
- Birden fazla izleyici yük ve upload bütçesini çoğaltır; ayarlar tüm göndericilere uygulanmalı.
- İki monitörde oyun penceresi ve sohbet katmanı aynı ekrana yönlenmeli.
- Tam ekranda Enter sohbeti açmalı, taslak/odak kaybolmamalı; yazarken kısayollar tetiklenmemeli.
- Uzun Türkçe ad/mesaj ve 800px pencere ana eylemleri taşırmamalı.

## Task 1: Ölçüm ve medya yaşam döngüsü

- [x] Eski sürümde dinamik gerçek pencere yakalayarak codec, kare ve CPU ölçümünü kaydet.
- [x] Ses worklet sonlandırma ve kuyruk sınırları için önce başarısız regresyon testi çalıştır.
- [x] RoomMedia.configureVideo(format), statistics(), isteğe bağlı monitorBroadcast(format) uygula.
- [x] H264 tercih/fallback, fps ve paylaşılan upload bütçesini gerçek WebRTC ile denetle.

## Task 2: Kaynaklar ve oyun katmanı

- [x] Kaynak/monitör eşlemesi, eksik pencere ve DPI koşulları için başarısız regresyon testleri çalıştır.
- [x] Native pencere/monitör listeleme, gerçek ekran kaynağına açık etiketli fallback uygula.
- [x] Katmanın ekranı ayarlanabilsin, tam ekran sınırı ve kenarlıksız kullanım açıklansın.
- [x] Native derleme ve gerçek ikinci monitör pencere eşlemesini denetle.

## Task 3: Sinema ve sohbet

- [x] Playwright kabul testi: sinema, tam ekran, Enter ile sohbet, uzun mesaj, ses ayarlarının kalıcılığı. Eksik özellik nedeniyle başarısız çalıştır.
- [x] Ana akışta doğrudan önizleme; İzleyici testi aç/kapa ve kaynak değişimine uyum.
- [x] Tam ekran konteyneri oynatıcı ve sohbeti birlikte tutsun; F/T/Enter kısayolları yazı alanlarını korusun.
- [x] Kısa, düşük seviyeli mesaj tonu; kendine/eski geçmişe çalmasın, kapatma ve ses seviyesi kalıcı olsun.
- [x] Grafik sayaçları görünürken 10Hz ile sınırla; kalite profillerini hazırlıkta erişilebilir yap.

## Task 4: Görünüm, doğrulama ve paket

- [x] Grafit/turuncu görünüm, video öncelikli düzen; sinemada ayarlar gizlensin.
- [x] Ayrı yüzen yazma alanıyla sabit sağ sohbeti karşılaştır: sağ sohbeti seç; mesaj bağlamı ve izleyici listesi aynı yerde kalır, Enter paneli geri getirir.
- [x] Gerçek uygulamada host + iki izleyici, ses, kaynak değiştirme, sohbet/katman, tam ekran ve dar pencereyi kullan.
- [x] Sorunları düzeltip aynı adımı yeniden dene; testler ve perf ölçümü raporunu kaydet.
- [x] 0.5.0 Windows ZIP üret, paketten uygulamayı aç ve değişiklikleri doğrula.

## Ledger

- Başlangıç: mevcut UI gerçek Electron üzerinden açıldı; hazırlık ekranı dist/qa/before-preparation.png. TF2 çalışmıyor. İki monitör, RTX 5070 Ti + AMD iGPU tespit edildi; sürücü ayarları değiştirilmeyecek.
- Ruling: tasarım tercihi için ek onay beklenmiyor; kullanıcı bağımsız karar ve uygulama yetkisi verdi. Ana önizleme hafif, kodlanmış test açık düğmeyle isteğe bağlı.

- Sonuç: 21 test, native derleme, paket üzerinden iki izleyicili yayın/ses, sinema/tam ekran sohbet, gerçek bildirim sesi ve ikinci monitör yakalama geçti. 240 sn tek izleyici ölçümünde 30 FPS ve ısınma sonrası sabit bellek gözlendi. 60 FPS hedefli profil yaklaşık 57 FPS verdi. Grup ayarları ve ZIP bütünlüğü doğrulandı. Ayrıntılar docs/2026-11-29-yayin-dogrulama.md içinde.
