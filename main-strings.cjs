// Main-process i18n. The renderer owns the language choice and syncs it here
// over IPC (app:set-lang); error messages and source labels built in main use
// mt(key, ...args). A value may be a function for interpolation.
let lang = 'tr';

function setLang(next) {
  if (next === 'tr' || next === 'en') lang = next;
}

const STR = {
  // main.cjs
  pickGroup: { tr: 'Arkadaş grubu dosyasını seç', en: 'Choose a friend-group file' },
  groupFilter: { tr: 'Kino arkadaş grubu', en: 'Kino friend group' },
  invalidGroupFile: { tr: 'Bu dosya geçerli bir Kino arkadaş grubu değil.', en: 'This file is not a valid Kino friend group.' },
  mainWindowOnly: { tr: 'Bu işlem yalnızca Kino ana penceresinde kullanılabilir.', en: 'This action is only available in the main Kino window.' },
  audioGone: { tr: 'Ses kaynağı artık kullanılabilir değil.', en: 'The audio source is no longer available.' },
  audioTimeout: { tr: 'Ses kaynağı zamanında yanıt vermedi.', en: "The audio source didn't respond in time." },
  audioOpenFail: { tr: c => `Ses yakalama açılamadı (${c}).`, en: c => `Couldn't start audio capture (${c}).` },
  noFreeCode: { tr: 'Bu grupta boş bir davet kodu alınamadı. Tekrar deneyebilirsin.', en: "Couldn't get a free invite code in this group. You can try again." },
  codeSixDigits: { tr: 'Davet kodu altı rakam olmalı.', en: 'The invite code must be six digits.' },
  noBroadcastForCode: { tr: 'Bu kodla açık bir yayın bulunamadı. Yayıncının açık olduğunu ve aynı Kino paketini kullandığınızı kontrol et.', en: "No open broadcast was found for this code. Make sure the host is online and you're using the same Kino package." },
  sourceGone: { tr: 'Pencere veya ekran artık kullanılabilir değil.', en: 'The window or screen is no longer available.' },
  audioComponentMissing: { tr: 'Windows uygulama sesi bileşeni bulunamadı.', en: 'The Windows application-audio component was not found.' },

  // easytier.cjs
  groupInvalid: { tr: 'Bu paketin özel grup ayarı geçersiz.', en: "This package's private group setting is invalid." },
  binVerifyFail: { tr: f => `Ağ bileşeni doğrulanamadı (${f}). Paketi yeniden çıkar.`, en: f => `Couldn't verify a network component (${f}). Re-extract the package.` },
  netPermTimeout: { tr: 'Windows ağ izni zamanında verilmedi. Tekrar deneyebilirsin.', en: "Windows network permission wasn't granted in time. You can try again." },
  easytierStartFail: { tr: e => `EasyTier başlatılamadı (${e}).`, en: e => `Couldn't start EasyTier (${e}).` },
  easytierClosed: { tr: 'EasyTier ağ bileşeni kapandı.', en: 'The EasyTier network component closed.' },
  netAttachFail: { tr: 'Windows ağ bileşeni Kino’ya bağlanamadı. Tekrar deneyebilirsin.', en: "The Windows network component couldn't attach to Kino. You can try again." },
  netAdminDenied: { tr: 'EasyTier için Windows yönetici izni verilmedi veya ağ bileşeni açılamadı.', en: "Windows administrator permission for EasyTier was denied, or the network component couldn't start." },
  peerListFail: { tr: 'EasyTier eş listesi okunamadı.', en: "Couldn't read the EasyTier peer list." },
  noGroupLoaded: { tr: 'Arkadaş grubu yüklü değil. Ana ekrandan grup dosyasını içe aktar veya yerel ağ modunu kullan.', en: 'No friend group is loaded. Import a group file from the home screen, or use local network mode.' },
  closing: { tr: 'Kino kapatılıyor.', en: 'Kino is closing.' },
  addressConflict: { tr: 'EasyTier adresi gruptaki başka bir cihazla çakıştı. Tekrar bağlan.', en: 'The EasyTier address clashed with another device in the group. Reconnect.' },
  noAddress: { tr: 'EasyTier sanal ağ adresi alınamadı. Tekrar deneyebilirsin.', en: "Couldn't get an EasyTier virtual-network address. You can try again." },
  reconnecting: { tr: 'EasyTier bağlantısı yeniden hazırlanıyor. Birkaç saniye sonra tekrar dene.', en: 'The EasyTier connection is re-initializing. Try again in a few seconds.' },
  easytierNetClosed: { tr: 'EasyTier özel ağ bağlantısı kapandı.', en: 'The EasyTier private network connection closed.' },

  // friend-network.cjs
  codeCollision: { tr: 'Aynı kod iki yayında açık. Yayıncıdan yeni bir kod iste.', en: 'The same code is open on two broadcasts. Ask the host for a new code.' },

  // capture-desktop.cjs (source names shown in the picker)
  monitorN: { tr: i => `Monitör ${i}`, en: i => `Monitor ${i}` },
  entireScreen: { tr: n => `${n} · ekranın tamamı`, en: n => `${n} · entire screen` },
  windowEntireScreen: { tr: (ti, n) => `${ti} — ${n} · ekranın tamamı`, en: (ti, n) => `${ti} — ${n} · entire screen` },
};

function mt(key, ...args) {
  const entry = STR[key];
  if (!entry) return key;
  const value = entry[lang] ?? entry.tr ?? key;
  return typeof value === 'function' ? value(...args) : value;
}

module.exports = { setLang, mt };
