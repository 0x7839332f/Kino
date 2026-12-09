// Shared memory contract between seyir-game-overlay.exe (Seyir side) and
// seyir-ingame64.dll (loaded into the game process that the user selected).
#pragma once
#include <windows.h>
#include <cstdint>

namespace seyir {

constexpr uint32_t kOverlayMagic = 0x4F475953;  // "SYGO"
constexpr uint32_t kOverlayVersion = 2;
constexpr uint32_t kMaxWidth = 1024;
constexpr uint32_t kMaxHeight = 768;
constexpr uint32_t kSlotBytes = kMaxWidth * kMaxHeight * 4;
constexpr ULONGLONG kHeartbeatTimeoutMs = 3000;

// Device vtable slots (IDirect3DDevice9 / IDirect3DDevice9Ex declaration order).
constexpr int kSlotReset = 16;
constexpr int kSlotPresent = 17;
constexpr int kSlotPresentEx = 121;
constexpr int kSlotResetEx = 132;

enum HookState : LONG {
  kHookNone = 0,
  kHookStarting = 1,
  kHookInstalled = 2,
  kHookNoD3D9 = -1,
  kHookModuleMismatch = -2,
  kHookProtectFailed = -3,
  kHookBadShared = -4,
};

enum HookError : LONG {
  kErrorNone = 0,
  kErrorStateBlock = 1,
  kErrorTexture = 2,
  kErrorBeginScene = 3,
  kErrorBackBuffer = 4,
};

#pragma pack(push, 8)
// Location of a device vtable: a System32 module (base name) and the vtable's
// offset in it. The image size/timestamp guard against a different build.
struct VtableRef {
  wchar_t module[64];
  uint32_t sizeOfImage;
  uint32_t timeDateStamp;
  uint64_t rva;
};

struct OverlayShared {
  uint32_t magic;
  uint32_t version;

  // Written by Seyir.
  volatile LONG64 heartbeat;  // GetTickCount64() of the last Seyir heartbeat.
  volatile LONG enabled;
  volatile LONG position;     // 0 top-left, 1 top-right, 2 bottom-left, 3 bottom-right.
  volatile LONG front;        // Slot index holding the newest complete frame.
  volatile LONG sequence;     // Incremented after each completed frame.
  uint32_t width[2];
  uint32_t height[2];
  VtableRef device;
  VtableRef deviceEx;  // rva 0 when Direct3D9Ex is unavailable.

  // Written by the in-game module.
  volatile LONG hookState;
  volatile LONG hookError;
  volatile LONG64 presentCount;
  volatile LONG64 drawCount;
  volatile LONG backBufferWidth;
  volatile LONG backBufferHeight;
  volatile LONG windowed;     // -1 unknown, 0 exclusive fullscreen, 1 windowed.
  volatile LONG drawMicros;   // Cost of the last overlay draw in microseconds.
  volatile LONG64 lastDrawTick;
  volatile LONG uploadCount;
  volatile LONG reserved[7];

  uint8_t pixels[2][kSlotBytes];  // BGRA, premultiplied alpha, tightly packed rows.
};
#pragma pack(pop)

inline void SharedName(DWORD pid, wchar_t* buffer, size_t count) {
  swprintf_s(buffer, count, L"Local\\SeyirGameOverlay-%lu", pid);
}

}  // namespace seyir
