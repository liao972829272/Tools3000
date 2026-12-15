#include "ui/ToolWindow.h"

#include "core/Tools3000Version.h"
#include "core/config/ConfigManager.h"
#include "core/events/MainThreadDispatcher.h"
#include "core/hotkey/HotkeyManager.h"
#include "core/ipc/MessageBridge.h"
#include "core/utils/DpiUtils.h"
#include "core/utils/WinCallbackGuard.h"
#include "core/utils/WinUtils.h"
#include "ui/KeyboardPipeline.h"
#include "ui/WebViewDpi.h"
#include "ui/WebViewSecurity.h"
#include "resource.h"

#include <dwmapi.h>
#include <wrl.h>
#include <utility>

namespace tools3000::ui {
namespace {
using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;
using core::WinUtils;
namespace dpi = core::dpi;
using json = nlohmann::json;
constexpr UINT_PTR IdleTimer = 1;
constexpr UINT_PTR LoadTimer = 2;
constexpr UINT DismissOnBlur = WM_APP + 1;
constexpr UINT ReleaseSurface = WM_APP + 2;

WPARAM sizingEdge(const std::string& edge) {
    if (edge == "top") return WMSZ_TOP;
    if (edge == "bottom") return WMSZ_BOTTOM;
    if (edge == "left") return WMSZ_LEFT;
    if (edge == "right") return WMSZ_RIGHT;
    if (edge == "top_left") return WMSZ_TOPLEFT;
    if (edge == "top_right") return WMSZ_TOPRIGHT;
    if (edge == "bottom_left") return WMSZ_BOTTOMLEFT;
    if (edge == "bottom_right") return WMSZ_BOTTOMRIGHT;
    return 0;
}
} // namespace

ToolWindow& ToolWindow::scratchpad() {
    static ToolWindow window(Kind::Scratchpad);
    return window;
}

ToolWindow& ToolWindow::codec() {
    static ToolWindow window(Kind::Codec);
    return window;
}

std::string ToolWindow::enabledKey() const {
    return std::string("/plugins/") + moduleId() + "/enabled";
}

bool ToolWindow::enabled() const {
    // Preserve both shortcuts when upgrading an installation without these keys.
    return core::ConfigManager::instance().get<bool>(enabledKey(), true);
}

void ToolWindow::registerModules() {
    using namespace core;
    auto& bridge = MessageBridge::instance();
    auto& hotkeys = HotkeyManager::instance();
    for (auto* tool : {&codec(), &scratchpad()}) {
        const auto name = tool->shortcutName();
        const HotkeyDef fallback = tool->isCodec()
            ? HotkeyDef{ModKey::Ctrl | ModKey::Alt, 'E'} : HotkeyDef{ModKey::Alt, 'C'};
        const auto text = ConfigManager::instance().get<std::string>(
            std::string("/hotkeys/") + name, fallback.toString());
        const auto key = text.empty() ? HotkeyDef{} : HotkeyDef::fromString(text).value_or(fallback);
        hotkeys.setHotkeyFeatureEnabled(name, tool->enabled());
        hotkeys.registerHotkey(name, key, [tool] {
            MainThreadDispatcher::instance().post([tool] { tool->toggle(); });
        });

        const auto open = [tool](const json& params) -> json {
            if (!tool->enabled()) return {{"success", false}};
            auto input = tool->isCodec() && params.is_object() && params.contains("input") &&
                params["input"].is_string() ? params["input"].get<std::string>() : std::string{};
            if (input.size() > 65536) return {{"success", false}};
            MainThreadDispatcher::instance().post([tool, input = std::move(input)] {
                tool->show(input);
            });
            return {{"success", true}};
        };
        bridge.registerHostHandler(std::string(tool->surface()) + ".show", open);
        if (tool->isCodec()) bridge.registerHostHandler("search.openCodec", open);
    }
    bridge.registerHostHandler("search.codecEnabled", [](const json&) -> json {
        return codec().enabled();
    });

    // The EXE owns these windows. The core DLL still provides the ordinary plugin list.
    bridge.registerHostHandler("plugins.getToolModules", [](const json&) -> json {
        json items = json::array();
        for (const auto* tool : {&codec(), &scratchpad()}) {
            const bool active = tool->enabled();
            items.push_back({
                {"id", tool->moduleId()}, {"name", tool->isCodec() ? "Codec" : "Scratchpad"},
                {"fileName", "Tools3000.exe"}, {"version", tools3000::version::string()},
                {"abiVersion", 1}, {"isExtension", false}, {"restartRequired", false},
                {"enabled", active}, {"active", active}, {"state", active ? "running" : "disabled"},
                {"capabilities", {"floating-window", "global-hotkey"}}, {"permissions", json::array()}
            });
        }
        return items;
    });
    bridge.registerHostHandler("plugins.setToolEnabled", [](const json& params) -> json {
        if (!params.is_object() || !params.contains("enabled") || !params["enabled"].is_boolean())
            return {{"success", false}};
        const auto id = params.value("id", "");
        auto* tool = id == "codec" ? &codec() : id == "calculator" ? &scratchpad() : nullptr;
        if (!tool) return {{"success", false}};
        const bool active = params["enabled"].get<bool>();
        if (!ConfigManager::instance().set<bool>(tool->enabledKey(), active)) return {{"success", false}};
        HotkeyManager::instance().setHotkeyFeatureEnabled(tool->shortcutName(), active);
        if (!active) {
            MainThreadDispatcher::instance().post([tool] {
                if (!tool->enabled()) {
                    tool->m_pendingInput.clear();
                    tool->hide();
                }
            });
        }
        MessageBridge::instance().pushEvent("plugins:changed", {{"id", id}, {"enabled", active}});
        return {{"success", true}, {"restartRequired", false}};
    });
}

bool ToolWindow::create() {
    WNDCLASSEXW wc{sizeof(wc)};
    wc.hInstance = GetModuleHandleW(nullptr);
    wc.lpszClassName = isCodec() ? L"Tools3000_CodecWindow" : L"Tools3000_ScratchpadWindow";
    wc.lpfnWndProc = windowProc;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hIcon = LoadIconW(wc.hInstance, MAKEINTRESOURCEW(IDI_APP_ICON));
    if (!RegisterClassExW(&wc) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) return false;

    const HMONITOR monitor = dpi::activeMonitor();
    const auto area = dpi::workArea(monitor);
    const float scale = dpi::scaleForMonitor(monitor);
    const SIZE size = dpi::fitSizeToWorkArea(
        {dpi::scaleMetric(isCodec() ? 820 : 780, scale), dpi::scaleMetric(isCodec() ? 610 : 510, scale)}, area, dpi::scaleMetric(12, scale));
    const int x = area.left + (area.right - area.left - size.cx) / 2;
    const int y = area.top + (area.bottom - area.top - size.cy) / 2;
    m_hwnd = CreateWindowExW(WS_EX_TOOLWINDOW, wc.lpszClassName,
        isCodec() ? L"Tools3000 Codec" : L"Tools3000 Calculator",
        WS_POPUP | WS_THICKFRAME | WS_SYSMENU | WS_MAXIMIZEBOX | WS_CLIPCHILDREN,
        x, y, size.cx, size.cy, nullptr, nullptr, wc.hInstance, nullptr);
    if (!m_hwnd) return false;
    SetWindowLongPtrW(m_hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(this));
    const MARGINS margins{1,1,1,1};
    DwmExtendFrameIntoClientArea(m_hwnd, &margins);
    SetWindowPos(m_hwnd, nullptr, 0, 0, 0, 0, SWP_NOZORDER | SWP_NOMOVE | SWP_NOSIZE |
                 SWP_FRAMECHANGED | SWP_NOACTIVATE);
    WinUtils::applyUniversalRoundedCorners(m_hwnd, size.cx, size.cy, dpi::scaleMetric(12, scale));
    return true;
}

void ToolWindow::toggle() {
    if (m_wanted) hide();
    else show();
}

void ToolWindow::show(std::string input) {
    if (!enabled()) return;
    if (!input.empty()) m_pendingInput = std::move(input);
    m_wanted = true;
    if (!m_hwnd) {
        if (!create()) {
            m_wanted = false;
            LOG_ERROR("Tool window creation failed: {}", GetLastError());
            return;
        }
        initialize();
        return;
    }
    KillTimer(m_hwnd, IdleTimer);
    if (m_ready) present();
}

void ToolWindow::present() {
    if (!m_wanted || !m_ready || !m_controller) return;
    if (!IsZoomed(m_hwnd)) {
        RECT rect{};
        GetWindowRect(m_hwnd, &rect);
        auto work = dpi::workArea(MonitorFromRect(&rect, MONITOR_DEFAULTTONEAREST));
        auto visible = dpi::clampWindowToWorkArea(rect, work);
        SetWindowPos(m_hwnd, nullptr, visible.left, visible.top, visible.right - visible.left,
            visible.bottom - visible.top, SWP_NOACTIVATE | SWP_NOZORDER);
    }
    m_suspend.resume(m_view.Get(), surface());
    m_controller->put_IsVisible(TRUE);
    syncWebViewDpi(m_controller.Get(), m_hwnd);
    ShowWindow(m_hwnd, IsZoomed(m_hwnd) ? SW_SHOWMAXIMIZED : SW_SHOW);
    (void)WinUtils::activateWindowForeground(m_hwnd);
    m_controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    notifyState(true);
}

void ToolWindow::hide() {
    if (!m_hwnd || !m_wanted) return;
    m_wanted = false;
    ShowWindow(m_hwnd, SW_HIDE);
    if (m_controller && m_ready) {
        m_controller->put_IsVisible(FALSE);
        m_suspend.requestSuspend(m_view.Get(), surface());
    }
    SetTimer(m_hwnd, IdleTimer, 180000, nullptr);
}

void ToolWindow::destroy() {
    ++m_generation;
    m_wanted = m_ready = m_pinned = false;
    m_pendingInput.clear();
    const HWND hwnd = std::exchange(m_hwnd, nullptr);
    if (hwnd) SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
    if (m_listener) WebViewEnvironmentManager::instance().unregisterEnvironmentLostListener(
        std::exchange(m_listener, 0));
    m_suspend.abandon();
    if (m_controller) m_controller->Close();
    m_view.Reset();
    m_controller.Reset();
    m_lease.reset();
    if (hwnd) DestroyWindow(hwnd);
}

void ToolWindow::initialize() {
    const auto generation = ++m_generation;
    auto& manager = WebViewEnvironmentManager::instance();
    m_lease = manager.acquireSurfaceLease();
    m_suspend.reset();
    SetTimer(m_hwnd, LoadTimer, 30000, nullptr);
    m_listener = manager.registerEnvironmentLostListener([this, generation](uint64_t) {
        if (generation == m_generation) PostMessageW(m_hwnd, ReleaseSurface, 0, 0);
    });
    manager.acquire([this, generation](HRESULT result, ICoreWebView2Environment* env) {
        if (generation != m_generation) return;
        if (SUCCEEDED(result) && env) {
            result = env->CreateCoreWebView2Controller(m_hwnd,
                Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                    [this, generation](HRESULT hr, ICoreWebView2Controller* controller) -> HRESULT {
                        if (generation != m_generation) {
                            if (controller) controller->Close();
                            return S_OK;
                        }
                        m_controller = controller;
                        if (FAILED(hr) || !controller || !connect()) {
                            LOG_ERROR("Tool WebView initialization failed: {}", static_cast<unsigned>(hr));
                            PostMessageW(m_hwnd, ReleaseSurface, 0, 0);
                        }
                        return S_OK;
                    }).Get());
        }
        if (FAILED(result) || !env) {
            LOG_ERROR("Tool environment failed: {}", static_cast<unsigned>(result));
            PostMessageW(m_hwnd, ReleaseSurface, 0, 0);
        }
    });
}

bool ToolWindow::connect() {
    if (FAILED(m_controller->get_CoreWebView2(&m_view)) || !m_view) return false;
    syncWebViewDpi(m_controller.Get(), m_hwnd);
    KeyboardPipeline::applyWebKeyboardPolicy(m_controller.Get(), false);
    ComPtr<ICoreWebView2Settings> settings;
    if (SUCCEEDED(m_view->get_Settings(&settings)) && settings) {
        settings->put_AreDevToolsEnabled(FALSE);
        settings->put_AreDefaultContextMenusEnabled(FALSE);
        settings->put_IsStatusBarEnabled(FALSE);
        settings->put_IsZoomControlEnabled(FALSE);
    }
    ComPtr<ICoreWebView2_3> mapping;
    auto folder = WinUtils::getExeDirectory() / L"ui";
    if (FAILED(m_view.As(&mapping)) || FAILED(mapping->SetVirtualHostNameToFolderMapping(
        L"tools3000.local", folder.c_str(), COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY_CORS))) return false;
    web_security::applyNavigationPolicy(m_view.Get());
    WebViewEnvironmentManager::applyReducedGpuFlagIfNeeded(m_view.Get());
    const auto generation = m_generation;
    EventRegistrationToken token{};
    if (FAILED(m_view->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>(
        [this, generation](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
            if (generation == m_generation) {
                core::invokeVoidWinCallbackNoThrow("ToolWindow.message", [&] { handleMessage(args); });
            }
            return S_OK;
        }).Get(), &token))) return false;
    m_view->add_ProcessFailed(Callback<ICoreWebView2ProcessFailedEventHandler>(
        [this, generation](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* args) -> HRESULT {
            COREWEBVIEW2_PROCESS_FAILED_KIND kind{};
            if (generation == m_generation && SUCCEEDED(args->get_ProcessFailedKind(&kind)) &&
                WebViewEnvironmentManager::classifyProcessFailure(kind) != WebViewProcessFailureAction::IgnoreNonFatal) {
                PostMessageW(m_hwnd, ReleaseSurface, 0, 0);
            }
            return S_OK;
        }).Get(), &token);
    return SUCCEEDED(m_view->Navigate(isCodec()
        ? L"https://tools3000.local/index.html?codec=1"
        : L"https://tools3000.local/index.html?scratchpad=1"));
}

void ToolWindow::notifyState(bool focus) {
    if (!m_view || !m_ready) return;
    json event = {{"type", "event"}, {"event", isCodec() ? "codec:state" : "scratchpad:state"},
        {"data", {{"pinned", m_pinned}, {"maximized", IsZoomed(m_hwnd) != FALSE}, {"focus", focus}}}};
    if (focus && !m_pendingInput.empty()) {
        event["data"]["input"] = std::exchange(m_pendingInput, std::string{});
    }
    m_view->PostWebMessageAsJson(WinUtils::utf8ToWstring(event.dump()).c_str());
}

// Dispatch window actions locally so closing this surface cannot close Settings.
void ToolWindow::handleMessage(ICoreWebView2WebMessageReceivedEventArgs* args) {
    if (!web_security::isTrustedMessageSource(args)) return;
    LPWSTR raw = nullptr;
    if (FAILED(args->TryGetWebMessageAsString(&raw)) || !raw) return;
    std::unique_ptr<wchar_t, decltype(&CoTaskMemFree)> text(raw, CoTaskMemFree);
    if (wcsnlen_s(raw, 4097) > 4096) return;
    const auto request = json::parse(WinUtils::wstringToUtf8(raw), nullptr, false);
    if (!request.is_object() || !request.contains("id") || !request["id"].is_number_integer()) return;
    const auto method = request.value("method", "");
    const auto params = request.value("params", json::object());
    json reply = {{"id", request["id"]}, {"result", {{"success", true}}}};
    if (method == (isCodec() ? "codec.ready" : "scratchpad.ready")) {
        KillTimer(m_hwnd, LoadTimer);
        if (!m_ready) {
            m_ready = true;
            LOG_DEBUG("{} window ready", surface());
            if (m_wanted) present();
            else m_controller->put_IsVisible(FALSE);
        }
    } else if (method == (isCodec() ? "codec.pin" : "scratchpad.pin")) {
        const bool desired = params.value("pinned", false);
        if (SetWindowPos(m_hwnd, desired ? HWND_TOPMOST : HWND_NOTOPMOST, 0, 0, 0, 0,
                         SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)) m_pinned = desired;
        notifyState(false);
    } else if (method == "window.close") {
        PostMessageW(m_hwnd, WM_CLOSE, 0, 0);
    } else if (method == "window.toggleMaximize") {
        ShowWindow(m_hwnd, IsZoomed(m_hwnd) ? SW_RESTORE : SW_MAXIMIZE);
    } else if (method == "window.dragMove") {
        ReleaseCapture();
        PostMessageW(m_hwnd, WM_NCLBUTTONDOWN, HTCAPTION, GetMessagePos());
    } else if (method == "window.startResize") {
        const WPARAM edge = sizingEdge(params.value("edge", ""));
        if (edge && !IsZoomed(m_hwnd)) {
            ReleaseCapture();
            PostMessageW(m_hwnd, WM_SYSCOMMAND, SC_SIZE | edge, 0);
        }
    } else if (method == "general.getSettings") {
        reply["result"] = core::MessageBridge::instance().invokeHandler(method);
    } else {
        reply = {{"id", request["id"]}, {"error", "Unsupported tool window action"}};
    }
    m_view->PostWebMessageAsJson(WinUtils::utf8ToWstring(reply.dump()).c_str());
}

LRESULT CALLBACK ToolWindow::windowProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    return core::invokeWndProcNoThrow("ToolWindow", hwnd, msg, wp, lp, [&]() -> LRESULT {
        auto* self = reinterpret_cast<ToolWindow*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
        if (!self) return DefWindowProcW(hwnd, msg, wp, lp);
        LRESULT nc = 0;
        if (WinUtils::handleFramelessNonClientMessage(hwnd, msg, wp, lp, nc)) return nc;
        if (KeyboardPipeline::filterWindowMessage(hwnd, msg, wp, lp)) return 0;
        switch (msg) {
        case WM_NCCALCSIZE:
            if (wp && IsZoomed(hwnd)) {
                reinterpret_cast<NCCALCSIZE_PARAMS*>(lp)->rgrc[0] =
                    dpi::workArea(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST));
            }
            return 0;
        case WM_GETMINMAXINFO: {
            const float scale = dpi::scaleForWindow(hwnd);
            const auto size = dpi::fitSizeToWorkArea({dpi::scaleMetric(430, scale), dpi::scaleMetric(300, scale)},
                dpi::workArea(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)), 0);
            reinterpret_cast<MINMAXINFO*>(lp)->ptMinTrackSize = {size.cx, size.cy};
            return 0;
        }
        case WM_DPICHANGED: {
            const auto* r = reinterpret_cast<const RECT*>(lp);
            SetWindowPos(hwnd, nullptr, r->left, r->top, r->right-r->left, r->bottom-r->top,
                         SWP_NOZORDER | SWP_NOACTIVATE);
            syncWebViewDpi(self->m_controller.Get(), hwnd);
            return 0;
        }
        case WM_MOVE:
            if (self->m_controller) self->m_controller->NotifyParentWindowPositionChanged();
            break;
        case WM_SIZE:
            if (wp != SIZE_MINIMIZED) {
                if (IsZoomed(hwnd)) SetWindowRgn(hwnd, nullptr, TRUE);
                else WinUtils::applyUniversalRoundedCorners(hwnd, LOWORD(lp), HIWORD(lp),
                    dpi::scaleMetric(12, dpi::scaleForWindow(hwnd)));
                syncWebViewDpi(self->m_controller.Get(), hwnd);
                self->notifyState(false);
            }
            return 0;
        case WM_ACTIVATE:
            if (LOWORD(wp) == WA_INACTIVE && !self->m_pinned) PostMessageW(hwnd, DismissOnBlur, 0, 0);
            break;
        case DismissOnBlur:
            // The native file picker owns focus while choosing an image or file.
            if (!self->m_pinned && IsWindowEnabled(hwnd) && GetForegroundWindow() != hwnd &&
                GetWindow(GetForegroundWindow(), GW_OWNER) != hwnd) self->hide();
            return 0;
        case WM_CLOSE:
            self->hide();
            return 0;
        case WM_TIMER:
            if ((wp == IdleTimer && !self->m_wanted) || (wp == LoadTimer && !self->m_ready)) self->destroy();
            return 0;
        case ReleaseSurface:
            self->destroy();
            return 0;
        }
        return DefWindowProcW(hwnd, msg, wp, lp);
    });
}

} // namespace tools3000::ui
