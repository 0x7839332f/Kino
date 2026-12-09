; Kino kurucusu (NSIS). Per-user kurulum: yönetici gerekmez ve uygulama içi
; güncelleme (robocopy) aynı klasöre sorunsuz yazar.
; Derleme: scripts/make-setup.cjs şu tanımları verir: VERSION, SRCDIR, OUTFILE, ICON.
Unicode true
!include "MUI2.nsh"

!ifndef VERSION
  !define VERSION "0.0.0"
!endif
!ifndef SRCDIR
  !error "SRCDIR tanımlı değil (portable klasör)."
!endif
!ifndef OUTFILE
  !define OUTFILE "Kino-Setup.exe"
!endif
!ifndef ICON
  !define ICON "..\assets\seyir.ico"
!endif
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Kino"

Name "Kino"
OutFile "${OUTFILE}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Kino"
InstallDirRegKey HKCU "Software\Kino" "InstallDir"
SetCompressor /SOLID lzma
BrandingText "Kino ${VERSION}"
ShowInstDetails show
ShowUninstDetails show

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Kino"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "Kino kurucusu"
VIAddVersionKey "LegalCopyright" "0x7839332f"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\Kino.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Kino'yu başlat"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Turkish"

Section "Kino" SecMain
  SetShellVarContext current
  ; Çalışan bir örneği kapat ki dosyalar kilitli olmasın (güncelleme kurulumunda da).
  nsExec::Exec 'taskkill /F /IM Kino.exe /T'
  Sleep 600
  SetOutPath "$INSTDIR"
  File /r "${SRCDIR}\*.*"

  CreateShortCut "$SMPROGRAMS\Kino.lnk" "$INSTDIR\Kino.exe" "" "$INSTDIR\Kino.exe" 0
  CreateShortCut "$DESKTOP\Kino.lnk" "$INSTDIR\Kino.exe" "" "$INSTDIR\Kino.exe" 0

  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\Kino" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "Kino"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "0x7839332f"
  WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\Kino.exe"
  WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  nsExec::Exec 'taskkill /F /IM Kino.exe /T'
  Sleep 600
  Delete "$SMPROGRAMS\Kino.lnk"
  Delete "$DESKTOP\Kino.lnk"
  RMDir /r /REBOOTOK "$INSTDIR"
  DeleteRegKey HKCU "${UNINST_KEY}"
  DeleteRegKey HKCU "Software\Kino"
  ; Arkadaş grubu anahtarı kullanıcı veri klasöründe kalır; kaldırma ona dokunmaz.
SectionEnd
