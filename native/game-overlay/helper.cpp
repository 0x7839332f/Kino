// seyir-game-overlay.exe
//   list          JSON array of running x64 processes that have Direct3D 9 loaded.
//   serve         Reads binary commands on stdin, writes JSON status lines to stdout.
//
// stdin command: uint32 type, uint32 a, uint32 b, then payload.
//   1 ATTACH  a=pid
//   2 FRAME   a=width b=height, payload width*height*4 BGRA premultiplied (0x0 clears)
//   3 SETTINGS a=enabled b=position
//   4 DETACH
#include <windows.h>
#include <d3d9.h>
#include <psapi.h>
#include <tlhelp32.h>
#include <atomic>
#include <cstdio>
#include <cstring>
#include <cwchar>
#include <mutex>
#include <string>
#include <thread>
#include <vector>
#include "shared.h"

using namespace seyir;

namespace {

std::mutex g_output;

void Emit(const std::string& line) {
  std::lock_guard<std::mutex> lock(g_output);
  fwrite(line.data(), 1, line.size(), stdout);
  fputc('\n', stdout);
  fflush(stdout);
}

std::string Utf8(const std::wstring& text) {
  if (text.empty()) return {};
  const int size = WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), nullptr, 0, nullptr, nullptr);
  std::string result(size, '\0');
  WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), result.data(), size, nullptr, nullptr);
  return result;
}

std::string Json(const std::wstring& value) {
  std::string text = Utf8(value), out = "\"";
  for (unsigned char c : text) {
    if (c == '"' || c == '\\') { out += '\\'; out += static_cast<char>(c); }
    else if (c < 0x20) { char buffer[8]; sprintf_s(buffer, "\\u%04x", c); out += buffer; }
    else out += static_cast<char>(c);
  }
  return out + "\"";
}

void EmitError(const wchar_t* code, const std::wstring& message) {
  Emit("{\"type\":\"error\",\"code\":" + Json(code) + ",\"message\":" + Json(message) + "}");
}

std::wstring Lower(std::wstring text) {
  for (auto& c : text) c = static_cast<wchar_t>(towlower(c));
  return text;
}

// Modules that indicate a kernel or user-mode anti-cheat. Seyir refuses to load
// its module into these processes instead of trying to work around protection.
const wchar_t* const kProtected[] = {
  L"easyanticheat", L"eac_launcher", L"beclient", L"battleye", L"vgk", L"vanguard",
  L"faceit", L"esea", L"xigncode", L"x3.xem", L"nprotect", L"gameguard", L"npggnt",
  L"ace-base", L"anticheatexpert", L"mhyprot", L"equ8", L"ricochet", L"punkbuster", L"pnkbstr",
};

struct ProcessInfo {
  DWORD pid = 0;
  std::wstring exe;
  std::wstring title;
  bool d3d9 = false;
  bool dxvk = false;
  bool ingame = false;
  std::wstring protection;
};

BOOL CALLBACK FindTitle(HWND window, LPARAM parameter) {
  auto* info = reinterpret_cast<ProcessInfo*>(parameter);
  DWORD pid = 0;
  GetWindowThreadProcessId(window, &pid);
  if (pid != info->pid || !IsWindowVisible(window) || GetWindow(window, GW_OWNER)) return TRUE;
  wchar_t title[256];
  if (GetWindowTextW(window, title, 256) > 0) {
    info->title = title;
    return FALSE;
  }
  return TRUE;
}

bool Inspect(DWORD pid, ProcessInfo* info) {
  HANDLE process = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, FALSE, pid);
  if (!process) return false;
  USHORT machine = 0, native = 0;
  BOOL wow = FALSE;
  bool x64 = true;
  using Wow2 = BOOL(WINAPI*)(HANDLE, USHORT*, USHORT*);
  auto wow2 = reinterpret_cast<Wow2>(GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "IsWow64Process2"));
  if (wow2 && wow2(process, &machine, &native)) x64 = machine == IMAGE_FILE_MACHINE_UNKNOWN && native == IMAGE_FILE_MACHINE_AMD64;
  else if (IsWow64Process(process, &wow)) x64 = !wow;
  if (!x64) {
    CloseHandle(process);
    return false;
  }
  HMODULE modules[1024];
  DWORD needed = 0;
  if (!EnumProcessModulesEx(process, modules, sizeof(modules), &needed, LIST_MODULES_64BIT)) {
    CloseHandle(process);
    return false;
  }
  wchar_t system[MAX_PATH];
  GetSystemDirectoryW(system, MAX_PATH);
  const std::wstring systemD3d9 = Lower(std::wstring(system) + L"\\d3d9.dll");
  const DWORD count = needed / sizeof(HMODULE);
  for (DWORD i = 0; i < count && i < 1024; ++i) {
    wchar_t path[MAX_PATH];
    if (!GetModuleFileNameExW(process, modules[i], path, MAX_PATH)) continue;
    const std::wstring lower = Lower(path);
    const std::wstring base = lower.substr(lower.find_last_of(L'\\') + 1);
    if (lower == systemD3d9) info->d3d9 = true;
    if (base.find(L"dxvk") != std::wstring::npos) info->dxvk = true;
    if (base == L"seyir-ingame64.dll") info->ingame = true;
    for (const wchar_t* name : kProtected) {
      if (base.find(name) != std::wstring::npos) info->protection = base;
    }
  }
  CloseHandle(process);
  info->pid = pid;
  EnumWindows(FindTitle, reinterpret_cast<LPARAM>(info));
  return true;
}

int List() {
  HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  if (snapshot == INVALID_HANDLE_VALUE) return 1;
  PROCESSENTRY32W entry{sizeof(entry)};
  std::string out = "[";
  bool first = true;
  const DWORD self = GetCurrentProcessId();
  for (BOOL more = Process32FirstW(snapshot, &entry); more; more = Process32NextW(snapshot, &entry)) {
    if (entry.th32ProcessID == self || entry.th32ProcessID <= 4) continue;
    ProcessInfo info;
    info.exe = entry.szExeFile;
    if (!Inspect(entry.th32ProcessID, &info) || !info.d3d9 || info.title.empty()) continue;
    const std::wstring exe = Lower(info.exe);
    // Seyir/Electron/Chromium host processes load d3d9 for video; they are not games.
    if (exe == L"seyir.exe" || exe == L"electron.exe" || exe == L"dwm.exe" || exe == L"explorer.exe") continue;
    if (!first) out += ",";
    first = false;
    out += "{\"pid\":" + std::to_string(info.pid) + ",\"exe\":" + Json(info.exe) + ",\"title\":" + Json(info.title)
        + ",\"dxvk\":" + (info.dxvk ? "true" : "false") + ",\"loaded\":" + (info.ingame ? "true" : "false")
        + ",\"protection\":" + Json(info.protection) + "}";
  }
  CloseHandle(snapshot);
  Emit(out + "]");
  return 0;
}

struct VtableInfo {
  VtableRef device{};
  VtableRef deviceEx{};
};

// Finds the System32 module that holds a vtable and records its offset.
bool Locate(const void* vtable, VtableRef* ref) {
  HMODULE module = nullptr;
  if (_wgetenv(L"SEYIR_OVERLAY_DEBUG")) {
    MEMORY_BASIC_INFORMATION memory{};
    VirtualQuery(vtable, &memory, sizeof(memory));
    const void* present = static_cast<void* const*>(vtable)[kSlotPresent];
    HMODULE owner = nullptr;
    wchar_t name[MAX_PATH] = L"?";
    if (GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                           static_cast<LPCWSTR>(present), &owner)) GetModuleFileNameW(owner, name, MAX_PATH);
    fwprintf(stderr, L"vtable %p type %lx protect %lx alloc %p; Present %p in %s\n", vtable, memory.Type,
             memory.Protect, memory.AllocationBase, present, name);
    static int calls = 0;
    const bool ex = calls++ > 0;
    for (int slot : {kSlotReset, kSlotPresent, kSlotPresentEx, kSlotResetEx}) {
      if (!ex && slot > kSlotPresent) break;
      const auto* bytes = static_cast<const uint8_t* const*>(vtable)[slot];
      fwprintf(stderr, L"slot %d %p:", slot, bytes);
      for (int i = 0; i < 24; ++i) fwprintf(stderr, L" %02x", bytes[i]);
      fwprintf(stderr, L"\n");
    }
  }
  if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                          static_cast<LPCWSTR>(vtable), &module)) return false;
  wchar_t path[MAX_PATH], system[MAX_PATH];
  if (!GetModuleFileNameW(module, path, MAX_PATH) || !GetSystemDirectoryW(system, MAX_PATH)) return false;
  if (_wgetenv(L"SEYIR_OVERLAY_DEBUG")) fwprintf(stderr, L"vtable %p in %s\n", vtable, path);
  const std::wstring full = Lower(path), folder = Lower(system) + L"\\";
  if (full.compare(0, folder.size(), folder) != 0) return false;
  const std::wstring base = full.substr(folder.size());
  if (base.empty() || base.size() >= 64 || base.find(L'\\') !=std::wstring::npos) return false;
  auto* dos = reinterpret_cast<IMAGE_DOS_HEADER*>(module);
  auto* nt = reinterpret_cast<IMAGE_NT_HEADERS*>(reinterpret_cast<uint8_t*>(module) + dos->e_lfanew);
  wcscpy_s(ref->module, base.c_str());
  ref->sizeOfImage = nt->OptionalHeader.SizeOfImage;
  ref->timeDateStamp = nt->FileHeader.TimeDateStamp;
  ref->rva = reinterpret_cast<uint64_t>(vtable) - reinterpret_cast<uint64_t>(module);
  return ref->rva < ref->sizeOfImage;
}

bool FindVtables(VtableInfo* info, std::wstring* failure) {
  if (!LoadLibraryW(L"d3d9.dll")) { *failure = L"Direct3D 9 yüklenemedi."; return false; }
  WNDCLASSW type{};
  type.lpfnWndProc = DefWindowProcW;
  type.hInstance = GetModuleHandleW(nullptr);
  type.lpszClassName = L"SeyirD3D9Probe";
  RegisterClassW(&type);
  HWND window = CreateWindowExW(0, type.lpszClassName, L"", WS_POPUP, 0, 0, 8, 8, nullptr, nullptr, type.hInstance, nullptr);
  D3DPRESENT_PARAMETERS parameters{};
  parameters.Windowed = TRUE;
  parameters.SwapEffect = D3DSWAPEFFECT_DISCARD;
  parameters.BackBufferFormat = D3DFMT_UNKNOWN;
  parameters.BackBufferWidth = 8;
  parameters.BackBufferHeight = 8;
  parameters.hDeviceWindow = window;
  const DWORD flags = D3DCREATE_SOFTWARE_VERTEXPROCESSING | D3DCREATE_FPU_PRESERVE;
  bool device = false, deviceEx = true;
  if (IDirect3D9* d3d = Direct3DCreate9(D3D_SDK_VERSION)) {
    IDirect3DDevice9* object = nullptr;
    if (SUCCEEDED(d3d->CreateDevice(D3DADAPTER_DEFAULT, D3DDEVTYPE_HAL, window, flags, &parameters, &object))) {
      device = Locate(*reinterpret_cast<void**>(object), &info->device);
      object->Release();
    }
    d3d->Release();
  }
  IDirect3D9Ex* d3dEx = nullptr;
  if (SUCCEEDED(Direct3DCreate9Ex(D3D_SDK_VERSION, &d3dEx))) {
    IDirect3DDevice9Ex* object = nullptr;
    if (SUCCEEDED(d3dEx->CreateDeviceEx(D3DADAPTER_DEFAULT, D3DDEVTYPE_HAL, window, flags, &parameters, nullptr, &object))) {
      deviceEx = Locate(*reinterpret_cast<void**>(object), &info->deviceEx);
      object->Release();
    }
    d3dEx->Release();
  }
  DestroyWindow(window);
  if (!device || !deviceEx) {
    *failure = L"Direct3D 9 aygıt yapısı okunamadı.";
    return false;
  }
  return true;
}

struct Session {
  DWORD pid = 0;
  HANDLE mapping = nullptr;
  HANDLE process = nullptr;
  OverlayShared* shared = nullptr;
};

Session g_session;
std::mutex g_sessionLock;
std::atomic<bool> g_running{true};

void Detach() {
  std::lock_guard<std::mutex> lock(g_sessionLock);
  if (g_session.shared) {
    InterlockedExchange(&g_session.shared->enabled, 0);
    UnmapViewOfFile(g_session.shared);
  }
  if (g_session.mapping) CloseHandle(g_session.mapping);
  if (g_session.process) CloseHandle(g_session.process);
  g_session = Session{};
}

bool Inject(HANDLE process, const std::wstring& dll, std::wstring* failure) {
  const SIZE_T bytes = (dll.size() + 1) * sizeof(wchar_t);
  void* remote = VirtualAllocEx(process, nullptr, bytes, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
  if (!remote) { *failure = L"Oyun sürecinde bellek ayrılamadı."; return false; }
  bool ok = WriteProcessMemory(process, remote, dll.c_str(), bytes, nullptr) != FALSE;
  HANDLE thread = nullptr;
  if (ok) {
    auto loader = reinterpret_cast<LPTHREAD_START_ROUTINE>(GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "LoadLibraryW"));
    thread = CreateRemoteThread(process, nullptr, 0, loader, remote, 0, nullptr);
    ok = thread != nullptr;
  }
  DWORD code = 0;
  if (thread) {
    ok = WaitForSingleObject(thread, 10000) == WAIT_OBJECT_0 && GetExitCodeThread(thread, &code) && code != 0;
    CloseHandle(thread);
  }
  VirtualFreeEx(process, remote, 0, MEM_RELEASE);
  if (!ok) *failure = L"Oyun içi modül oyuna yüklenemedi.";
  return ok;
}

void Attach(DWORD pid) {
  Detach();
  ProcessInfo info;
  if (pid == GetCurrentProcessId() || !Inspect(pid, &info)) {
    EmitError(L"access", L"Oyun süreci açılamadı. Oyun yönetici olarak çalışıyorsa Seyir de aynı yetkiyle açılmalı.");
    return;
  }
  if (!info.protection.empty()) {
    EmitError(L"protected", L"Bu oyunda anti-cheat modülü bulundu (" + info.protection + L"). Seyir oyun içi katmanı yüklemez.");
    return;
  }
  if (!info.d3d9) {
    EmitError(L"no-d3d9", info.dxvk ? L"Oyun Vulkan/DXVK ile çalışıyor; oyun içi katman yalnızca Direct3D 9 için hazır."
                                    : L"Bu süreçte Direct3D 9 bulunamadı.");
    return;
  }
  VtableInfo vtables;
  std::wstring failure;
  if (!FindVtables(&vtables, &failure)) {
    EmitError(L"probe", failure);
    return;
  }
  wchar_t name[64];
  SharedName(pid, name, 64);
  HANDLE mapping = CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, 0, sizeof(OverlayShared), name);
  if (!mapping) {
    EmitError(L"shared", L"Paylaşılan bellek açılamadı.");
    return;
  }
  const bool existed = GetLastError() == ERROR_ALREADY_EXISTS;
  auto* shared = static_cast<OverlayShared*>(MapViewOfFile(mapping, FILE_MAP_ALL_ACCESS, 0, 0, sizeof(OverlayShared)));
  if (!shared) {
    CloseHandle(mapping);
    EmitError(L"shared", L"Paylaşılan bellek açılamadı.");
    return;
  }
  if (!existed || shared->magic != kOverlayMagic || shared->version != kOverlayVersion) {
    memset(shared, 0, offsetof(OverlayShared, pixels));
    shared->windowed = -1;
  }
  shared->version = kOverlayVersion;
  shared->device = vtables.device;
  shared->deviceEx = vtables.deviceEx;
  shared->width[0] = shared->width[1] = 0;
  shared->height[0] = shared->height[1] = 0;
  InterlockedIncrement(&shared->sequence);
  InterlockedExchange64(&shared->heartbeat, static_cast<LONG64>(GetTickCount64()));
  InterlockedExchange(&shared->magic, kOverlayMagic);
  MemoryBarrier();

  HANDLE process = OpenProcess(PROCESS_CREATE_THREAD | PROCESS_QUERY_INFORMATION | PROCESS_VM_OPERATION
                               | PROCESS_VM_WRITE | PROCESS_VM_READ | SYNCHRONIZE, FALSE, pid);
  if (!process) {
    UnmapViewOfFile(shared);
    CloseHandle(mapping);
    EmitError(L"access", L"Oyun sürecine erişilemedi. Oyun yönetici olarak çalışıyorsa Seyir de aynı yetkiyle açılmalı.");
    return;
  }
  {
    std::lock_guard<std::mutex> lock(g_sessionLock);
    g_session = Session{pid, mapping, process, shared};
  }
  if (!info.ingame) {
    wchar_t self[MAX_PATH];
    GetModuleFileNameW(nullptr, self, MAX_PATH);
    std::wstring dll(self);
    dll = dll.substr(0, dll.find_last_of(L'\\') + 1) + L"seyir-ingame64.dll";
    if (GetFileAttributesW(dll.c_str()) == INVALID_FILE_ATTRIBUTES) {
      Detach();
      EmitError(L"missing", L"Oyun içi katman modülü bulunamadı.");
      return;
    }
    if (!Inject(process, dll, &failure)) {
      Detach();
      EmitError(L"inject", failure);
      return;
    }
  }
  const ULONGLONG deadline = GetTickCount64() + 6000;
  while (GetTickCount64() < deadline && shared->hookState != kHookInstalled && shared->hookState >= 0) Sleep(25);
  const LONG state = shared->hookState;
  if (state != kHookInstalled) {
    const wchar_t* message = state == kHookModuleMismatch ? L"Oyunun Direct3D 9 sürümü Seyir ile eşleşmedi."
        : state == kHookNoD3D9 ? L"Oyunda sistem Direct3D 9 modülü bulunamadı."
        : L"Oyun içi katman oyunda başlatılamadı.";
    Detach();
    EmitError(L"hook", message);
    return;
  }
  Emit("{\"type\":\"attached\",\"pid\":" + std::to_string(pid) + ",\"exe\":" + Json(info.exe) + "}");
}

bool ReadExact(HANDLE input, void* buffer, size_t bytes) {
  auto* cursor = static_cast<uint8_t*>(buffer);
  while (bytes) {
    DWORD read = 0;
    const DWORD chunk = bytes > (1u << 20) ? (1u << 20) : static_cast<DWORD>(bytes);
    if (!ReadFile(input, cursor, chunk, &read, nullptr) || read == 0) return false;
    cursor += read;
    bytes -= read;
  }
  return true;
}

void Monitor() {
  LONG64 lastPresents = 0, lastDraws = 0;
  ULONGLONG lastReport = GetTickCount64();
  while (g_running) {
    Sleep(250);
    std::lock_guard<std::mutex> lock(g_sessionLock);
    OverlayShared* shared = g_session.shared;
    if (!shared) continue;
    InterlockedExchange64(&shared->heartbeat, static_cast<LONG64>(GetTickCount64()));
    if (WaitForSingleObject(g_session.process, 0) == WAIT_OBJECT_0) {
      const DWORD pid = g_session.pid;
      UnmapViewOfFile(shared);
      CloseHandle(g_session.mapping);
      CloseHandle(g_session.process);
      g_session = Session{};
      Emit("{\"type\":\"exited\",\"pid\":" + std::to_string(pid) + "}");
      continue;
    }
    const ULONGLONG now = GetTickCount64();
    if (now - lastReport < 1000) continue;
    const double seconds = (now - lastReport) / 1000.0;
    lastReport = now;
    const LONG64 presents = shared->presentCount, draws = shared->drawCount;
    char line[512];
    sprintf_s(line, "{\"type\":\"status\",\"pid\":%lu,\"presentsPerSecond\":%.1f,\"drawsPerSecond\":%.1f,\"presents\":%lld,"
              "\"draws\":%lld,\"width\":%ld,\"height\":%ld,\"windowed\":%ld,\"drawMicros\":%ld,\"error\":%ld,\"uploads\":%ld}",
              g_session.pid, (presents - lastPresents) / seconds, (draws - lastDraws) / seconds, presents, draws,
              shared->backBufferWidth, shared->backBufferHeight, shared->windowed, shared->drawMicros, shared->hookError,
              shared->uploadCount);
    lastPresents = presents;
    lastDraws = draws;
    Emit(line);
  }
}

bool Blank(const uint8_t* pixels, size_t count) {
  for (size_t i = 3; i < count; i += 4) {
    if (pixels[i]) return false;
  }
  return true;
}

int Serve() {
  HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
  std::thread monitor(Monitor);
  std::vector<uint8_t> frame;
  Emit("{\"type\":\"ready\"}");
  for (;;) {
    uint32_t header[3];
    if (!ReadExact(input, header, sizeof(header))) break;
    const uint32_t type = header[0], a = header[1], b = header[2];
    if (type == 1) {
      Attach(a);
    } else if (type == 2) {
      if (a > kMaxWidth || b > kMaxHeight) break;
      const size_t bytes = static_cast<size_t>(a) * b * 4;
      frame.resize(bytes);
      if (bytes && !ReadExact(input, frame.data(), bytes)) break;
      std::lock_guard<std::mutex> lock(g_sessionLock);
      OverlayShared* shared = g_session.shared;
      if (!shared) continue;
      const bool blank = !bytes || Blank(frame.data(), bytes);
      const LONG back = (shared->front & 1) ^ 1;
      if (!blank) memcpy(shared->pixels[back], frame.data(), bytes);
      shared->width[back] = blank ? 0 : a;
      shared->height[back] = blank ? 0 : b;
      MemoryBarrier();
      InterlockedExchange(&shared->front, back);
      InterlockedIncrement(&shared->sequence);
    } else if (type == 3) {
      std::lock_guard<std::mutex> lock(g_sessionLock);
      if (g_session.shared) {
        InterlockedExchange(&g_session.shared->position, static_cast<LONG>(b & 3));
        InterlockedExchange(&g_session.shared->enabled, a ? 1 : 0);
      }
    } else if (type == 4) {
      Detach();
      Emit("{\"type\":\"detached\"}");
    } else {
      break;
    }
  }
  g_running = false;
  monitor.join();
  Detach();
  return 0;
}

}  // namespace

int wmain(int argc, wchar_t** argv) {
  if (argc >= 2 && wcscmp(argv[1], L"list") == 0) return List();
  if (argc >= 2 && wcscmp(argv[1], L"serve") == 0) return Serve();
  fwprintf(stderr, L"usage: seyir-game-overlay list|serve\n");
  return 2;
}
