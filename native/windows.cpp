#include <windows.h>
#include <dwmapi.h>
#include <tlhelp32.h>

#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstdint>
#include <map>
#include <set>
#include <string>
#include <vector>

// This helper only reads desktop metadata. It never activates, restores or changes a window.
static std::string utf8(const std::wstring& value) {
    const int length = static_cast<int>(value.size());
    const int bytes = WideCharToMultiByte(CP_UTF8, 0, value.data(), length, nullptr, 0, nullptr, nullptr);
    std::string result(static_cast<size_t>(bytes), '\0');
    WideCharToMultiByte(CP_UTF8, 0, value.data(), length, result.data(), bytes, nullptr, nullptr);
    return result;
}

static std::string json(const std::wstring& value) {
    std::string result = "\"";
    for (unsigned char character : utf8(value)) {
        if (character == '\\' || character == '"') { result += '\\'; result += static_cast<char>(character); }
        else if (character < 32) {
            char escaped[7];
            std::snprintf(escaped, sizeof(escaped), "\\u%04x", static_cast<unsigned int>(character));
            result += escaped;
        } else result += static_cast<char>(character);
    }
    return result + '"';
}

static std::string rectangle(const RECT& rect) {
    return "{\"x\":" + std::to_string(rect.left) + ",\"y\":" + std::to_string(rect.top)
        + ",\"width\":" + std::to_string(rect.right - rect.left)
        + ",\"height\":" + std::to_string(rect.bottom - rect.top) + "}";
}

static std::set<DWORD> excludedProcesses(DWORD root) {
    std::set<DWORD> excluded{GetCurrentProcessId()};
    if (root) excluded.insert(root);
    HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snapshot == INVALID_HANDLE_VALUE) return excluded;
    std::map<DWORD, DWORD> parents;
    PROCESSENTRY32W process{};
    process.dwSize = sizeof(process);
    for (BOOL ok = Process32FirstW(snapshot, &process); ok; ok = Process32NextW(snapshot, &process))
        parents[process.th32ProcessID] = process.th32ParentProcessID;
    CloseHandle(snapshot);
    for (int generation = 0; generation < 32; ++generation) {
        const auto previous = excluded.size();
        for (const auto& processPair : parents)
            if (excluded.count(processPair.second)) excluded.insert(processPair.first);
        if (previous == excluded.size()) break;
    }
    return excluded;
}

struct Inventory {
    std::set<DWORD> excluded;
    std::vector<std::string> monitors;
    std::vector<std::string> windows;
};

static BOOL CALLBACK enumerateMonitor(HMONITOR monitor, HDC, LPRECT, LPARAM context) {
    auto& inventory = *reinterpret_cast<Inventory*>(context);
    MONITORINFOEXW info{};
    info.cbSize = sizeof(info);
    if (GetMonitorInfoW(monitor, &info))
        inventory.monitors.push_back("{\"device\":" + json(info.szDevice)
            + ",\"bounds\":" + rectangle(info.rcMonitor)
            + ",\"primary\":" + ((info.dwFlags & MONITORINFOF_PRIMARY) ? "true}" : "false}"));
    return TRUE;
}

static BOOL CALLBACK enumerateWindow(HWND window, LPARAM context) {
    auto& inventory = *reinterpret_cast<Inventory*>(context);
    if (!IsWindowVisible(window) || window == GetShellWindow()) return TRUE;
    DWORD pid = 0;
    GetWindowThreadProcessId(window, &pid);
    if (inventory.excluded.count(pid)) return TRUE;
    const auto style = GetWindowLongPtrW(window, GWL_EXSTYLE);
    if ((style & WS_EX_TOOLWINDOW) || (GetWindow(window, GW_OWNER) && !(style & WS_EX_APPWINDOW))) return TRUE;
    DWORD cloaked = 0;
    if (SUCCEEDED(DwmGetWindowAttribute(window, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) && cloaked) return TRUE;
    const int length = std::min(GetWindowTextLengthW(window), 8192);
    if (length <= 0) return TRUE;
    std::wstring title(static_cast<size_t>(length) + 1, L'\0');
    const int written = GetWindowTextW(window, title.data(), length + 1);
    if (written <= 0) return TRUE;
    title.resize(static_cast<size_t>(written));
    // MonitorFromWindow uses the restored bounds for minimized windows.
    MONITORINFOEXW monitor{};
    monitor.cbSize = sizeof(monitor);
    if (!GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), &monitor)) return TRUE;
    RECT bounds{};
    GetWindowRect(window, &bounds);
    inventory.windows.push_back("{\"hwnd\":\"" + std::to_string(reinterpret_cast<uintptr_t>(window))
        + "\",\"pid\":" + std::to_string(pid) + ",\"title\":" + json(title)
        + ",\"monitor\":" + json(monitor.szDevice) + ",\"bounds\":" + rectangle(bounds)
        + ",\"minimized\":" + (IsIconic(window) ? "true}" : "false}"));
    return TRUE;
}

static void printArray(const std::vector<std::string>& values) {
    std::printf("[");
    for (size_t index = 0; index < values.size(); ++index)
        std::printf("%s%s", index ? "," : "", values[index].c_str());
    std::printf("]");
}

int main(int argc, char** argv) {
    // Prevent Windows from virtualizing window/monitor coordinates on mixed-DPI desktops.
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    Inventory inventory;
    inventory.excluded = excludedProcesses(argc > 1 ? std::strtoul(argv[1], nullptr, 10) : 0);
    if (!EnumDisplayMonitors(nullptr, nullptr, enumerateMonitor, reinterpret_cast<LPARAM>(&inventory))) return 1;
    if (!EnumWindows(enumerateWindow, reinterpret_cast<LPARAM>(&inventory))) return 1;
    std::printf("{\"monitors\":");
    printArray(inventory.monitors);
    std::printf(",\"windows\":");
    printArray(inventory.windows);
    std::printf("}\n");
    return 0;
}
