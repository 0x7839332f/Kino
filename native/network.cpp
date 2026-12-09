#include <windows.h>
#include <netfw.h>
#include <shellapi.h>
#include <wrl/client.h>

#include <filesystem>
#include <memory>
#include <regex>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

using Microsoft::WRL::ComPtr;
namespace fs = std::filesystem;

struct CloseWinHandle {
    void operator()(void* handle) const {
        if (handle && handle != INVALID_HANDLE_VALUE) CloseHandle(handle);
    }
};
using Handle = std::unique_ptr<void, CloseWinHandle>;

static void require(bool condition, const char* error) {
    if (!condition) throw std::runtime_error(error);
}

static void report(HANDLE pipe, const std::string& message) {
    DWORD written = 0;
    if (pipe) WriteFile(pipe, message.data(), static_cast<DWORD>(message.size()), &written, nullptr);
}

static fs::path executablePath() {
    std::wstring path(32768, L'\0');
    const DWORD length = GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size()));
    require(length > 0 && length < path.size(), "invalid-helper-path");
    path.resize(length);
    return path;
}

static bool ownsPackage(HANDLE parent, const fs::path& expected) {
    std::wstring path(32768, L'\0');
    DWORD length = static_cast<DWORD>(path.size());
    if (!QueryFullProcessImageNameW(parent, 0, path.data(), &length)) return false;
    path.resize(length);
    return _wcsicmp(path.c_str(), expected.c_str()) == 0;
}

struct Settings {
    std::string network;
    std::string secret;
    std::string subnet;
    std::string address;
    unsigned long port;
};

static Settings readSettings(HANDLE pipe) {
    std::string frame;
    char chunk[256];
    while (frame.find("\n\n") == std::string::npos && frame.size() < 400) {
        DWORD count = 0;
        require(ReadFile(pipe, chunk, sizeof(chunk), &count, nullptr) && count > 0, "control-pipe-closed");
        frame.append(chunk, count);
    }
    require(frame.size() < 400 && frame.find("\n\n") != std::string::npos, "invalid-group");
    std::istringstream data(frame);
    Settings settings{};
    std::string port;
    std::getline(data, settings.network);
    std::getline(data, settings.secret);
    std::getline(data, settings.subnet);
    std::getline(data, settings.address);
    std::getline(data, port);
    const std::string octet = "(?:[0-9]|[1-9][0-9]|1[0-9]{2}|2[0-4][0-9]|25[0-5])";
    const std::string subnet = "^10\\." + octet + "\\.0\\.0/16$";
    const std::string address = "^10\\." + octet + "\\." + octet + "\\." + octet + "$";
    require(std::regex_match(settings.network, std::regex("^seyir-[a-f0-9]{32}$"))
        && std::regex_match(settings.secret, std::regex("^[a-f0-9]{64}$"))
        && std::regex_match(settings.subnet, std::regex(subnet))
        && std::regex_match(settings.address, std::regex(address))
        && std::regex_match(port, std::regex("^[1-9][0-9]{0,4}$")), "invalid-group");
    const std::string prefix = settings.subnet.substr(0, settings.subnet.size() - 7);
    require(settings.address.rfind(prefix + ".", 0) == 0
        && settings.address != prefix + ".0.0" && settings.address != prefix + ".255.255", "invalid-group-address");
    settings.port = std::stoul(port);
    require(settings.port <= 65535 && settings.port >= 1024, "invalid-local-port");
    return settings;
}

class LocalConfig {
public:
    LocalConfig(const Settings& settings, const std::wstring& session)
        : file_(fs::temp_directory_path() / (L"seyir-easytier-" + session + L".toml")) {
        handle_.reset(CreateFileW(file_.c_str(), GENERIC_WRITE, FILE_SHARE_READ, nullptr,
            CREATE_NEW, FILE_ATTRIBUTE_TEMPORARY, nullptr));
        require(handle_.get() != INVALID_HANDLE_VALUE, "config-create-failed");
        const std::string name = settings.network.substr(6, 10);
        const std::string content =
            "instance_name = \"Seyir\"\n"
            "hostname = \"Seyir\"\n"
            "dhcp = false\n"
            "ipv4 = \"" + settings.address + "/16\"\n"
            "listeners = [\"tcp://0.0.0.0:0\", \"udp://0.0.0.0:0\"]\n"
            "[network_identity]\nnetwork_name = \"" + settings.network + "\"\nnetwork_secret = \"" + settings.secret + "\"\n"
            "[[peer]]\nuri = \"tcp://225284.xyz:11010\"\n"
            "[[peer]]\nuri = \"tcp://dreamlife.indevs.in:11010\"\n"
            "[flags]\ndev_name = \"Seyir-" + name + "\"\n"
            "default_protocol = \"udp\"\nenable_encryption = true\nrelay_network_whitelist = \"\"\n"
            "enable_exit_node = false\naccept_dns = false\ndisable_upnp = true\nbind_device = false\n"
            "enable_udp_broadcast_relay = false\nmtu = 1360\n";
        DWORD written = 0;
        const auto bytes = static_cast<DWORD>(content.size());
        if (!WriteFile(handle_.get(), content.data(), bytes, &written, nullptr) || written != bytes) {
            handle_.reset();
            DeleteFileW(file_.c_str());
            throw std::runtime_error("config-write-failed");
        }
    }

    ~LocalConfig() {
        handle_.reset();
        DeleteFileW(file_.c_str());
    }
    const fs::path& path() const { return file_; }

private:
    fs::path file_;
    Handle handle_;
};

struct Bstr {
    explicit Bstr(const std::wstring& text) : value(SysAllocString(text.c_str())) {}
    ~Bstr() { SysFreeString(value); }
    BSTR value;
};

class Firewall {
public:
    Firewall() {
        ready_ = SUCCEEDED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED));
        ComPtr<INetFwPolicy2> policy;
        if (ready_ && SUCCEEDED(CoCreateInstance(__uuidof(NetFwPolicy2), nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&policy)))) {
            policy->get_Rules(&rules_);
        }
    }

    ~Firewall() {
        if (rules_) {
            for (const auto& name : names_) rules_->Remove(Bstr(name).value);
        }
        rules_.Reset();
        if (ready_) CoUninitialize();
    }

    bool add(const fs::path& application, const std::wstring& name, const std::wstring& subnet, long protocol) {
        if (!rules_) return false;
        ComPtr<INetFwRule> rule;
        if (FAILED(CoCreateInstance(__uuidof(NetFwRule), nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&rule)))) return false;
        if (FAILED(rule->put_Name(Bstr(name).value))
            || FAILED(rule->put_Grouping(Bstr(L"Seyir private network").value))
            || FAILED(rule->put_ApplicationName(Bstr(application.wstring()).value))
            || FAILED(rule->put_Protocol(protocol))
            || FAILED(rule->put_LocalAddresses(Bstr(subnet).value))
            || FAILED(rule->put_RemoteAddresses(Bstr(subnet).value))
            || FAILED(rule->put_Direction(NET_FW_RULE_DIR_IN))
            || FAILED(rule->put_Action(NET_FW_ACTION_ALLOW))
            || FAILED(rule->put_Profiles(NET_FW_PROFILE2_ALL))
            || FAILED(rule->put_Enabled(VARIANT_TRUE))) return false;
        if (protocol == NET_FW_IP_PROTOCOL_TCP && FAILED(rule->put_LocalPorts(Bstr(L"47884").value))) return false;
        if (FAILED(rules_->Add(rule.Get()))) return false;
        names_.push_back(name);
        return true;
    }

private:
    bool ready_ = false;
    ComPtr<INetFwRules> rules_;
    std::vector<std::wstring> names_;
};

static void runNetwork(HANDLE parent, HANDLE pipe, const fs::path& application,
    const fs::path& directory, const std::wstring& session) {
    const auto settings = readSettings(pipe);
    LocalConfig config(settings, session);
    const fs::path core = directory / L"easytier-core.exe";
    const std::wstring subnet(settings.subnet.begin(), settings.subnet.end());
    Firewall firewall;
    const std::wstring rulePrefix = L"Seyir private network " + session;
    const bool tcp = firewall.add(application, rulePrefix + L" TCP", subnet, NET_FW_IP_PROTOCOL_TCP);
    const bool udp = firewall.add(application, rulePrefix + L" UDP", subnet, NET_FW_IP_PROTOCOL_UDP);
    require(tcp && udp, "firewall-rule-failed");

    Handle job(CreateJobObjectW(nullptr, nullptr));
    require(static_cast<bool>(job), "job-create-failed");
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    require(SetInformationJobObject(job.get(), JobObjectExtendedLimitInformation, &limits, sizeof(limits)) != 0, "job-config-failed");

    std::wstring command = L"\"" + core.wstring() + L"\" --disable-env-parsing --config-file \""
        + config.path().wstring() + L"\" --rpc-portal 127.0.0.1:" + std::to_wstring(settings.port);
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    startup.dwFlags = STARTF_USESHOWWINDOW;
    startup.wShowWindow = SW_HIDE;
    PROCESS_INFORMATION child{};
    require(CreateProcessW(core.c_str(), command.data(), nullptr, nullptr, FALSE, CREATE_SUSPENDED | CREATE_NEW_CONSOLE,
        nullptr, directory.c_str(), &startup, &child) != 0, "engine-start-failed");
    Handle process(child.hProcess), thread(child.hThread);
    if (!AssignProcessToJobObject(job.get(), process.get())) {
        TerminateProcess(process.get(), 1);
        throw std::runtime_error("job-assign-failed");
    }
    require(ResumeThread(thread.get()) != static_cast<DWORD>(-1), "engine-start-failed");

    report(pipe, "started\n");
    HANDLE waits[] = {process.get(), parent};
    DWORD outcome;
    while ((outcome = WaitForMultipleObjects(2, waits, FALSE, 250)) == WAIT_TIMEOUT) {
        DWORD waiting = 0;
        if (!PeekNamedPipe(pipe, nullptr, 0, nullptr, &waiting, nullptr) || waiting > 0) break;
    }
    if (outcome != WAIT_OBJECT_0 && AttachConsole(child.dwProcessId)) {
        SetConsoleCtrlHandler(nullptr, TRUE);
        GenerateConsoleCtrlEvent(CTRL_C_EVENT, 0);
        FreeConsole();
    }
    if (outcome != WAIT_OBJECT_0 && WaitForSingleObject(process.get(), 2500) != WAIT_OBJECT_0) {
        TerminateJobObject(job.get(), 1);
    }
    if (outcome == WAIT_OBJECT_0) {
        DWORD result = 0;
        GetExitCodeProcess(process.get(), &result);
        report(pipe, "error:engine-exited-" + std::to_string(result) + "\n");
    }
}

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
    int count = 0;
    auto args = CommandLineToArgvW(GetCommandLineW(), &count);
    if (!args || count != 3) {
        if (args) LocalFree(args);
        return 1;
    }
    std::wstring pid = args[1], session = args[2];
    LocalFree(args);
    Handle pipe;
    try {
        require(std::regex_match(pid, std::wregex(L"^[1-9][0-9]{0,9}$"))
            && std::regex_match(session, std::wregex(L"^[0-9a-f]{32}$")), "invalid-launch");
        const DWORD id = std::stoul(pid);
        const auto directory = executablePath().parent_path();
        const auto application = directory.parent_path().parent_path() / L"Kino.exe";
        Handle parent(OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, id));
        require(parent && ownsPackage(parent.get(), application), "invalid-parent");
        const std::wstring path = L"\\\\.\\pipe\\seyir-network-" + session;
        pipe.reset(CreateFileW(path.c_str(), GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, 0, nullptr));
        require(pipe.get() != INVALID_HANDLE_VALUE, "control-pipe-missing");
        ULONG owner = 0;
        require(GetNamedPipeServerProcessId(pipe.get(), &owner) && owner == id, "invalid-control-pipe");
        runNetwork(parent.get(), pipe.get(), application, directory, session);
        return 0;
    } catch (const std::exception& error) {
        if (pipe && pipe.get() != INVALID_HANDLE_VALUE) report(pipe.get(), std::string("error:") + error.what() + "\n");
        return 1;
    }
}
