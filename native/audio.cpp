#include <windows.h>
#include <audioclient.h>
#include <audioclientactivationparams.h>
#include <audiopolicy.h>
#include <mmdeviceapi.h>
#include <tlhelp32.h>
#include <wrl.h>

#include <algorithm>
#include <cstdio>
#include <cstring>
#include <cwchar>
#include <fcntl.h>
#include <io.h>
#include <map>
#include <memory>
#include <set>
#include <stdexcept>
#include <string>
#include <vector>

using Microsoft::WRL::ComPtr;
using Microsoft::WRL::FtmBase;
using Microsoft::WRL::Make;
using Microsoft::WRL::RuntimeClass;
using Microsoft::WRL::RuntimeClassFlags;
using Microsoft::WRL::ClassicCom;

struct HandleCloser {
    void operator()(void* handle) const { if (handle && handle != INVALID_HANDLE_VALUE) CloseHandle(handle); }
};
using UniqueHandle = std::unique_ptr<void, HandleCloser>;

static void check(HRESULT result, const char* action) {
    if (SUCCEEDED(result)) return;
    char code[16];
    std::snprintf(code, sizeof(code), "0x%08lX", static_cast<unsigned long>(result));
    throw std::runtime_error(std::string(action) + " " + code);
}

struct Apartment {
    Apartment() { check(CoInitializeEx(nullptr, COINIT_MULTITHREADED), "CoInitializeEx"); }
    ~Apartment() { CoUninitialize(); }
};

struct ProcessInfo {
    DWORD parent;
    std::wstring name;
};

static std::map<DWORD, ProcessInfo> processTable() {
    std::map<DWORD, ProcessInfo> processes;
    UniqueHandle snapshot(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0));
    if (snapshot.get() == INVALID_HANDLE_VALUE) return processes;
    PROCESSENTRY32W entry{};
    entry.dwSize = sizeof(entry);
    for (BOOL ok = Process32FirstW(snapshot.get(), &entry); ok; ok = Process32NextW(snapshot.get(), &entry)) {
        processes.emplace(entry.th32ProcessID, ProcessInfo{entry.th32ParentProcessID, entry.szExeFile});
    }
    return processes;
}

static DWORD applicationRoot(DWORD pid, const std::map<DWORD, ProcessInfo>& processes) {
    for (int generation = 0; generation < 32; ++generation) {
        auto current = processes.find(pid);
        if (current == processes.end() || current->second.parent == pid) break;
        auto parent = processes.find(current->second.parent);
        if (parent == processes.end() || _wcsicmp(parent->second.name.c_str(), current->second.name.c_str()) != 0) break;
        pid = parent->first;
    }
    return pid;
}

static std::string utf8(const std::wstring& wide) {
    auto count = static_cast<int>(wide.size());
    int bytes = WideCharToMultiByte(CP_UTF8, 0, wide.data(), count, nullptr, 0, nullptr, nullptr);
    std::string out(static_cast<size_t>(bytes), '\0');
    WideCharToMultiByte(CP_UTF8, 0, wide.data(), count, out.data(), bytes, nullptr, nullptr);
    return out;
}

static std::set<DWORD> audioSessions() {
    ComPtr<IMMDeviceEnumerator> enumerator;
    check(CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_ALL, IID_PPV_ARGS(&enumerator)), "Device enumerator");
    ComPtr<IMMDeviceCollection> devices;
    check(enumerator->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, &devices), "Audio endpoints");
    UINT count = 0;
    check(devices->GetCount(&count), "GetCount");
    std::set<DWORD> pids;
    for (UINT index = 0; index < count; ++index) {
        ComPtr<IMMDevice> device;
        if (FAILED(devices->Item(index, &device))) continue;
        ComPtr<IAudioSessionManager2> manager;
        if (FAILED(device->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr, reinterpret_cast<void**>(manager.GetAddressOf())))) continue;
        ComPtr<IAudioSessionEnumerator> sessions;
        if (FAILED(manager->GetSessionEnumerator(&sessions))) continue;
        int sessionCount = 0;
        if (FAILED(sessions->GetCount(&sessionCount))) continue;
        for (int i = 0; i < sessionCount; ++i) {
            ComPtr<IAudioSessionControl> control;
            ComPtr<IAudioSessionControl2> session;
            if (FAILED(sessions->GetSession(i, &control)) || FAILED(control.As(&session))) continue;
            AudioSessionState state;
            DWORD pid = 0;
            if (session->IsSystemSoundsSession() != S_OK && SUCCEEDED(session->GetState(&state))
                && state != AudioSessionStateExpired && session->GetProcessId(&pid) == S_OK && pid != 0) {
                pids.insert(pid);
            }
        }
    }
    return pids;
}

static void listApplications(DWORD excludedPid) {
    auto processes = processTable();
    auto active = audioSessions();
    std::set<DWORD> listed;
    DWORD excludedRoot = applicationRoot(excludedPid, processes);
    for (DWORD pid : active) {
        DWORD root = applicationRoot(pid, processes);
        auto entry = processes.find(root);
        if (root == excludedRoot || entry == processes.end() || !listed.insert(root).second) continue;
        std::printf("%lu\t%s\n", root, utf8(entry->second.name).c_str());
    }
}

class Activation final : public RuntimeClass<RuntimeClassFlags<ClassicCom>, IActivateAudioInterfaceCompletionHandler, FtmBase> {
public:
    UniqueHandle ready{CreateEventW(nullptr, TRUE, FALSE, nullptr)};
    ComPtr<IAudioClient> client;
    HRESULT result = E_PENDING;

    STDMETHODIMP ActivateCompleted(IActivateAudioInterfaceAsyncOperation* operation) override {
        ComPtr<IUnknown> bridge;
        HRESULT activation = E_FAIL;
        result = operation->GetActivateResult(&activation, &bridge);
        if (SUCCEEDED(result)) result = activation;
        if (SUCCEEDED(result)) result = bridge.As(&client);
        SetEvent(ready.get());
        return S_OK;
    }
};

static void capture(DWORD pid) {
    UniqueHandle target(OpenProcess(SYNCHRONIZE, FALSE, pid));
    if (!target) throw std::runtime_error("Could not open selected process");
    auto activation = Make<Activation>();
    if (!activation || !activation->ready) throw std::runtime_error("Could not create activation callback");
    AUDIOCLIENT_ACTIVATION_PARAMS parameters{};
    parameters.ActivationType = AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK;
    parameters.ProcessLoopbackParams.TargetProcessId = pid;
    parameters.ProcessLoopbackParams.ProcessLoopbackMode = PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE;
    PROPVARIANT payload{};
    payload.vt = VT_BLOB;
    payload.blob.cbSize = sizeof(parameters);
    payload.blob.pBlobData = reinterpret_cast<BYTE*>(&parameters);
    ComPtr<IActivateAudioInterfaceAsyncOperation> operation;
    check(ActivateAudioInterfaceAsync(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, __uuidof(IAudioClient),
        &payload, activation.Get(), &operation), "ActivateAudioInterfaceAsync");
    if (WaitForSingleObject(activation->ready.get(), 8000) != WAIT_OBJECT_0) throw std::runtime_error("Audio activation timed out");
    check(activation->result, "Process loopback");

    WAVEFORMATEX format{};
    format.wFormatTag = WAVE_FORMAT_PCM;
    format.nChannels = 2;
    format.nSamplesPerSec = 48000;
    format.wBitsPerSample = 16;
    format.nBlockAlign = 4;
    format.nAvgBytesPerSec = 192000;
    const DWORD flags = AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM;
    auto client = activation->client;
    check(client->Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 0, 0, &format, nullptr), "Audio initialization");
    UniqueHandle sampleEvent(CreateEventW(nullptr, FALSE, FALSE, nullptr));
    if (!sampleEvent) throw std::runtime_error("Could not create capture event");
    check(client->SetEventHandle(sampleEvent.get()), "Audio event handle");
    ComPtr<IAudioCaptureClient> reader;
    check(client->GetService(IID_PPV_ARGS(&reader)), "Audio capture service");
    _setmode(_fileno(stdout), _O_BINARY);
    std::setvbuf(stdout, nullptr, _IONBF, 0);
    check(client->Start(), "Audio start");
    std::fputs("READY\n", stderr);
    std::fflush(stderr);
    HANDLE events[]{sampleEvent.get(), target.get()};
    std::vector<BYTE> packet;
    for (;;) {
        DWORD next = WaitForMultipleObjects(2, events, FALSE, INFINITE);
        if (next == WAIT_OBJECT_0 + 1) break;
        if (next != WAIT_OBJECT_0) throw std::runtime_error("Audio wait failed");
        UINT32 frames = 0;
        check(reader->GetNextPacketSize(&frames), "Next audio packet");
        while (frames) {
            BYTE* data = nullptr;
            DWORD flagsOut = 0;
            check(reader->GetBuffer(&data, &frames, &flagsOut, nullptr, nullptr), "Read audio packet");
            size_t bytes = static_cast<size_t>(frames) * format.nBlockAlign;
            packet.resize(bytes);
            if (flagsOut & AUDCLNT_BUFFERFLAGS_SILENT) {
                std::fill(packet.begin(), packet.end(), BYTE{});
            } else {
                std::memcpy(packet.data(), data, bytes);
            }
            check(reader->ReleaseBuffer(frames), "Release audio packet");
            if (std::fwrite(packet.data(), 1, bytes, stdout) != bytes) {
                client->Stop();
                return;
            }
            check(reader->GetNextPacketSize(&frames), "Next audio packet");
        }
    }
    client->Stop();
}

int wmain(int argc, wchar_t* argv[]) {
    try {
        if (argc != 3) throw std::runtime_error("Expected list|capture and a process ID");
        wchar_t* tail = nullptr;
        DWORD pid = std::wcstoul(argv[2], &tail, 10);
        if (*tail || pid == 0) throw std::runtime_error("Invalid process ID");
        Apartment apartment;
        if (std::wstring(argv[1]) == L"list") {
            listApplications(pid);
        } else if (std::wstring(argv[1]) == L"capture") {
            capture(pid);
        } else {
            throw std::runtime_error("Unknown command");
        }
        return 0;
    } catch (const std::exception& error) {
        std::fprintf(stderr, "%s\n", error.what());
        return 1;
    }
}
