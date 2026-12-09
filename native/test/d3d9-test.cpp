// seyir-d3d9-test.exe: controlled Direct3D 9 test scene (not shipped).
//   --fullscreen      exclusive fullscreen swap chain (Windowed = FALSE)
//   --ex              use Direct3D9Ex / CreateDeviceEx
//   --seconds N       quit after N seconds (default 20)
//   --novsync         present immediately to measure frame cost
//   --probe           D3DSWAPEFFECT_COPY + read back the presented frame and
//                     count pixels in the top-left/top-right regions that differ
//                     from the background (overlay detection)
// Writes one JSON line per second to stdout.
#include <windows.h>
#include <d3d9.h>
#include <cmath>
#include <cstdio>
#include <cwchar>

namespace {

bool g_quit = false;
const D3DCOLOR kBackground = D3DCOLOR_XRGB(32, 40, 48);

LRESULT CALLBACK Proc(HWND window, UINT message, WPARAM w, LPARAM l) {
  if (message == WM_DESTROY) { g_quit = true; PostQuitMessage(0); return 0; }
  if (message == WM_KEYDOWN && w == VK_ESCAPE) { DestroyWindow(window); return 0; }
  return DefWindowProcW(window, message, w, l);
}

struct Probe {
  long topLeft = 0;
  long topRight = 0;
  long bottomLeft = 0;
  long bottomRight = 0;
};

bool ReadBack(IDirect3DDevice9* device, UINT width, UINT height, Probe* probe) {
  IDirect3DSurface9* back = nullptr;
  IDirect3DSurface9* copy = nullptr;
  bool ok = false;
  if (SUCCEEDED(device->GetBackBuffer(0, 0, D3DBACKBUFFER_TYPE_MONO, &back))
      && SUCCEEDED(device->CreateOffscreenPlainSurface(width, height, D3DFMT_X8R8G8B8, D3DPOOL_SYSTEMMEM, &copy, nullptr))
      && SUCCEEDED(device->GetRenderTargetData(back, copy))) {
    D3DLOCKED_RECT locked{};
    if (SUCCEEDED(copy->LockRect(&locked, nullptr, D3DLOCK_READONLY))) {
      const UINT regionW = width / 3, regionH = height / 3;
      for (UINT y = 0; y < height; ++y) {
        const auto* row = reinterpret_cast<const DWORD*>(static_cast<const BYTE*>(locked.pBits) + y * locked.Pitch);
        for (UINT x = 0; x < width; ++x) {
          if ((row[x] & 0x00FFFFFF) == (kBackground & 0x00FFFFFF)) continue;
          const bool left = x < regionW, right = x >= width - regionW, top = y < regionH, bottom = y >= height - regionH;
          if (top && left) probe->topLeft++;
          else if (top && right) probe->topRight++;
          else if (bottom && left) probe->bottomLeft++;
          else if (bottom && right) probe->bottomRight++;
        }
      }
      copy->UnlockRect();
      ok = true;
    }
  }
  if (copy) copy->Release();
  if (back) back->Release();
  return ok;
}

}  // namespace

int wmain(int argc, wchar_t** argv) {
  bool fullscreen = false, ex = false, vsync = true, probe = false;
  double seconds = 20;
  for (int i = 1; i < argc; ++i) {
    if (!wcscmp(argv[i], L"--fullscreen")) fullscreen = true;
    else if (!wcscmp(argv[i], L"--ex")) ex = true;
    else if (!wcscmp(argv[i], L"--novsync")) vsync = false;
    else if (!wcscmp(argv[i], L"--probe")) probe = true;
    else if (!wcscmp(argv[i], L"--seconds") && i + 1 < argc) seconds = _wtof(argv[++i]);
  }
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  const UINT width = fullscreen ? GetSystemMetrics(SM_CXSCREEN) : 1280;
  const UINT height = fullscreen ? GetSystemMetrics(SM_CYSCREEN) : 720;
  WNDCLASSW type{};
  type.lpfnWndProc = Proc;
  type.hInstance = GetModuleHandleW(nullptr);
  type.hCursor = LoadCursor(nullptr, IDC_ARROW);
  type.lpszClassName = L"SeyirD3D9Test";
  RegisterClassW(&type);
  const DWORD style = fullscreen ? WS_POPUP : WS_OVERLAPPEDWINDOW;
  RECT frame{0, 0, static_cast<LONG>(width), static_cast<LONG>(height)};
  AdjustWindowRect(&frame, style, FALSE);
  HWND window = CreateWindowExW(0, type.lpszClassName, L"Seyir D3D9 test", style | WS_VISIBLE, 0, 0,
                                frame.right - frame.left, frame.bottom - frame.top, nullptr, nullptr, type.hInstance, nullptr);

  D3DPRESENT_PARAMETERS parameters{};
  parameters.Windowed = fullscreen ? FALSE : TRUE;
  parameters.BackBufferWidth = width;
  parameters.BackBufferHeight = height;
  parameters.BackBufferFormat = D3DFMT_X8R8G8B8;
  parameters.BackBufferCount = 1;
  parameters.SwapEffect = probe ? D3DSWAPEFFECT_COPY : D3DSWAPEFFECT_DISCARD;
  parameters.hDeviceWindow = window;
  parameters.EnableAutoDepthStencil = TRUE;
  parameters.AutoDepthStencilFormat = D3DFMT_D24S8;
  parameters.PresentationInterval = vsync ? D3DPRESENT_INTERVAL_ONE : D3DPRESENT_INTERVAL_IMMEDIATE;
  if (fullscreen) {
    DEVMODEW mode{sizeof(mode)};
    EnumDisplaySettingsW(nullptr, ENUM_CURRENT_SETTINGS, &mode);
    parameters.FullScreen_RefreshRateInHz = mode.dmDisplayFrequency;
  }
  IDirect3DDevice9* device = nullptr;
  IDirect3D9* d3d = nullptr;
  IDirect3D9Ex* d3dEx = nullptr;
  HRESULT result;
  if (ex) {
    Direct3DCreate9Ex(D3D_SDK_VERSION, &d3dEx);
    D3DDISPLAYMODEEX mode{sizeof(mode), width, height, parameters.FullScreen_RefreshRateInHz, D3DFMT_X8R8G8B8,
                          D3DSCANLINEORDERING_PROGRESSIVE};
    IDirect3DDevice9Ex* deviceEx = nullptr;
    result = d3dEx->CreateDeviceEx(D3DADAPTER_DEFAULT, D3DDEVTYPE_HAL, window, D3DCREATE_HARDWARE_VERTEXPROCESSING,
                                   &parameters, fullscreen ? &mode : nullptr, &deviceEx);
    device = deviceEx;
  } else {
    d3d = Direct3DCreate9(D3D_SDK_VERSION);
    result = d3d->CreateDevice(D3DADAPTER_DEFAULT, D3DDEVTYPE_HAL, window, D3DCREATE_HARDWARE_VERTEXPROCESSING,
                               &parameters, &device);
  }
  if (FAILED(result)) {
    printf("{\"type\":\"error\",\"hr\":\"0x%08lx\"}\n", static_cast<unsigned long>(result));
    return 1;
  }
  printf("{\"type\":\"ready\",\"pid\":%lu,\"fullscreen\":%s,\"ex\":%s,\"width\":%u,\"height\":%u}\n",
         GetCurrentProcessId(), fullscreen ? "true" : "false", ex ? "true" : "false", width, height);
  fflush(stdout);

  LARGE_INTEGER frequency, start, last, now;
  QueryPerformanceFrequency(&frequency);
  QueryPerformanceCounter(&start);
  last = start;
  long frames = 0, totalFrames = 0;
  double worstMs = 0, previous = 0;
  struct Vertex { float x, y, z, rhw; D3DCOLOR color; };
  MSG message;
  while (!g_quit) {
    while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) {
      TranslateMessage(&message);
      DispatchMessageW(&message);
    }
    if (g_quit) break;
    QueryPerformanceCounter(&now);
    const double elapsed = static_cast<double>(now.QuadPart - start.QuadPart) / frequency.QuadPart;
    if (elapsed >= seconds) break;
    const HRESULT cooperative = device->TestCooperativeLevel();
    if (cooperative == D3DERR_DEVICELOST) { Sleep(50); continue; }
    if (cooperative == D3DERR_DEVICENOTRESET) {
      device->Reset(&parameters);
      continue;
    }
    device->Clear(0, nullptr, D3DCLEAR_TARGET | D3DCLEAR_ZBUFFER, kBackground, 1.0f, 0);
    if (SUCCEEDED(device->BeginScene())) {
      // Moving square in the middle third; corners stay background colored.
      const float cx = width * 0.5f + std::sin(static_cast<float>(elapsed) * 2.0f) * width * 0.1f;
      const float cy = height * 0.5f;
      const float s = height * 0.12f;
      const Vertex quad[4] = {
        {cx - s, cy - s, 0.5f, 1.0f, D3DCOLOR_XRGB(240, 120, 40)},
        {cx + s, cy - s, 0.5f, 1.0f, D3DCOLOR_XRGB(250, 190, 60)},
        {cx - s, cy + s, 0.5f, 1.0f, D3DCOLOR_XRGB(200, 80, 30)},
        {cx + s, cy + s, 0.5f, 1.0f, D3DCOLOR_XRGB(250, 160, 40)},
      };
      device->SetFVF(D3DFVF_XYZRHW | D3DFVF_DIFFUSE);
      device->SetRenderState(D3DRS_LIGHTING, FALSE);
      device->DrawPrimitiveUP(D3DPT_TRIANGLESTRIP, 2, quad, sizeof(Vertex));
      device->EndScene();
    }
    device->Present(nullptr, nullptr, nullptr, nullptr);
    frames++;
    totalFrames++;
    const double frameMs = (elapsed - previous) * 1000.0;
    previous = elapsed;
    if (totalFrames > 5 && frameMs > worstMs) worstMs = frameMs;
    const double sinceReport = static_cast<double>(now.QuadPart - last.QuadPart) / frequency.QuadPart;
    if (sinceReport >= 1.0) {
      Probe found;
      const bool probed = probe && ReadBack(device, width, height, &found);
      printf("{\"type\":\"stats\",\"t\":%.1f,\"fps\":%.1f,\"frameMs\":%.3f,\"worstMs\":%.2f,\"probe\":%s,"
             "\"topLeft\":%ld,\"topRight\":%ld,\"bottomLeft\":%ld,\"bottomRight\":%ld}\n",
             elapsed, frames / sinceReport, sinceReport * 1000.0 / frames, worstMs, probed ? "true" : "false",
             found.topLeft, found.topRight, found.bottomLeft, found.bottomRight);
      fflush(stdout);
      frames = 0;
      worstMs = 0;
      last = now;
    }
  }
  device->Release();
  if (d3d) d3d->Release();
  if (d3dEx) d3dEx->Release();
  printf("{\"type\":\"exit\"}\n");
  return 0;
}
