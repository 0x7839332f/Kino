// Lightweight i18n for the renderer. One table, Turkish + English.
// Static text is tagged in HTML with data-i18n / data-i18n-ph / data-i18n-title
// / data-i18n-aria and applied on load and on language change; dynamic text in
// app.js uses t('key', ...args). A value may be a function for interpolation.
const STR = {
  // Shell / titlebar
  'brand.aria': { tr: 'Kino ana ekran', en: 'Kino home' },
  'nav.aria': { tr: 'Yayın', en: 'Broadcast' },
  'nav.host': { tr: 'Yayın Yap', en: 'Host' },
  'nav.view': { tr: 'Yayına Katıl', en: 'Join' },
  'lang.aria': { tr: 'Dil', en: 'Language' },
  'lang.title': { tr: 'Dili değiştir', en: 'Change language' },

  // Profile
  'name.label': { tr: 'Görünen ad', en: 'Display name' },
  'name.ph': { tr: 'Adını yaz', en: 'Enter your name' },
  'save': { tr: 'Kaydet', en: 'Save' },
  'err.nameRequired': { tr: 'Görünen adını yaz.', en: 'Enter a display name.' },

  // Update bar / check
  'update.check': { tr: 'Güncellemeleri denetle', en: 'Check for updates' },
  'update.checking': { tr: 'Denetleniyor…', en: 'Checking…' },
  'update.apply': { tr: 'Güncelle', en: 'Update' },
  'update.later': { tr: 'Daha sonra', en: 'Later' },
  'update.available': { tr: v => `Yeni sürüm hazır: ${v}`, en: v => `Update ready: ${v}` },
  'update.downloading': { tr: p => `Güncelleme indiriliyor… %${p}`, en: p => `Downloading update… ${p}%` },
  'update.installing': { tr: 'Güncelleme kuruluyor…', en: 'Installing update…' },
  'update.relaunch': { tr: 'Güncellendi. Kino yeniden başlatılıyor…', en: 'Updated. Restarting Kino…' },
  'update.failed': { tr: m => `Güncelleme başarısız: ${m}`, en: m => `Update failed: ${m}` },
  'update.unknownError': { tr: 'bilinmeyen hata', en: 'unknown error' },
  'update.checkFailed': { tr: m => `Güncelleme denetlenemedi. ${m}`, en: m => `Couldn't check for updates. ${m}` },
  'update.upToDate': { tr: 'En güncel sürümü kullanıyorsun.', en: "You're on the latest version." },
  'update.devOnly': { tr: 'Güncelleme yalnızca kurulu paket sürümünde çalışır.', en: 'Updates only work in the installed build.' },

  // Notice
  'notice.close': { tr: 'Bildirimi kapat', en: 'Dismiss notice' },

  // Welcome
  'welcome.tagline': { tr: 'Arkadaşlarınla ekranını paylaş, birlikte izleyin.', en: 'Share your screen with friends and watch together.' },
  'welcome.continue': { tr: 'Devam Et', en: 'Continue' },

  // Home
  'home.title': { tr: 'Yayın sende.', en: 'The stage is yours.' },
  'home.sub': { tr: 'Ekranını paylaş. Arkadaşların kodla katılsın.', en: 'Share your screen. Friends join with a code.' },
  'home.start': { tr: 'Yayın Başlat', en: 'Start Broadcast' },
  'home.or': { tr: 'veya', en: 'or' },
  'home.joinLabel': { tr: 'Yayına Katıl', en: 'Join a Broadcast' },
  'invite.ph': { tr: 'Davet kodu', en: 'Invite code' },
  'join': { tr: 'Katıl', en: 'Join' },
  'join.title': { tr: 'Davet koduyla yayına katıl', en: 'Join a broadcast with an invite code' },
  'group.hint': { tr: 'Arkadaş grubu bu kurulumda yüklü değil; internet yayını için gerekiyor.', en: 'No friend group is installed in this build; it is required for internet broadcasts.' },
  'group.import': { tr: 'Grup dosyasını içe aktar', en: 'Import group file' },
  'group.imported': { tr: 'Arkadaş grubu içe aktarıldı. Artık internet üzerinden yayın yapabilirsin.', en: 'Friend group imported. You can now broadcast over the internet.' },
  'err.groupImport': { tr: 'Arkadaş grubu içe aktarılamadı.', en: "Couldn't import the friend group." },

  // Preparation
  'prep.back': { tr: '‹ Ana Ekran', en: '‹ Home' },
  'prep.title': { tr: 'Yayın Hazırlığı', en: 'Broadcast Setup' },
  'prep.placeholder': { tr: 'Önizlemek için pencere veya ekran seç.', en: 'Pick a window or screen to preview.' },
  'source.label': { tr: 'Görüntü', en: 'Source' },
  'refresh': { tr: 'Yenile', en: 'Refresh' },
  'refresh.sources': { tr: 'Görüntü kaynaklarını yenile', en: 'Refresh video sources' },
  'preview': { tr: 'Önizle', en: 'Preview' },
  'preview.title': { tr: 'Seçili kaynağı burada önizle', en: 'Preview the selected source here' },
  'hint.pickMonitor': { tr: 'Tam ekran oyun listede yoksa oynadığın monitörü seç. Monitör seçiminde tüm ekran paylaşılır.', en: "If a fullscreen game isn't listed, pick the monitor you play on. Choosing a monitor shares the whole screen." },
  'hint.entireScreen': { tr: 'Monitörün tamamı paylaşılır; bu ekrana gelen diğer pencereler de yayında görünür.', en: 'The whole monitor is shared; other windows on this screen appear in the broadcast too.' },
  'quality.label': { tr: 'Yayın kalitesi', en: 'Stream quality' },
  'quality.balanced': { tr: 'Dengeli · 1080p / 30 FPS', en: 'Balanced · 1080p / 30 FPS' },
  'quality.game': { tr: 'Oyun · 1080p / 60 FPS', en: 'Game · 1080p / 60 FPS' },
  'quality.light': { tr: 'Hafif · 720p / 30 FPS', en: 'Light · 720p / 30 FPS' },
  'quality.custom': { tr: 'Özel ayar', en: 'Custom' },
  'quality.customFmt': { tr: (h, f) => `Özel · ${h}p / ${f} FPS`, en: (h, f) => `Custom · ${h}p / ${f} FPS` },
  'network.label': { tr: 'Yayın ağı', en: 'Stream network' },
  'network.internet': { tr: 'İnternet', en: 'Internet' },
  'network.local': { tr: 'Yerel ağ', en: 'Local network' },
  'network.primary': { tr: 'Birincil ağ', en: 'Primary network' },
  'start': { tr: 'Yayını Başlat', en: 'Start Broadcast' },
  'start.title': { tr: 'Yayını başlat', en: 'Start the broadcast' },
  'start.preparingInternet': { tr: 'İnternet hazırlanıyor…', en: 'Preparing internet…' },

  // Sources (select groups / fallbacks)
  'opt.monitors': { tr: 'Monitörler', en: 'Monitors' },
  'opt.windows': { tr: 'Pencereler', en: 'Windows' },
  'source.missing': { tr: 'Paylaşılan kaynak (listede yok)', en: 'Shared source (not listed)' },
  'placeholder.sourceClosed': { tr: 'Görüntü kaynağı kapandı.', en: 'The video source was closed.' },
  'err.sourceClosed': { tr: 'Paylaşılan kaynak kapandı. Yeni bir pencere veya monitör seç.', en: 'The shared source closed. Pick a new window or monitor.' },
  'err.pickSource': { tr: 'Önce bir görüntü kaynağı seç.', en: 'Pick a video source first.' },

  // Audio
  'audio.title': { tr: 'Ses Kaynakları', en: 'Audio Sources' },
  'audio.appGeneric': { tr: 'Uygulama', en: 'Application' },
  'mic': { tr: 'Mikrofon', en: 'Microphone' },
  'audio.empty': { tr: 'Bir uygulamada ses çaldıktan sonra listeyi yenile.', en: 'Play sound in an app, then refresh the list.' },
  'refresh.audioTitle': { tr: 'Ses kaynaklarını yenile', en: 'Refresh audio sources' },
  'audio.toggleAria': { tr: l => `${l} sesini yayına ekle`, en: l => `Add ${l} audio to the broadcast` },
  'audio.volumeAria': { tr: l => `${l} yayın ses seviyesi`, en: l => `${l} broadcast volume` },
  'err.audioList': { tr: 'Ses kaynakları listelenemedi.', en: "Couldn't list audio sources." },
  'err.micLost': { tr: 'Mikrofon bağlantısı kesildi.', en: 'The microphone was disconnected.' },
  'err.appAudioLost': { tr: 'Uygulama sesi kesildi. Kaynakları yenileyip tekrar ekleyebilirsin.', en: 'Application audio stopped. Refresh the sources and add it again.' },
  'err.audioStart': { tr: l => `${l} sesi açılamadı.`, en: l => `Couldn't start ${l} audio.` },

  // Chat / viewers
  'chat': { tr: 'Sohbet', en: 'Chat' },
  'viewers': { tr: 'İzleyiciler', en: 'Viewers' },
  'chat.ph': { tr: 'Mesaj yaz…', en: 'Type a message…' },
  'chat.aria': { tr: 'Sohbet mesajı', en: 'Chat message' },
  'chat.send': { tr: 'Mesajı gönder', en: 'Send message' },
  'chat.empty': { tr: 'Henüz mesaj yok.', en: 'No messages yet.' },
  'viewers.empty': { tr: 'Henüz izleyici yok.', en: 'No viewers yet.' },
  'viewer.youSuffix': { tr: ' (sen)', en: ' (you)' },

  // Live bar / player
  'live': { tr: 'Canlı', en: 'Live' },
  'invite.networkAria': { tr: 'Davet ağı', en: 'Invite network' },
  'invite.codeAria': { tr: 'Davet kodu', en: 'Invite code' },
  'copy.title': { tr: 'Davet kodunu panoya kopyala', en: 'Copy the invite to the clipboard' },
  'copy.code': { tr: 'Davet Kodunu Kopyala', en: 'Copy Invite Code' },
  'copy.link': { tr: 'Davet Bağlantısını Kopyala', en: 'Copy Invite Link' },
  'copy.done': { tr: 'Davet Kopyalandı', en: 'Invite Copied' },
  'end': { tr: 'Yayını Bitir', en: 'End Broadcast' },
  'end.title': { tr: 'Yayını bitir ve odayı kapat', en: 'End the broadcast and close the room' },
  'leave': { tr: 'Yayından Ayrıl', en: 'Leave Broadcast' },
  'leave.title': { tr: 'Yayından ayrıl', en: 'Leave the broadcast' },
  'live.connecting': { tr: 'Yayın bağlanıyor…', en: 'Connecting to the broadcast…' },
  'monitor.caption': { tr: 'Kaynak önizlemesi', en: 'Source preview' },
  'monitor.testCaption': { tr: 'Kodlanmış yayın testi', en: 'Encoded stream test' },
  'monitortest': { tr: 'İzleyici testi', en: 'Viewer test' },
  'monitortest.title': { tr: 'Kodlanmış yayını bu bilgisayarda kontrol et. Açıkken ek işlem gücü kullanır.', en: 'Check the encoded stream on this computer. Uses extra processing while on.' },
  'listen': { tr: 'Yayını Dinle', en: 'Listen In' },
  'mute.on': { tr: 'Yayın sesini aç', en: 'Unmute the stream' },
  'mute.off': { tr: 'Yayın sesini kapat', en: 'Mute the stream' },
  'playback.aria': { tr: 'Oynatma sesi', en: 'Playback volume' },
  'muted': { tr: 'Sessiz', en: 'Muted' },
  'cinema': { tr: 'Sinema modu', en: 'Cinema mode' },
  'cinema.exit': { tr: 'Sinema modundan çık', en: 'Exit cinema mode' },
  'cinema.title': { tr: 'Sinema modu (T)', en: 'Cinema mode (T)' },
  'cinema.exitTitle': { tr: 'Sinema modundan çık (T)', en: 'Exit cinema mode (T)' },
  'fullscreen': { tr: 'Tam ekran', en: 'Fullscreen' },
  'fullscreen.exit': { tr: 'Tam ekrandan çık', en: 'Exit fullscreen' },
  'fullscreen.title': { tr: 'Tam ekran (F)', en: 'Fullscreen (F)' },
  'fullscreen.exitTitle': { tr: 'Tam ekrandan çık (F / Esc)', en: 'Exit fullscreen (F / Esc)' },
  'resolution.aria': { tr: 'Çözünürlük', en: 'Resolution' },
  'fps.aria': { tr: 'Kare hızı', en: 'Frame rate' },
  'kbd.chat': { tr: 'sohbet', en: 'chat' },
  'kbd.cinema': { tr: 'sinema', en: 'cinema' },
  'kbd.fullscreen': { tr: 'tam ekran', en: 'fullscreen' },
  'side.collapse': { tr: 'Yan paneli kapat', en: 'Collapse side panel' },
  'side.expand': { tr: 'Sohbet ve izleyicileri aç', en: 'Open chat and viewers' },
  'side.expandText': { tr: '‹ Sohbet', en: '‹ Chat' },

  // Health
  'health.waiting': { tr: 'İzleyici bekleniyor', en: 'Waiting for viewers' },
  'health.connecting': { tr: 'Görüntü bağlanıyor…', en: 'Connecting video…' },
  'health.cpu': { tr: ' · İşlem yükü yüksek', en: ' · High CPU load' },
  'health.bw': { tr: ' · Bağlantı sınırlı', en: ' · Connection limited' },
  'health.tip': { tr: 'Daha hafif yayın için 720p / 30 FPS seçebilirsin.', en: 'For a lighter stream, choose 720p / 30 FPS.' },
  'unit.mbps': { tr: 'Mb/sn', en: 'Mbps' },

  // Chat preferences / overlay
  'chatPrefs': { tr: 'Sohbet ayarları', en: 'Chat settings' },
  'msgSound': { tr: 'Mesaj sesi', en: 'Message sound' },
  'notifLevel': { tr: 'Bildirim seviyesi', en: 'Notification level' },
  'notifLevel.aria': { tr: 'Mesaj bildirim ses seviyesi', en: 'Message notification volume' },
  'testSound': { tr: 'Sesi dene', en: 'Test sound' },
  'overlay.title': { tr: 'Sohbet Katmanı', en: 'Chat Overlay' },
  'overlay.display': { tr: 'Gösterilecek ekran', en: 'Screen to show on' },
  'overlay.followShared': { tr: 'Paylaşılan ekranı izle', en: 'Follow shared screen' },
  'overlay.position': { tr: 'Konum', en: 'Position' },
  'pos.tl': { tr: 'Sol üst', en: 'Top left' },
  'pos.tr': { tr: 'Sağ üst', en: 'Top right' },
  'pos.bl': { tr: 'Sol alt', en: 'Bottom left' },
  'pos.br': { tr: 'Sağ alt', en: 'Bottom right' },
  'overlay.fontSize': { tr: 'Yazı boyutu', en: 'Font size' },
  'overlay.duration': { tr: 'Süre (sn)', en: 'Duration (s)' },
  'overlay.previewEmpty': { tr: 'Sohbet mesajları burada görünür.', en: 'Chat messages appear here.' },
  'overlay.hint': { tr: 'Oyun üzerinde görmek için kenarlıksız tam ekran kullan. Özel tam ekran oyunlarda katman görünmeyebilir.', en: 'Use borderless fullscreen to see it over a game. The overlay may not show over exclusive-fullscreen games.' },

  // Room / connection
  'err.broadcastEnded': { tr: 'Yayın sona erdi.', en: 'The broadcast ended.' },
  'err.roomClosed': { tr: 'Yayın odası bağlantısı kesildi.', en: 'The broadcast room disconnected.' },
  'err.roomClosedRetry': { tr: 'Yayın odası bağlantısı kesildi. Tekrar deneyebilirsin.', en: 'The broadcast room disconnected. You can try again.' },
  'err.noGroupZip': { tr: 'Arkadaş grubunun yapılandırıldığı Kino paketini kullan.', en: 'Use the Kino package your friend group is configured in.' },
  'err.easytierClosed': { tr: 'EasyTier özel ağ bağlantısı kapandı.', en: 'The EasyTier private network connection closed.' },
  'err.mediaFailed': { tr: 'Yayın görüntüsü bağlanamadı. Ağ bağlantısını kontrol edip yeniden katıl.', en: "The stream video couldn't connect. Check your network and rejoin." },
  'err.mediaDisconnected': { tr: 'Yayın bağlantısı kesildi.', en: 'The broadcast connection dropped.' },

  // Internet progress (host/join button text while connecting)
  'progress.permission': { tr: 'Windows ağ izni bekleniyor…', en: 'Waiting for Windows network permission…' },
  'progress.connecting': { tr: 'EasyTier ağına bağlanıyor…', en: 'Connecting to the EasyTier network…' },
  'progress.finding': { tr: 'Grup içinde yayın aranıyor…', en: 'Searching the group for the broadcast…' },

  // attempt() wrappers
  'err.formatApply': { tr: 'Görüntü ayarı uygulanamadı.', en: "Couldn't apply the video setting." },
  'err.previewOpen': { tr: 'Önizleme açılamadı.', en: "Couldn't open the preview." },
  'err.broadcastStart': { tr: 'Yayın başlatılamadı.', en: "Couldn't start the broadcast." },
  'err.sourceSwitch': { tr: 'Görüntü kaynağı değiştirilemedi.', en: "Couldn't switch the video source." },
  'err.desktopList': { tr: 'Görüntü kaynakları listelenemedi.', en: "Couldn't list video sources." },
  'err.monitorTest': { tr: 'İzleyici testi açılamadı.', en: "Couldn't open the viewer test." },
};

const LANGS = ['tr', 'en'];
let lang = (() => {
  try {
    const saved = localStorage.getItem('kino.lang');
    if (LANGS.includes(saved)) return saved;
  } catch { /* storage may be unavailable */ }
  const system = (navigator.language || 'tr').slice(0, 2).toLowerCase();
  return system === 'en' ? 'en' : 'tr';
})();

const listeners = new Set();

export function getLang() { return lang; }

export function t(key, ...args) {
  const entry = STR[key];
  if (!entry) return key;
  const value = entry[lang] ?? entry.tr ?? key;
  return typeof value === 'function' ? value(...args) : value;
}

export function applyStatic(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-ph]')) el.placeholder = t(el.dataset.i18nPh);
  for (const el of root.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
  for (const el of root.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', t(el.dataset.i18nAria));
}

export function onLangChange(callback) { listeners.add(callback); }

export function setLang(next) {
  if (!LANGS.includes(next) || next === lang) return;
  lang = next;
  try { localStorage.setItem('kino.lang', lang); } catch { /* ignore */ }
  document.documentElement.lang = lang;
  applyStatic();
  for (const callback of listeners) callback(lang);
}

document.documentElement.lang = lang;
applyStatic();
