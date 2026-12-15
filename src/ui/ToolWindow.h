#pragma once

#include "ui/WebViewEnvironmentManager.h"
#include "ui/WebViewSuspend.h"
#include <string>

namespace tools3000::ui {

// Independent top-level controllers sharing the same WebView environment.
class ToolWindow final {
public:
    static void registerModules();
    static ToolWindow& scratchpad();
    static ToolWindow& codec();
    void show(std::string input = {});
    void toggle();
    void hide();
    void destroy();
    bool isVisible() const { return m_wanted; }

private:
    enum class Kind { Scratchpad, Codec };
    explicit ToolWindow(Kind kind) : m_kind(kind) {}
    bool isCodec() const { return m_kind == Kind::Codec; }
    const char* surface() const { return isCodec() ? "codec" : "scratchpad"; }
    const Kind m_kind;
    const char* moduleId() const { return isCodec() ? "codec" : "calculator"; }
    const char* shortcutName() const { return isCodec() ? "Open Codec" : "Open Scratchpad"; }
    std::string enabledKey() const;
    bool enabled() const;
    std::string m_pendingInput;
    bool create();
    void initialize();
    bool connect();
    void present();
    void notifyState(bool focus);
    void handleMessage(ICoreWebView2WebMessageReceivedEventArgs* args);
    static LRESULT CALLBACK windowProc(HWND, UINT, WPARAM, LPARAM);

    HWND m_hwnd = nullptr;
    bool m_wanted = false;
    bool m_ready = false;
    bool m_pinned = false;
    uint64_t m_generation = 0;
    uint64_t m_listener = 0;
    WebViewEnvironmentManager::SurfaceLease m_lease;
    WebViewSuspendController m_suspend;
    Microsoft::WRL::ComPtr<ICoreWebView2Controller> m_controller;
    Microsoft::WRL::ComPtr<ICoreWebView2> m_view;
};

} // namespace tools3000::ui
