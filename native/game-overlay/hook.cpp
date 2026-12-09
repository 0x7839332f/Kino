// seyir-ingame64.dll
// Draws the Seyir chat bitmap into the selected Direct3D 9 game's back buffer
// just before the game presents it. Works for windowed and exclusive fullscreen
// swap chains because it composites inside the game's own frame.
//
// The module never unloads while the game runs; turning the overlay off only
// stops drawing. It does not hide itself and does not touch input.
#include <windows.h>
#include <d3d9.h>
#include <intrin.h>
#include <cstdio>
#include <cstring>
#include <cwchar>
#include "shared.h"

using namespace seyir;

namespace {

using PresentFn = HRESULT(STDMETHODCALLTYPE*)(IDirect3DDevice9*, const RECT*, const RECT*, HWND, const RGNDATA*);
using ResetFn = HRESULT(STDMETHODCALLTYPE*)(IDirect3DDevice9*, D3DPRESENT_PARAMETERS*);
using PresentExFn = HRESULT(STDMETHODCALLTYPE*)(IDirect3DDevice9Ex*, const RECT*, const RECT*, HWND, const RGNDATA*, DWORD);
using ResetExFn = HRESULT(STDMETHODCALLTYPE*)(IDirect3DDevice9Ex*, D3DPRESENT_PARAMETERS*, D3DDISPLAYMODEEX*);

struct Patched {
  void** vtable = nullptr;
  void* original = nullptr;
};

// Up to two distinct vtables: ordinary device and Ex device.
Patched g_present[2];
Patched g_reset[2];
Patched g_presentEx;
Patched g_resetEx;

OverlayShared* g_shared = nullptr;
HANDLE g_mapping = nullptr;
SRWLOCK g_lock = SRWLOCK_INIT;

struct Renderer {
  IDirect3DDevice9* device = nullptr;
  IDirect3DTexture9* texture = nullptr;
  IDirect3DStateBlock9* state = nullptr;
  UINT width = 0;
  UINT height = 0;
  LONG sequence = -1;
  LONG64 frames = 0;
} g_renderer;

void* Original(Patched* list, int count, void* object) {
  void** vtable = *reinterpret_cast<void***>(object);
  for (int i = 0; i < count; ++i) {
    if (list[i].vtable == vtable) return list[i].original;
  }
  return list[0].original;
}

void ReleaseResources() {
  if (g_renderer.texture) g_renderer.texture->Release();
  if (g_renderer.state) g_renderer.state->Release();
  g_renderer.texture = nullptr;
  g_renderer.state = nullptr;
  g_renderer.width = g_renderer.height = 0;
  g_renderer.sequence = -1;
}

bool Upload(IDirect3DDevice9* device) {
  const LONG sequence = g_shared->sequence;
  if (sequence == g_renderer.sequence) return g_renderer.texture != nullptr;
  const LONG front = g_shared->front & 1;
  const UINT width = g_shared->width[front];
  const UINT height = g_shared->height[front];
  if (width == 0 || height == 0 || width > kMaxWidth || height > kMaxHeight) {
    // Nothing to show: release device objects so the game can freely reset or
    // destroy its device.
    ReleaseResources();
    g_renderer.sequence = sequence;
    return false;
  }
  if (!g_renderer.texture || g_renderer.width != width || g_renderer.height != height) {
    if (g_renderer.texture) g_renderer.texture->Release();
    g_renderer.texture = nullptr;
    if (FAILED(device->CreateTexture(width, height, 1, D3DUSAGE_DYNAMIC, D3DFMT_A8R8G8B8,
                                     D3DPOOL_DEFAULT, &g_renderer.texture, nullptr))) {
      g_renderer.texture = nullptr;
      InterlockedExchange(&g_shared->hookError, kErrorTexture);
      return false;
    }
    g_renderer.width = width;
    g_renderer.height = height;
  }
  D3DLOCKED_RECT locked{};
  if (FAILED(g_renderer.texture->LockRect(0, &locked, nullptr, D3DLOCK_DISCARD))) return false;
  const uint8_t* source = g_shared->pixels[front];
  auto* target = static_cast<uint8_t*>(locked.pBits);
  for (UINT row = 0; row < height; ++row) {
    memcpy(target + static_cast<size_t>(row) * locked.Pitch, source + static_cast<size_t>(row) * width * 4, width * 4);
  }
  g_renderer.texture->UnlockRect(0);
  // A new frame may have overwritten the slot during the copy; try again next present.
  if (g_shared->sequence == sequence && (g_shared->front & 1) == front) g_renderer.sequence = sequence;
  InterlockedIncrement(&g_shared->uploadCount);
  return true;
}

struct Vertex {
  float x, y, z, rhw;
  float u, v;
};

void Draw(IDirect3DDevice9* device) {
  if (!g_shared) return;
  InterlockedIncrement64(&g_shared->presentCount);
  const ULONGLONG now = GetTickCount64();
  const bool active = g_shared->enabled
      && now - static_cast<ULONGLONG>(g_shared->heartbeat) < kHeartbeatTimeoutMs;
  if (!TryAcquireSRWLockExclusive(&g_lock)) return;
  if (g_renderer.device != device) {
    // A different device; resources of the old one are abandoned rather than
    // touched, because the old device may already be gone.
    g_renderer = Renderer{};
    g_renderer.device = device;
  }
  if (!active) {
    if (g_renderer.texture || g_renderer.state) ReleaseResources();
    ReleaseSRWLockExclusive(&g_lock);
    return;
  }
  LARGE_INTEGER start, end, frequency;
  QueryPerformanceCounter(&start);

  if ((g_renderer.frames++ % 120) == 0) {
    IDirect3DSwapChain9* chain = nullptr;
    if (SUCCEEDED(device->GetSwapChain(0, &chain))) {
      D3DPRESENT_PARAMETERS parameters{};
      if (SUCCEEDED(chain->GetPresentParameters(&parameters))) {
        InterlockedExchange(&g_shared->windowed, parameters.Windowed ? 1 : 0);
      }
      chain->Release();
    }
  }

  if (!Upload(device) || !g_renderer.texture) {
    ReleaseSRWLockExclusive(&g_lock);
    return;
  }
  IDirect3DSurface9* backBuffer = nullptr;
  if (FAILED(device->GetBackBuffer(0, 0, D3DBACKBUFFER_TYPE_MONO, &backBuffer))) {
    InterlockedExchange(&g_shared->hookError, kErrorBackBuffer);
    ReleaseSRWLockExclusive(&g_lock);
    return;
  }
  D3DSURFACE_DESC description{};
  backBuffer->GetDesc(&description);
  InterlockedExchange(&g_shared->backBufferWidth, static_cast<LONG>(description.Width));
  InterlockedExchange(&g_shared->backBufferHeight, static_cast<LONG>(description.Height));

  if (!g_renderer.state && FAILED(device->CreateStateBlock(D3DSBT_ALL, &g_renderer.state))) {
    g_renderer.state = nullptr;
    InterlockedExchange(&g_shared->hookError, kErrorStateBlock);
    backBuffer->Release();
    ReleaseSRWLockExclusive(&g_lock);
    return;
  }
  g_renderer.state->Capture();
  IDirect3DSurface9* oldTarget = nullptr;
  IDirect3DSurface9* oldDepth = nullptr;
  device->GetRenderTarget(0, &oldTarget);
  device->GetDepthStencilSurface(&oldDepth);

  device->SetRenderTarget(0, backBuffer);
  device->SetDepthStencilSurface(nullptr);
  D3DVIEWPORT9 viewport{0, 0, description.Width, description.Height, 0.0f, 1.0f};
  device->SetViewport(&viewport);
  device->SetVertexShader(nullptr);
  device->SetPixelShader(nullptr);
  device->SetFVF(D3DFVF_XYZRHW | D3DFVF_TEX1);
  device->SetRenderState(D3DRS_ZENABLE, D3DZB_FALSE);
  device->SetRenderState(D3DRS_ZWRITEENABLE, FALSE);
  device->SetRenderState(D3DRS_ALPHATESTENABLE, FALSE);
  device->SetRenderState(D3DRS_CULLMODE, D3DCULL_NONE);
  device->SetRenderState(D3DRS_LIGHTING, FALSE);
  device->SetRenderState(D3DRS_FOGENABLE, FALSE);
  device->SetRenderState(D3DRS_STENCILENABLE, FALSE);
  device->SetRenderState(D3DRS_SCISSORTESTENABLE, FALSE);
  device->SetRenderState(D3DRS_CLIPPLANEENABLE, 0);
  device->SetRenderState(D3DRS_FILLMODE, D3DFILL_SOLID);
  device->SetRenderState(D3DRS_SRGBWRITEENABLE, FALSE);
  device->SetRenderState(D3DRS_COLORWRITEENABLE, 0x0F);
  device->SetRenderState(D3DRS_ALPHABLENDENABLE, TRUE);
  device->SetRenderState(D3DRS_SEPARATEALPHABLENDENABLE, FALSE);
  device->SetRenderState(D3DRS_BLENDOP, D3DBLENDOP_ADD);
  device->SetRenderState(D3DRS_SRCBLEND, D3DBLEND_ONE);  // Premultiplied alpha.
  device->SetRenderState(D3DRS_DESTBLEND, D3DBLEND_INVSRCALPHA);
  device->SetTexture(0, g_renderer.texture);
  for (DWORD stage = 1; stage < 8; ++stage) {
    device->SetTexture(stage, nullptr);
    device->SetTextureStageState(stage, D3DTSS_COLOROP, D3DTOP_DISABLE);
    device->SetTextureStageState(stage, D3DTSS_ALPHAOP, D3DTOP_DISABLE);
  }
  device->SetTextureStageState(0, D3DTSS_COLOROP, D3DTOP_SELECTARG1);
  device->SetTextureStageState(0, D3DTSS_COLORARG1, D3DTA_TEXTURE);
  device->SetTextureStageState(0, D3DTSS_ALPHAOP, D3DTOP_SELECTARG1);
  device->SetTextureStageState(0, D3DTSS_ALPHAARG1, D3DTA_TEXTURE);
  device->SetTextureStageState(0, D3DTSS_TEXCOORDINDEX, 0);
  device->SetTextureStageState(0, D3DTSS_TEXTURETRANSFORMFLAGS, D3DTTFF_DISABLE);
  device->SetSamplerState(0, D3DSAMP_MINFILTER, D3DTEXF_LINEAR);
  device->SetSamplerState(0, D3DSAMP_MAGFILTER, D3DTEXF_LINEAR);
  device->SetSamplerState(0, D3DSAMP_MIPFILTER, D3DTEXF_NONE);
  device->SetSamplerState(0, D3DSAMP_ADDRESSU, D3DTADDRESS_CLAMP);
  device->SetSamplerState(0, D3DSAMP_ADDRESSV, D3DTADDRESS_CLAMP);
  device->SetSamplerState(0, D3DSAMP_SRGBTEXTURE, FALSE);

  // Keep text readable across resolutions: designed for 1080p.
  const float bbWidth = static_cast<float>(description.Width);
  const float bbHeight = static_cast<float>(description.Height);
  float scale = bbHeight / 1080.0f;
  if (scale < 0.6f) scale = 0.6f;
  if (scale > 2.0f) scale = 2.0f;
  const float margin = bbHeight * 0.025f;
  float width = g_renderer.width * scale;
  float height = g_renderer.height * scale;
  const float fit = (bbWidth - 2 * margin) / width < (bbHeight - 2 * margin) / height
      ? (bbWidth - 2 * margin) / width : (bbHeight - 2 * margin) / height;
  if (fit < 1.0f && fit > 0.0f) {
    width *= fit;
    height *= fit;
  }
  const LONG position = g_shared->position;
  const float left = (position == 1 || position == 3) ? bbWidth - margin - width : margin;
  const float top = (position >= 2) ? bbHeight - margin - height : margin;
  const float x0 = left - 0.5f, y0 = top - 0.5f, x1 = left + width - 0.5f, y1 = top + height - 0.5f;
  const Vertex quad[4] = {
    {x0, y0, 0.0f, 1.0f, 0.0f, 0.0f},
    {x1, y0, 0.0f, 1.0f, 1.0f, 0.0f},
    {x0, y1, 0.0f, 1.0f, 0.0f, 1.0f},
    {x1, y1, 0.0f, 1.0f, 1.0f, 1.0f},
  };
  if (SUCCEEDED(device->BeginScene())) {
    device->DrawPrimitiveUP(D3DPT_TRIANGLESTRIP, 2, quad, sizeof(Vertex));
    device->EndScene();
    InterlockedIncrement64(&g_shared->drawCount);
    InterlockedExchange64(&g_shared->lastDrawTick, static_cast<LONG64>(now));
  } else {
    InterlockedExchange(&g_shared->hookError, kErrorBeginScene);
  }

  g_renderer.state->Apply();
  device->SetRenderTarget(0, oldTarget);
  device->SetDepthStencilSurface(oldDepth);
  if (oldTarget) oldTarget->Release();
  if (oldDepth) oldDepth->Release();
  backBuffer->Release();
  QueryPerformanceCounter(&end);
  QueryPerformanceFrequency(&frequency);
  InterlockedExchange(&g_shared->drawMicros,
                      static_cast<LONG>((end.QuadPart - start.QuadPart) * 1000000 / frequency.QuadPart));
  ReleaseSRWLockExclusive(&g_lock);
}

void BeforeReset() {
  AcquireSRWLockExclusive(&g_lock);
  ReleaseResources();
  ReleaseSRWLockExclusive(&g_lock);
}

HRESULT STDMETHODCALLTYPE HookPresent(IDirect3DDevice9* device, const RECT* source, const RECT* dest, HWND window, const RGNDATA* dirty) {
  Draw(device);
  auto original = reinterpret_cast<PresentFn>(Original(g_present, 2, device));
  return original(device, source, dest, window, dirty);
}

HRESULT STDMETHODCALLTYPE HookReset(IDirect3DDevice9* device, D3DPRESENT_PARAMETERS* parameters) {
  BeforeReset();
  auto original = reinterpret_cast<ResetFn>(Original(g_reset, 2, device));
  return original(device, parameters);
}

HRESULT STDMETHODCALLTYPE HookPresentEx(IDirect3DDevice9Ex* device, const RECT* source, const RECT* dest, HWND window, const RGNDATA* dirty, DWORD flags) {
  Draw(device);
  return reinterpret_cast<PresentExFn>(g_presentEx.original)(device, source, dest, window, dirty, flags);
}

HRESULT STDMETHODCALLTYPE HookResetEx(IDirect3DDevice9Ex* device, D3DPRESENT_PARAMETERS* parameters, D3DDISPLAYMODEEX* mode) {
  BeforeReset();
  return reinterpret_cast<ResetExFn>(g_resetEx.original)(device, parameters, mode);
}

bool PatchSlot(void** vtable, int slot, void* hook, Patched* record) {
  void** entry = vtable + slot;
  if (*entry == hook) return true;  // Already ours (second attach).
  DWORD old = 0;
  if (!VirtualProtect(entry, sizeof(void*), PAGE_READWRITE, &old)) return false;
  record->vtable = vtable;
  record->original = *entry;
  InterlockedExchangePointer(entry, hook);
  DWORD unused = 0;
  VirtualProtect(entry, sizeof(void*), old, &unused);
  FlushInstructionCache(GetCurrentProcess(), entry, sizeof(void*));
  return true;
}

// Resolves a vtable reference to an address in this process. Only modules that
// are already loaded from System32 and match the probed build are accepted.
void** Resolve(const VtableRef& ref, LONG* failure) {
  wchar_t path[MAX_PATH];
  const UINT length = GetSystemDirectoryW(path, MAX_PATH);
  wchar_t name[64];
  wcsncpy_s(name, ref.module, _TRUNCATE);
  if (!length || length > MAX_PATH - 70 || !name[0] || wcschr(name, L'\\') || wcschr(name, L'/')) {
    *failure = kHookBadShared;
    return nullptr;
  }
  wcscat_s(path, L"\\");
  wcscat_s(path, name);
  HMODULE module = GetModuleHandleW(path);
  if (!module) {
    *failure = kHookNoD3D9;
    return nullptr;
  }
  auto* dos = reinterpret_cast<IMAGE_DOS_HEADER*>(module);
  auto* nt = reinterpret_cast<IMAGE_NT_HEADERS*>(reinterpret_cast<uint8_t*>(module) + dos->e_lfanew);
  if (nt->OptionalHeader.SizeOfImage != ref.sizeOfImage || nt->FileHeader.TimeDateStamp != ref.timeDateStamp
      || ref.rva >= ref.sizeOfImage) {
    *failure = kHookModuleMismatch;
    return nullptr;
  }
  return reinterpret_cast<void**>(reinterpret_cast<uint8_t*>(module) + ref.rva);
}

DWORD WINAPI Install(void*) {
  wchar_t name[64];
  SharedName(GetCurrentProcessId(), name, 64);
  for (int attempt = 0; attempt < 100 && !g_mapping; ++attempt) {
    g_mapping = OpenFileMappingW(FILE_MAP_READ | FILE_MAP_WRITE, FALSE, name);
    if (!g_mapping) Sleep(50);
  }
  if (!g_mapping) return 1;
  auto* shared = static_cast<OverlayShared*>(MapViewOfFile(g_mapping, FILE_MAP_READ | FILE_MAP_WRITE, 0, 0, sizeof(OverlayShared)));
  if (!shared) return 1;
  if (shared->magic != kOverlayMagic || shared->version != kOverlayVersion || !shared->device.rva) {
    shared->hookState = kHookBadShared;
    return 1;
  }
  g_shared = shared;
  InterlockedExchange(&shared->hookState, kHookStarting);
  LONG failure = kHookNone;
  void** device = Resolve(shared->device, &failure);
  void** deviceEx = shared->deviceEx.rva ? Resolve(shared->deviceEx, &failure) : nullptr;
  if (!device || (shared->deviceEx.rva && !deviceEx)) {
    InterlockedExchange(&shared->hookState, failure);
    return 1;
  }
  bool ok = PatchSlot(device, kSlotReset, reinterpret_cast<void*>(&HookReset), &g_reset[0])
      && PatchSlot(device, kSlotPresent, reinterpret_cast<void*>(&HookPresent), &g_present[0]);
  if (ok && deviceEx && deviceEx != device) {
    ok = PatchSlot(deviceEx, kSlotReset, reinterpret_cast<void*>(&HookReset), &g_reset[1])
        && PatchSlot(deviceEx, kSlotPresent, reinterpret_cast<void*>(&HookPresent), &g_present[1]);
  }
  if (ok && deviceEx) {
    ok = PatchSlot(deviceEx, kSlotPresentEx, reinterpret_cast<void*>(&HookPresentEx), &g_presentEx)
        && PatchSlot(deviceEx, kSlotResetEx, reinterpret_cast<void*>(&HookResetEx), &g_resetEx);
  }
  InterlockedExchange(&shared->hookState, ok ? kHookInstalled : kHookProtectFailed);
  return 0;
}

}  // namespace

BOOL WINAPI DllMain(HINSTANCE instance, DWORD reason, void*) {
  if (reason == DLL_PROCESS_ATTACH) {
    DisableThreadLibraryCalls(instance);
    // Pin: vtable entries point into this module for the rest of the process lifetime.
    HMODULE pinned = nullptr;
    GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_PIN,
                       reinterpret_cast<LPCWSTR>(&DllMain), &pinned);
    HANDLE thread = CreateThread(nullptr, 0, Install, nullptr, 0, nullptr);
    if (thread) CloseHandle(thread);
  }
  return TRUE;
}
