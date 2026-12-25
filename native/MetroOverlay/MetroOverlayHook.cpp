// Metro Overlay Hook: in-process DirectX 11 overlay for Metro.
//
// Injected into a game process launched from Metro. It hooks
// IDXGISwapChain::Present so the Metro overlay can be drawn directly into the
// game's own back buffer (works in exclusive fullscreen), hooks XInput so the
// game sees neutral controller input while the overlay is open, and captures
// keyboard/mouse input with low-level hooks for the menu. Rendering uses
// Dear ImGui's DX11 backend; UI layout is drawn directly with ImDrawList so it
// matches the Electron overlay's look.
//
// Build: build/build-metro-overlay.ps1 (x64, w64devkit g++)
//
// Protocol with Metro (named pipe \\.\pipe\metro-overlay-<pid>, one line per
// message):
//   server -> hook : SHOW <base64 title> | HIDE | PING
//   hook -> server : HELLO 1 | HOOKS d3d11=0|1 xinput=<count> input=0|1
//                    EVENT shown | EVENT drawn | EVENT hidden
//                    ACTION resume | ACTION stop

#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <d3d11.h>
#include <dxgi.h>
#include <xinput.h>
#include <shellapi.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <mutex>
#include <string>
#include <vector>

#include "MinHook.h"
#include "imgui.h"
#include "imgui_impl_dx11.h"

#ifndef XINPUT_GAMEPAD_GUIDE
#define XINPUT_GAMEPAD_GUIDE 0x0400
#endif

static HMODULE g_module = nullptr;

// ---------------------------------------------------------------- IPC state
// A synchronous Windows named-pipe handle serializes I/O: a blocking ReadFile
// on one thread makes WriteFile on another thread wait forever. All pipe I/O
// therefore happens on the single IPC thread; other threads enqueue lines here.
static HANDLE g_pipe = INVALID_HANDLE_VALUE;
static std::atomic<bool> g_pipeConnected{false};
static std::mutex g_outMutex;
static std::vector<std::string> g_outQueue;
static std::mutex g_titleMutex;
static std::string g_title;

static std::atomic<bool> g_visible{false};
static std::atomic<int> g_focus{0};
static std::atomic<bool> g_suppressInputUntilIdle{false};
static std::atomic<bool> g_drawnEventSent{false};
static std::atomic<bool> g_presentSeen{false};
static std::mutex g_stateMutex;

// -------------------------------------------------------------- Input state
static DWORD g_inputThreadId = 0;
static HHOOK g_kbHook = nullptr;
static HHOOK g_mouseHook = nullptr;
static std::atomic<bool> g_keyboardHooked{false};
static std::atomic<bool> g_mouseHooked{false};
static std::atomic<bool> g_keyDown[256];
static std::atomic<bool> g_mouseDown[3];
static std::atomic<LONG> g_mouseScreenX{0};
static std::atomic<LONG> g_mouseScreenY{0};
static std::atomic<bool> g_mouseMoved{false};
static bool g_keyboardPrev[256] = {};
static bool g_firstInputFrame = true;
static struct {
  bool valid = false;
  WORD buttons = 0;
  bool up = false;
  bool down = false;
  bool a = false;
  bool b = false;
  bool view = false;
  bool start = false;
} g_padPrev;
static std::atomic<bool> g_controllerConnected{false};

// ----------------------------------------------------------- D3D11 / ImGui
typedef HRESULT(WINAPI* PresentFn)(IDXGISwapChain*, UINT, UINT);
static PresentFn g_origPresent = nullptr;
static bool g_d3dHooked = false;

static bool g_imguiInitialized = false;
static ID3D11Device* g_device = nullptr;
static ID3D11DeviceContext* g_context = nullptr;
static HWND g_gameHwnd = nullptr;
static ImFont* g_fontRegular = nullptr;
static ImFont* g_fontSemiBold = nullptr;
static ImFont* g_fontBold = nullptr;
static ImVector<ImWchar> g_glyphRanges;
static LARGE_INTEGER g_qpcFreq = {};
static LARGE_INTEGER g_qpcLast = {};
static bool g_qpcReady = false;

// ---------------------------------------------------------------- XInput
typedef DWORD(WINAPI* XInputGetStateFn)(DWORD, XINPUT_STATE*);
static XInputGetStateFn g_origXi14 = nullptr;
static XInputGetStateFn g_origXi13 = nullptr;
static XInputGetStateFn g_origXi910 = nullptr;
static XInputGetStateFn g_origXi14Ex = nullptr;
static XInputGetStateFn g_origXi13Ex = nullptr;
static XInputGetStateFn g_pollXInput = nullptr;
static int g_xinputHookCount = 0;

// ---------------------------------------------------------------- helpers
static bool IsOverlayVisible() {
  return g_visible.load(std::memory_order_relaxed);
}

static void SendLine(const std::string& line) {
  if (!g_pipeConnected.load(std::memory_order_acquire)) return;
  std::lock_guard<std::mutex> lock(g_outMutex);
  if (g_outQueue.size() >= 256) return;
  std::string out = line;
  out.push_back('\n');
  g_outQueue.push_back(std::move(out));
}

static int B64Value(char c) {
  if (c >= 'A' && c <= 'Z') return c - 'A';
  if (c >= 'a' && c <= 'z') return c - 'a' + 26;
  if (c >= '0' && c <= '9') return c - '0' + 52;
  if (c == '+') return 62;
  if (c == '/') return 63;
  return -1;
}

static std::string Base64Decode(const std::string& input) {
  std::string out;
  int value = 0;
  int bits = -8;
  for (char c : input) {
    if (c == '=') break;
    int digit = B64Value(c);
    if (digit < 0) continue;
    value = (value << 6) | digit;
    bits += 6;
    if (bits >= 0) {
      out.push_back(static_cast<char>((value >> bits) & 0xFF));
      bits -= 8;
    }
  }
  return out;
}

static void PostInputVisibility(bool visible) {
  if (g_inputThreadId) PostThreadMessageW(g_inputThreadId, WM_APP + 1, visible ? 1 : 0, 0);
}

static void SetSuppressUntilIdle() {
  g_suppressInputUntilIdle.store(true, std::memory_order_relaxed);
}

static void TriggerAction(const char* action) {
  bool wasVisible = g_visible.exchange(false, std::memory_order_acq_rel);
  SetSuppressUntilIdle();
  PostInputVisibility(false);
  if (wasVisible) {
    SendLine(std::string("ACTION ") + action);
  }
}

// --------------------------------------------------------------- XInput hooks
static bool PadIsNeutral(const XINPUT_GAMEPAD& pad) {
  if ((pad.wButtons & ~XINPUT_GAMEPAD_GUIDE) != 0) return false;
  if (pad.bLeftTrigger > XINPUT_GAMEPAD_TRIGGER_THRESHOLD) return false;
  if (pad.bRightTrigger > XINPUT_GAMEPAD_TRIGGER_THRESHOLD) return false;
  if (std::abs(static_cast<int>(pad.sThumbLX)) > XINPUT_GAMEPAD_LEFT_THUMB_DEADZONE) return false;
  if (std::abs(static_cast<int>(pad.sThumbLY)) > XINPUT_GAMEPAD_LEFT_THUMB_DEADZONE) return false;
  if (std::abs(static_cast<int>(pad.sThumbRX)) > XINPUT_GAMEPAD_RIGHT_THUMB_DEADZONE) return false;
  if (std::abs(static_cast<int>(pad.sThumbRY)) > XINPUT_GAMEPAD_RIGHT_THUMB_DEADZONE) return false;
  return true;
}

static DWORD HandleXInputState(XInputGetStateFn original, DWORD index, XINPUT_STATE* state) {
  if (!state || !original) return ERROR_BAD_ARGUMENTS;
  bool visible = IsOverlayVisible();
  bool suppress = g_suppressInputUntilIdle.load(std::memory_order_relaxed);
  if (!visible && !suppress) return original(index, state);

  XINPUT_STATE temp = {};
  DWORD result = original(index, &temp);
  if (result != ERROR_SUCCESS) {
    if (suppress && !visible) g_suppressInputUntilIdle.store(false, std::memory_order_relaxed);
    ZeroMemory(state, sizeof(*state));
    return result;
  }
  if (!visible && suppress && PadIsNeutral(temp.Gamepad)) {
    g_suppressInputUntilIdle.store(false, std::memory_order_relaxed);
  }
  // Keep the packet number intact while clearing buttons/sticks/triggers.
  *state = temp;
  state->Gamepad.wButtons = 0;
  state->Gamepad.bLeftTrigger = 0;
  state->Gamepad.bRightTrigger = 0;
  state->Gamepad.sThumbLX = 0;
  state->Gamepad.sThumbLY = 0;
  state->Gamepad.sThumbRX = 0;
  state->Gamepad.sThumbRY = 0;
  return result;
}

#define DEFINE_XINPUT_DETOUR(name, originalVar)                                              \
  static DWORD WINAPI name(DWORD index, XINPUT_STATE* state) {                               \
    return HandleXInputState(originalVar, index, state);                                     \
  }

DEFINE_XINPUT_DETOUR(HookXi14GetState, g_origXi14)
DEFINE_XINPUT_DETOUR(HookXi13GetState, g_origXi13)
DEFINE_XINPUT_DETOUR(HookXi910GetState, g_origXi910)
DEFINE_XINPUT_DETOUR(HookXi14GetStateEx, g_origXi14Ex)
DEFINE_XINPUT_DETOUR(HookXi13GetStateEx, g_origXi13Ex)

static int AddXInputHook(LPCVOID proc, void* detour, XInputGetStateFn* originalOut,
                         XInputGetStateFn* pollCandidate) {
  if (!proc) return 0;
  XInputGetStateFn trampoline = nullptr;
  if (MH_CreateHook(const_cast<LPVOID>(proc), detour, reinterpret_cast<LPVOID*>(&trampoline)) != MH_OK ||
      !trampoline) {
    return 0;
  }
  if (originalOut) *originalOut = trampoline;
  if (pollCandidate && !*pollCandidate) *pollCandidate = trampoline;
  g_xinputHookCount++;
  return 1;
}

static int CreateXInputHooks() {
  LPCVOID ordinal100 = reinterpret_cast<LPCVOID>(static_cast<uintptr_t>(100));

  HMODULE m14 = LoadLibraryW(L"xinput1_4.dll");
  if (m14) {
    AddXInputHook(reinterpret_cast<LPCVOID>(GetProcAddress(m14, "XInputGetState")),
                  reinterpret_cast<void*>(&HookXi14GetState), &g_origXi14, &g_pollXInput);
    AddXInputHook(reinterpret_cast<LPCVOID>(GetProcAddress(m14, reinterpret_cast<LPCSTR>(ordinal100))),
                  reinterpret_cast<void*>(&HookXi14GetStateEx), &g_origXi14Ex, nullptr);
  }

  HMODULE m13 = LoadLibraryW(L"xinput1_3.dll");
  if (m13) {
    AddXInputHook(reinterpret_cast<LPCVOID>(GetProcAddress(m13, "XInputGetState")),
                  reinterpret_cast<void*>(&HookXi13GetState), &g_origXi13, &g_pollXInput);
    AddXInputHook(reinterpret_cast<LPCVOID>(GetProcAddress(m13, reinterpret_cast<LPCSTR>(ordinal100))),
                  reinterpret_cast<void*>(&HookXi13GetStateEx), &g_origXi13Ex, nullptr);
  }

  HMODULE m910 = LoadLibraryW(L"xinput9_1_0.dll");
  if (m910) {
    AddXInputHook(reinterpret_cast<LPCVOID>(GetProcAddress(m910, "XInputGetState")),
                  reinterpret_cast<void*>(&HookXi910GetState), &g_origXi910, &g_pollXInput);
  }
  return g_xinputHookCount;
}

// -------------------------------------------------------- Low-level input hooks
// The overlay must never be able to lock the user out of their desktop. Keys and
// mouse events are only swallowed while the overlay is open AND this game owns
// the foreground window; modifier keys and modified shortcuts (Alt+Tab,
// Alt+F4, Ctrl+Shift+Esc, Win, etc.) always pass through to Windows.
static bool GameOwnsForeground() {
  HWND foreground = GetForegroundWindow();
  if (!foreground) return false;
  DWORD pid = 0;
  GetWindowThreadProcessId(foreground, &pid);
  return pid == GetCurrentProcessId();
}

static bool IsModifierKey(DWORD vk) {
  switch (vk) {
    case VK_SHIFT:
    case VK_LSHIFT:
    case VK_RSHIFT:
    case VK_CONTROL:
    case VK_LCONTROL:
    case VK_RCONTROL:
    case VK_MENU:
    case VK_LMENU:
    case VK_RMENU:
    case VK_LWIN:
    case VK_RWIN:
      return true;
    default:
      return false;
  }
}

static bool ModifierHeld() {
  return (GetAsyncKeyState(VK_SHIFT) & 0x8000) || (GetAsyncKeyState(VK_CONTROL) & 0x8000) ||
         (GetAsyncKeyState(VK_MENU) & 0x8000) || (GetAsyncKeyState(VK_LWIN) & 0x8000) ||
         (GetAsyncKeyState(VK_RWIN) & 0x8000);
}

static LRESULT CALLBACK LowLevelKeyboardProc(int nCode, WPARAM wParam, LPARAM lParam) {
  if (nCode == HC_ACTION && IsOverlayVisible()) {
    const KBDLLHOOKSTRUCT* info = reinterpret_cast<const KBDLLHOOKSTRUCT*>(lParam);
    if (info && info->vkCode < 256) {
      bool up = (wParam == WM_KEYUP || wParam == WM_SYSKEYUP);
      if (!GameOwnsForeground() || IsModifierKey(info->vkCode) || ModifierHeld() ||
          (info->flags & LLKHF_ALTDOWN) != 0) {
        if (up) g_keyDown[info->vkCode].store(false, std::memory_order_relaxed);
        return CallNextHookEx(nullptr, nCode, wParam, lParam);
      }
      if (wParam == WM_KEYDOWN || wParam == WM_SYSKEYDOWN) {
        g_keyDown[info->vkCode].store(true, std::memory_order_relaxed);
      } else if (up) {
        g_keyDown[info->vkCode].store(false, std::memory_order_relaxed);
      }
    }
    return 1;
  }
  return CallNextHookEx(nullptr, nCode, wParam, lParam);
}

static LRESULT CALLBACK LowLevelMouseProc(int nCode, WPARAM wParam, LPARAM lParam) {
  if (nCode == HC_ACTION && IsOverlayVisible() && GameOwnsForeground()) {
    const MSLLHOOKSTRUCT* info = reinterpret_cast<const MSLLHOOKSTRUCT*>(lParam);
    if (info) {
      g_mouseScreenX.store(info->pt.x, std::memory_order_relaxed);
      g_mouseScreenY.store(info->pt.y, std::memory_order_relaxed);
      if (wParam == WM_MOUSEMOVE) {
        g_mouseMoved.store(true, std::memory_order_relaxed);
      } else if (wParam == WM_LBUTTONDOWN) {
        g_mouseDown[0].store(true, std::memory_order_relaxed);
        g_mouseMoved.store(true, std::memory_order_relaxed);
      } else if (wParam == WM_LBUTTONUP) {
        g_mouseDown[0].store(false, std::memory_order_relaxed);
      } else if (wParam == WM_RBUTTONDOWN) {
        g_mouseDown[1].store(true, std::memory_order_relaxed);
        g_mouseMoved.store(true, std::memory_order_relaxed);
      } else if (wParam == WM_RBUTTONUP) {
        g_mouseDown[1].store(false, std::memory_order_relaxed);
      } else if (wParam == WM_MBUTTONDOWN) {
        g_mouseDown[2].store(true, std::memory_order_relaxed);
        g_mouseMoved.store(true, std::memory_order_relaxed);
      } else if (wParam == WM_MBUTTONUP) {
        g_mouseDown[2].store(false, std::memory_order_relaxed);
      }
    }
    return 1;
  }
  return CallNextHookEx(nullptr, nCode, wParam, lParam);
}

static void SetInputHooks(bool enable) {
  if (enable) {
    if (!g_kbHook) {
      g_kbHook = SetWindowsHookExW(WH_KEYBOARD_LL, LowLevelKeyboardProc, g_module, 0);
    }
    if (!g_mouseHook) {
      g_mouseHook = SetWindowsHookExW(WH_MOUSE_LL, LowLevelMouseProc, g_module, 0);
    }
    for (int i = 0; i < 256; i++) g_keyDown[i].store(false, std::memory_order_relaxed);
    for (int i = 0; i < 3; i++) g_mouseDown[i].store(false, std::memory_order_relaxed);
    POINT point = {};
    if (GetCursorPos(&point)) {
      g_mouseScreenX.store(point.x, std::memory_order_relaxed);
      g_mouseScreenY.store(point.y, std::memory_order_relaxed);
    }
    g_keyboardHooked.store(g_kbHook != nullptr, std::memory_order_release);
    g_mouseHooked.store(g_mouseHook != nullptr, std::memory_order_release);
  } else {
    if (g_kbHook) {
      UnhookWindowsHookEx(g_kbHook);
      g_kbHook = nullptr;
    }
    if (g_mouseHook) {
      UnhookWindowsHookEx(g_mouseHook);
      g_mouseHook = nullptr;
    }
    for (int i = 0; i < 256; i++) g_keyDown[i].store(false, std::memory_order_relaxed);
    for (int i = 0; i < 3; i++) g_mouseDown[i].store(false, std::memory_order_relaxed);
    g_keyboardHooked.store(false, std::memory_order_release);
    g_mouseHooked.store(false, std::memory_order_release);
  }
}

static DWORD WINAPI InputThreadProc(LPVOID) {
  MSG msg = {};
  PeekMessageW(&msg, nullptr, 0, 0, PM_NOREMOVE);
  g_inputThreadId = GetCurrentThreadId();
  while (GetMessageW(&msg, nullptr, 0, 0) > 0) {
    if (msg.message == WM_APP + 1) {
      SetInputHooks(msg.wParam != 0);
    }
  }
  SetInputHooks(false);
  return 0;
}

// --------------------------------------------------------------- Font atlas
static void BuildGlyphRanges() {
  ImFontGlyphRangesBuilder builder;
  builder.AddRanges(ImGui::GetIO().Fonts->GetGlyphRangesDefault());
  static const ImWchar extra[] = {
      0x2000, 0x206F, // general punctuation (™ is 0x2122 handled below)
      0x2122, 0x2122, // trademark
      0x2190, 0x2193, // arrows
      0,
  };
  builder.AddRanges(extra);
  builder.BuildRanges(&g_glyphRanges);
}

static std::string WindowsFontPath(const wchar_t* fileName) {
  wchar_t dir[MAX_PATH] = {};
  UINT length = GetWindowsDirectoryW(dir, MAX_PATH);
  if (!length || length >= MAX_PATH) return std::string();
  int size = WideCharToMultiByte(CP_UTF8, 0, dir, -1, nullptr, 0, nullptr, nullptr);
  if (size <= 1) return std::string();
  std::string path(size - 1, '\0');
  WideCharToMultiByte(CP_UTF8, 0, dir, -1, &path[0], size, nullptr, nullptr);
  path += "\\Fonts\\";
  size = WideCharToMultiByte(CP_UTF8, 0, fileName, -1, nullptr, 0, nullptr, nullptr);
  if (size <= 1) return std::string();
  std::string file(size - 1, '\0');
  WideCharToMultiByte(CP_UTF8, 0, fileName, -1, &file[0], size, nullptr, nullptr);
  return path + file;
}

static void LoadOverlayFonts(ImGuiIO& io) {
  BuildGlyphRanges();
  ImFontConfig config;
  config.OversampleH = 2;
  config.OversampleV = 1;
  config.PixelSnapH = false;
  config.RasterizerMultiply = 1.05f;

  auto loadFont = [&](const wchar_t* fileName, float size) -> ImFont* {
    std::string path = WindowsFontPath(fileName);
    if (path.empty()) return nullptr;
    ImFont* font = io.Fonts->AddFontFromFileTTF(path.c_str(), size, &config, g_glyphRanges.Data);
    return font;
  };

  g_fontRegular = loadFont(L"segoeui.ttf", 24.0f);
  g_fontSemiBold = loadFont(L"seguisb.ttf", 24.0f);
  g_fontBold = loadFont(L"segoeuib.ttf", 60.0f);
  if (!g_fontRegular) g_fontRegular = io.Fonts->AddFontDefault();
  if (!g_fontSemiBold) g_fontSemiBold = g_fontRegular;
  if (!g_fontBold) g_fontBold = g_fontSemiBold;
  io.FontDefault = g_fontRegular;
}

// --------------------------------------------------------------- ImGui setup
static void ReleaseImGui() {
  if (g_imguiInitialized) {
    ImGui_ImplDX11_Shutdown();
    ImGui::DestroyContext();
    g_imguiInitialized = false;
  }
  g_fontRegular = nullptr;
  g_fontSemiBold = nullptr;
  g_fontBold = nullptr;
  g_glyphRanges.clear();
  if (g_context) {
    g_context->Release();
    g_context = nullptr;
  }
  if (g_device) {
    g_device->Release();
    g_device = nullptr;
  }
}

static bool InitImGui(IDXGISwapChain* swapChain, ID3D11Device* device) {
  if (!swapChain || !device) return false;
  DXGI_SWAP_CHAIN_DESC desc = {};
  if (FAILED(swapChain->GetDesc(&desc)) || !desc.OutputWindow) return false;

  ID3D11DeviceContext* context = nullptr;
  device->GetImmediateContext(&context);
  if (!context) return false;

  IMGUI_CHECKVERSION();
  ImGuiContext* ctx = ImGui::CreateContext();
  if (!ctx) {
    context->Release();
    return false;
  }
  ImGuiIO& io = ImGui::GetIO();
  io.IniFilename = nullptr;
  io.LogFilename = nullptr;
  io.MouseDrawCursor = false;
  io.ConfigFlags |= ImGuiConfigFlags_NoMouseCursorChange;
  io.ConfigFlags |= ImGuiConfigFlags_NoMouse;
  io.BackendPlatformName = "metro_hook";

  LoadOverlayFonts(io);

  if (!ImGui_ImplDX11_Init(device, context)) {
    ImGui::DestroyContext();
    context->Release();
    return false;
  }
  device->AddRef();
  g_device = device;
  g_context = context;
  g_gameHwnd = desc.OutputWindow;
  g_imguiInitialized = true;

  if (!g_qpcReady) {
    QueryPerformanceFrequency(&g_qpcFreq);
    QueryPerformanceCounter(&g_qpcLast);
    g_qpcReady = true;
  }
  return true;
}

// --------------------------------------------------------------- UI drawing
static inline ImU32 Rgba(int r, int g, int b, int a = 255) {
  return IM_COL32(r, g, b, a);
}

static ImVec2 TextSize(ImFont* font, float size, const char* text) {
  return font->CalcTextSizeA(size, FLT_MAX, 0.0f, text);
}

static float TrackedWidth(ImFont* font, float size, const char* text, float tracking) {
  float width = 0.0f;
  for (const char* p = text; *p; p++) {
    char ch[2] = {*p, 0};
    width += font->CalcTextSizeA(size, FLT_MAX, 0.0f, ch).x + tracking;
  }
  if (width > 0.0f) width -= tracking;
  return width;
}

static float DrawTracked(ImDrawList* dl, ImFont* font, float size, ImVec2 pos, ImU32 col,
                         const char* text, float tracking) {
  float x = pos.x;
  for (const char* p = text; *p; p++) {
    char ch[2] = {*p, 0};
    dl->AddText(font, size, ImVec2(x, pos.y), col, ch, ch + 1);
    x += font->CalcTextSizeA(size, FLT_MAX, 0.0f, ch, ch + 1).x + tracking;
  }
  return x;
}

static std::string FitTitle(ImFont* font, float size, float maxWidth, const std::string& title) {
  if (TextSize(font, size, title.c_str()).x <= maxWidth) return title;
  const std::string suffix = "...";
  size_t length = title.size();
  while (length > 0) {
    length--;
    while (length > 0 && (static_cast<unsigned char>(title[length]) & 0xC0) == 0x80) length--;
    std::string candidate = title.substr(0, length) + suffix;
    if (TextSize(font, size, candidate.c_str()).x <= maxWidth) return candidate;
  }
  return suffix;
}

static std::string CurrentTitle() {
  std::lock_guard<std::mutex> lock(g_titleMutex);
  return g_title.empty() ? std::string("In Game") : g_title;
}

static ImVec2 ScreenToOverlayMouse(const ImVec2& display) {
  POINT point = {};
  if (g_mouseHooked.load(std::memory_order_relaxed)) {
    point.x = g_mouseScreenX.load(std::memory_order_relaxed);
    point.y = g_mouseScreenY.load(std::memory_order_relaxed);
  } else if (!GetCursorPos(&point)) {
    return ImVec2(-FLT_MAX, -FLT_MAX);
  }
  if (g_gameHwnd) ScreenToClient(g_gameHwnd, &point);
  RECT client = {};
  float clientW = 1.0f;
  float clientH = 1.0f;
  if (g_gameHwnd && GetClientRect(g_gameHwnd, &client)) {
    clientW = static_cast<float>(std::max<LONG>(1, client.right - client.left));
    clientH = static_cast<float>(std::max<LONG>(1, client.bottom - client.top));
  }
  return ImVec2(static_cast<float>(point.x) * display.x / clientW,
                static_cast<float>(point.y) * display.y / clientH);
}

static void DrawKeycapBadge(ImDrawList* dl, ImFont* font, float S, ImVec2 pos, ImVec2 size,
                            const char* text, bool accent, bool circular) {
  ImU32 border = accent ? Rgba(102, 192, 244, 190) : Rgba(255, 255, 255, 70);
  ImU32 bg = accent ? Rgba(102, 192, 244, 35) : Rgba(8, 13, 19, 150);
  ImU32 fg = accent ? Rgba(198, 234, 255) : Rgba(255, 255, 255, 225);
  if (circular) {
    // Circular console-style button badge (A/B).
    float radius = std::min(size.x, size.y) * 0.5f;
    ImVec2 center(pos.x + radius, pos.y + radius);
    dl->AddCircleFilled(center, radius, Rgba(8, 13, 19, 190));
    dl->AddCircle(center, radius - 0.75f * S, border, 0, 1.3f * S);
    float fs = 11.0f * S;
    float tw = TrackedWidth(font, fs, text, 0.0f);
    ImVec2 ts = TextSize(font, fs, text);
    dl->AddText(font, fs, ImVec2(center.x - tw * 0.5f, center.y - ts.y * 0.5f - 1.0f * S), fg, text);
    return;
  }
  dl->AddRectFilled(pos, ImVec2(pos.x + size.x, pos.y + size.y), bg, 5.0f * S);
  dl->AddRect(pos, ImVec2(pos.x + size.x, pos.y + size.y), border, 5.0f * S, 0, 1.0f * S);
  float fs = 10.0f * S;
  float tw = TrackedWidth(font, fs, text, 0.9f * S);
  ImVec2 ts = TextSize(font, fs, text);
  DrawTracked(dl, font, fs,
              ImVec2(pos.x + (size.x - tw) * 0.5f, pos.y + (size.y - ts.y) * 0.5f - 1.0f * S),
              fg, text, 0.9f * S);
}

static float KeycapWidth(ImFont* font, float S, const char* text) {
  return std::max(22.0f * S, TrackedWidth(font, 10.0f * S, text, 0.9f * S) + 13.0f * S);
}

static void DrawOverlayUI(const ImVec2& display) {
  if (getenv("METRO_OVERLAY_TEST_EMPTY") != nullptr) return;
  ImDrawList* dl = ImGui::GetWindowDrawList();
  const float W = display.x;
  const float H = display.y;
  const float S = std::clamp(H / 1080.0f, 0.70f, 2.20f);
  ImGuiIO& io = ImGui::GetIO();

  // Full-screen cinematic scrim (lighter top, darker bottom).
  const float midY = H * 0.52f;
  dl->AddRectFilledMultiColor(ImVec2(0, 0), ImVec2(W, midY), Rgba(3, 7, 12, 48), Rgba(3, 7, 12, 48),
                               Rgba(3, 7, 12, 125), Rgba(3, 7, 12, 125));
  dl->AddRectFilledMultiColor(ImVec2(0, midY), ImVec2(W, H), Rgba(3, 7, 12, 125), Rgba(3, 7, 12, 125),
                               Rgba(3, 7, 12, 220), Rgba(3, 7, 12, 220));

  const float padX = 28.0f * S;
  const float padY = 22.0f * S;
  const float panelW = std::min(720.0f * S, W - 64.0f * S);
  const float innerW = panelW - padX * 2.0f;
  const float headerH = 24.0f * S;
  const float kickerSize = 11.0f * S;
  const float titleSize = 46.0f * S;
  const float itemH = 70.0f * S;
  const float itemGap = 10.0f * S;
  const float footH = 24.0f * S;

  std::string title = FitTitle(g_fontBold, titleSize, innerW, CurrentTitle());

  // Vertical layout, relative to the panel top.
  float y = padY;
  const float headerY = y;
  y += headerH;
  const float headerDividerY = y + 9.0f * S;
  y = headerDividerY + 12.0f * S;
  const float kickerY = y;
  y += kickerSize + 7.0f * S;
  const float titleY = y;
  y += titleSize * 1.03f;
  const float itemsTop = y + 15.0f * S;
  const float itemY0 = itemsTop;
  const float itemY1 = itemY0 + itemH + itemGap;
  const float itemsBottom = itemY1 + itemH;
  const float footerDividerY = itemsBottom + 14.0f * S;
  const float footerY = footerDividerY + 10.0f * S;
  const float panelH = footerY + footH + padY;

  const float panelX = (W - panelW) * 0.5f;
  const float panelY = std::max(12.0f * S, H - panelH - 32.0f * S);
  const float panelR = panelX + panelW;
  const float panelB = panelY + panelH;

  // Soft shadow and glass panel.
  dl->AddRectFilled(ImVec2(panelX - 10.0f * S, panelY + 10.0f * S), ImVec2(panelR + 10.0f * S, panelB + 16.0f * S),
                    Rgba(0, 0, 0, 90), 28.0f * S);
  dl->AddRectFilled(ImVec2(panelX, panelY), ImVec2(panelR, panelB), Rgba(9, 16, 25, 247), 22.0f * S);
  // Faint cool wash along the top edge of the glass.
  dl->AddRectFilledMultiColor(ImVec2(panelX + 1.0f * S, panelY + 1.0f * S), ImVec2(panelR - 1.0f * S, panelY + 64.0f * S),
                              Rgba(102, 192, 244, 20), Rgba(102, 192, 244, 8),
                              Rgba(102, 192, 244, 0), Rgba(102, 192, 244, 0));
  dl->AddRect(ImVec2(panelX, panelY), ImVec2(panelR, panelB), Rgba(255, 255, 255, 38), 22.0f * S, 0, 1.0f * S);

  // Header: brand + IN GAME pill.
  float headerTextY = panelY + headerY;
  float brandSize = 17.0f * S;
  float tracking = 2.0f * S;
  float x = panelX + padX;
  x = DrawTracked(dl, g_fontSemiBold, brandSize, ImVec2(x, headerTextY), Rgba(255, 255, 255, 242),
                  "METRO", tracking);
  x += 6.0f * S;
  DrawTracked(dl, g_fontSemiBold, brandSize, ImVec2(x, headerTextY), Rgba(102, 192, 244, 255),
              "OVERLAY", tracking);

  const char* pillText = "IN GAME";
  float pillTextSize = 9.5f * S;
  float pillTextW = TrackedWidth(g_fontSemiBold, pillTextSize, pillText, 1.3f * S);
  float pillW = pillTextW + 28.0f * S;
  float pillH = 22.0f * S;
  ImVec2 pillMin(panelR - padX - pillW, panelY + headerY + (headerH - pillH) * 0.5f);
  ImVec2 pillMax(pillMin.x + pillW, pillMin.y + pillH);
  dl->AddRectFilled(pillMin, pillMax, Rgba(156, 204, 101, 28), pillH * 0.5f);
  dl->AddRect(pillMin, pillMax, Rgba(156, 204, 101, 100), pillH * 0.5f, 0, 1.0f * S);
  ImVec2 dot(pillMin.x + 11.0f * S, pillMin.y + pillH * 0.5f);
  dl->AddCircleFilled(dot, 3.0f * S, Rgba(156, 204, 101, 255));
  dl->AddCircleFilled(dot, 5.0f * S, Rgba(156, 204, 101, 45));
  DrawTracked(dl, g_fontSemiBold, pillTextSize,
              ImVec2(dot.x + 9.0f * S, pillMin.y + (pillH - TextSize(g_fontSemiBold, pillTextSize, pillText).y) * 0.5f - 1.0f * S),
              Rgba(199, 231, 163, 255), pillText, 1.3f * S);

  dl->AddLine(ImVec2(panelX + padX, panelY + headerDividerY), ImVec2(panelR - padX, panelY + headerDividerY),
              Rgba(255, 255, 255, 24), 1.0f * S);

  // Title block.
  DrawTracked(dl, g_fontSemiBold, kickerSize, ImVec2(panelX + padX, panelY + kickerY),
              Rgba(102, 192, 244, 255), "NOW PLAYING", 2.0f * S);
  dl->AddText(g_fontBold, titleSize, ImVec2(panelX + padX, panelY + titleY), Rgba(255, 255, 255, 255),
              title.c_str());

  // Menu items.
  struct ItemDef {
    const char* id;
    const char* label;
    const char* desc;
  };
  const ItemDef items[2] = {
      {"resume", "RESUME GAME", "Close the overlay and return to the game."},
      {"stop", "STOP GAME", "Close the game and return to Metro."},
  };
  int focus = g_focus.load(std::memory_order_relaxed);
  const bool mouseActive = g_mouseMoved.load(std::memory_order_relaxed) || g_mouseDown[0].load(std::memory_order_relaxed);
  int clickedIndex = -1;

  for (int i = 0; i < 2; i++) {
    const float top = panelY + (i == 0 ? itemY0 : itemY1);
    const ImVec2 rmin(panelX + padX, top);
    const ImVec2 rmax(panelR - padX, top + itemH);
    bool hovered = mouseActive && io.MousePos.x >= rmin.x && io.MousePos.x <= rmax.x &&
                   io.MousePos.y >= rmin.y && io.MousePos.y <= rmax.y;
    if (hovered) {
      focus = i;
      g_focus.store(i, std::memory_order_relaxed);
    }
    const bool focused = (focus == i);
    const bool isStop = (i == 1);
    const ImU32 accentBright = isStop ? Rgba(255, 180, 168, 255) : Rgba(166, 226, 255, 255);
    const float rounding = 14.0f * S;

    ImU32 bg = focused ? (isStop ? Rgba(64, 35, 39, 250) : Rgba(28, 57, 79, 250))
                       : Rgba(255, 255, 255, 12);
    ImU32 border = focused ? (isStop ? Rgba(255, 140, 130, 185) : Rgba(102, 192, 244, 190))
                           : Rgba(255, 255, 255, 24);
    dl->AddRectFilled(rmin, rmax, bg, rounding);
    if (focused) {
      // Subtle inner highlight like the CSS gradient focus state.
      ImU32 topTint = isStop ? Rgba(255, 128, 118, 24) : Rgba(102, 192, 244, 26);
      dl->AddRectFilledMultiColor(ImVec2(rmin.x + 1.0f * S, rmin.y + 1.0f * S),
                                  ImVec2(std::min(rmin.x + 300.0f * S, rmax.x - 1.0f * S), rmax.y - 1.0f * S),
                                  topTint, Rgba(255, 255, 255, 0), Rgba(255, 255, 255, 0), topTint);
    }
    dl->AddRect(rmin, rmax, border, rounding, 0, (focused ? 1.35f : 1.0f) * S);

    // Icon tile.
    const float iconSize = 40.0f * S;
    ImVec2 iconMin(rmin.x + 16.0f * S, top + (itemH - iconSize) * 0.5f);
    ImVec2 iconMax(iconMin.x + iconSize, iconMin.y + iconSize);
    ImU32 iconBg = isStop ? Rgba(255, 120, 110, focused ? 42 : 28) : Rgba(102, 192, 244, focused ? 46 : 28);
    dl->AddRectFilled(iconMin, iconMax, iconBg, 12.0f * S);
    ImVec2 ic((iconMin.x + iconMax.x) * 0.5f, (iconMin.y + iconMax.y) * 0.5f);
    if (!isStop) {
      const ImVec2 p1(ic.x - 4.5f * S, ic.y - 8.5f * S);
      const ImVec2 p2(ic.x + 9.0f * S, ic.y);
      const ImVec2 p3(ic.x - 4.5f * S, ic.y + 8.5f * S);
      dl->AddTriangleFilled(p1, p2, p3, accentBright);
    } else {
      const float half = 6.5f * S;
      dl->AddRectFilled(ImVec2(ic.x - half, ic.y - half), ImVec2(ic.x + half, ic.y + half),
                        accentBright, 2.2f * S);
    }

    // Copy.
    const float labelSize = 13.5f * S;
    const float labelTrack = 1.6f * S;
    const float descSize = 11.5f * S;
    ImVec2 labelPx = TextSize(g_fontSemiBold, labelSize, items[i].label);
    ImVec2 descPx = TextSize(g_fontRegular, descSize, items[i].desc);
    const float copyX = iconMax.x + 14.0f * S;
    const float copyW = std::max(1.0f, (rmax.x - 44.0f * S) - copyX);
    const float textBlockH = labelPx.y + 2.0f * S + descPx.y;
    float copyY = top + (itemH - textBlockH) * 0.5f - 1.0f * S;
    DrawTracked(dl, g_fontSemiBold, labelSize, ImVec2(copyX, copyY), Rgba(255, 255, 255, 248),
                items[i].label, labelTrack);
    // Truncate the description with a clip rect if the panel is narrow.
    dl->PushClipRect(ImVec2(copyX, copyY), ImVec2(copyX + copyW, rmax.y), true);
    dl->AddText(g_fontRegular, descSize, ImVec2(copyX, copyY + labelPx.y + 2.0f * S),
                Rgba(230, 238, 245, 165), items[i].desc);
    dl->PopClipRect();

    // Arrow.
    const ImU32 arrowCol = focused ? accentBright : Rgba(255, 255, 255, 95);
    const float ax = rmax.x - 24.0f * S;
    const float ay = top + itemH * 0.5f;
    const float arrowLen = 11.0f * S;
    const float head = 4.5f * S;
    ImDrawFlags arrowFlags = focused ? 0 : ImDrawFlags_None;
    (void)arrowFlags;
    dl->AddLine(ImVec2(ax - arrowLen, ay), ImVec2(ax, ay), arrowCol, 1.8f * S);
    dl->AddLine(ImVec2(ax - head, ay - head), ImVec2(ax, ay), arrowCol, 1.8f * S);
    dl->AddLine(ImVec2(ax - head, ay + head), ImVec2(ax, ay), arrowCol, 1.8f * S);

    if (hovered && ImGui::IsMouseClicked(ImGuiMouseButton_Left)) clickedIndex = i;
  }

  // Footer divider.
  dl->AddLine(ImVec2(panelX + padX, panelY + footerDividerY), ImVec2(panelR - padX, panelY + footerDividerY),
              Rgba(255, 255, 255, 22), 1.0f * S);

  // Footer hints, right aligned.
  const bool connected = g_controllerConnected.load(std::memory_order_relaxed);
  const float badgeH = 22.0f * S;
  const float hintGap = 18.0f * S;
  const float badgeGap = 6.0f * S;
  const float hintLabelSize = 9.5f * S;
  const float hintTrack = 1.2f * S;
  const float footerTextY = panelY + footerY + (footH - badgeH) * 0.5f;
  auto labelWidth = [&](const char* label) { return TrackedWidth(g_fontSemiBold, hintLabelSize, label, hintTrack); };

  if (connected) {
    const float dpadW = 2.0f * badgeH + 3.0f * S;
    const float navW = dpadW + badgeGap + labelWidth("NAVIGATE");
    const float aW = badgeH + badgeGap + labelWidth("SELECT");
    const float bW = badgeH + badgeGap + labelWidth("RESUME");
    const float viewWBadge = KeycapWidth(g_fontSemiBold, S, "VIEW");
    const float viewW = viewWBadge + badgeGap + labelWidth("CLOSE");
    float sx = panelR - padX - (navW + hintGap + aW + hintGap + bW + hintGap + viewW);
    const float badgeY = footerTextY;
    const float labelY = footerTextY + (badgeH - TextSize(g_fontSemiBold, hintLabelSize, "A").y) * 0.5f - 1.0f * S;

    // D-pad up/down badges.
    auto drawDpadBadge = [&](float bx, bool up) {
      ImVec2 bmin(bx, badgeY), bmax(bx + badgeH, badgeY + badgeH);
      dl->AddRectFilled(bmin, bmax, Rgba(8, 13, 19, 170), 5.0f * S);
      dl->AddRect(bmin, bmax, Rgba(255, 255, 255, 75), 5.0f * S, 0, 1.0f * S);
      ImVec2 c(bx + badgeH * 0.5f, badgeY + badgeH * 0.5f);
      float t = 3.6f * S;
      if (up) {
        dl->AddTriangleFilled(ImVec2(c.x, c.y - t), ImVec2(c.x + t, c.y + t), ImVec2(c.x - t, c.y + t), Rgba(255, 255, 255, 220));
      } else {
        dl->AddTriangleFilled(ImVec2(c.x, c.y + t), ImVec2(c.x - t, c.y - t), ImVec2(c.x + t, c.y - t), Rgba(255, 255, 255, 220));
      }
    };
    drawDpadBadge(sx, true);
    drawDpadBadge(sx + badgeH + 3.0f * S, false);
    DrawTracked(dl, g_fontSemiBold, hintLabelSize, ImVec2(sx + dpadW + badgeGap, labelY), Rgba(230, 238, 245, 160), "NAVIGATE", hintTrack);
    sx += navW + hintGap;
    DrawKeycapBadge(dl, g_fontSemiBold, S, ImVec2(sx, badgeY), ImVec2(badgeH, badgeH), "A", false, true);
    DrawTracked(dl, g_fontSemiBold, hintLabelSize, ImVec2(sx + badgeH + badgeGap, labelY), Rgba(230, 238, 245, 160), "SELECT", hintTrack);
    sx += aW + hintGap;
    DrawKeycapBadge(dl, g_fontSemiBold, S, ImVec2(sx, badgeY), ImVec2(badgeH, badgeH), "B", false, true);
    DrawTracked(dl, g_fontSemiBold, hintLabelSize, ImVec2(sx + badgeH + badgeGap, labelY), Rgba(230, 238, 245, 160), "RESUME", hintTrack);
    sx += bW + hintGap;
    DrawKeycapBadge(dl, g_fontSemiBold, S, ImVec2(sx, badgeY), ImVec2(viewWBadge, badgeH), "VIEW", false, false);
    DrawTracked(dl, g_fontSemiBold, hintLabelSize, ImVec2(sx + viewWBadge + badgeGap, labelY), Rgba(230, 238, 245, 160), "CLOSE", hintTrack);
  } else {
    const float upW = 22.0f * S;
    const float enterW = KeycapWidth(g_fontSemiBold, S, "ENTER");
    const float escW = KeycapWidth(g_fontSemiBold, S, "ESC");
    const float navW = 2.0f * upW + 3.0f * S + badgeGap + labelWidth("NAVIGATE");
    const float selW = enterW + badgeGap + labelWidth("SELECT");
    const float resW = escW + badgeGap + labelWidth("RESUME");
    float sx = panelR - padX - (navW + hintGap + selW + hintGap + resW);
    const float badgeY = footerTextY;
    const float labelY = footerTextY + (badgeH - TextSize(g_fontSemiBold, hintLabelSize, "A").y) * 0.5f - 1.0f * S;
    DrawKeycapBadge(dl, g_fontSemiBold, S, ImVec2(sx, badgeY), ImVec2(upW, badgeH), "\xE2\x86\x91", false, false);
    DrawKeycapBadge(dl, g_fontSemiBold, S, ImVec2(sx + upW + 3.0f * S, badgeY), ImVec2(upW, badgeH), "\xE2\x86\x93", false, false);
    DrawTracked(dl, g_fontSemiBold, hintLabelSize, ImVec2(sx + 2.0f * upW + 3.0f * S + badgeGap, labelY), Rgba(230, 238, 245, 160), "NAVIGATE", hintTrack);
    sx += navW + hintGap;
    DrawKeycapBadge(dl, g_fontSemiBold, S, ImVec2(sx, badgeY), ImVec2(enterW, badgeH), "ENTER", false, false);
    DrawTracked(dl, g_fontSemiBold, hintLabelSize, ImVec2(sx + enterW + badgeGap, labelY), Rgba(230, 238, 245, 160), "SELECT", hintTrack);
    sx += selW + hintGap;
    DrawKeycapBadge(dl, g_fontSemiBold, S, ImVec2(sx, badgeY), ImVec2(escW, badgeH), "ESC", false, false);
    DrawTracked(dl, g_fontSemiBold, hintLabelSize, ImVec2(sx + escW + badgeGap, labelY), Rgba(230, 238, 245, 160), "RESUME", hintTrack);
  }

  // Software cursor (the game's cursor is hidden/captured in exclusive fullscreen).
  if (mouseActive && io.MousePos.x > -FLT_MAX * 0.5f) {
    const ImVec2 p = io.MousePos;
    const float cs = 17.0f * S;
    ImVec2 pts[7] = {
        ImVec2(p.x, p.y),
        ImVec2(p.x, p.y + cs),
        ImVec2(p.x + cs * 0.27f, p.y + cs * 0.74f),
        ImVec2(p.x + cs * 0.46f, p.y + cs * 1.08f),
        ImVec2(p.x + cs * 0.61f, p.y + cs * 1.01f),
        ImVec2(p.x + cs * 0.43f, p.y + cs * 0.68f),
        ImVec2(p.x + cs * 0.76f, p.y + cs * 0.65f),
    };
    dl->AddConvexPolyFilled(pts, 7, Rgba(255, 255, 255, 250));
    dl->AddPolyline(pts, 7, Rgba(0, 0, 0, 230), ImDrawFlags_Closed, 1.5f * S);
  }

  if (clickedIndex == 0) {
    TriggerAction("resume");
  } else if (clickedIndex == 1) {
    TriggerAction("stop");
  }
}

// ------------------------------------------------------------ Input handling
static bool KeyDown(int vk) {
  if (g_keyboardHooked.load(std::memory_order_relaxed)) {
    return g_keyDown[vk & 0xFF].load(std::memory_order_relaxed);
  }
  return (GetAsyncKeyState(vk) & 0x8000) != 0;
}

static bool ReadXInput(XINPUT_STATE& state) {
  ZeroMemory(&state, sizeof(state));
  if (!g_pollXInput) return false;
  return g_pollXInput(0, &state) == ERROR_SUCCESS;
}

static void HandleInput(int& focusRef) {
  // Keyboard edges.
  auto keyPressed = [&](int vk) -> bool {
    bool down = KeyDown(vk);
    bool edge = down && !g_keyboardPrev[vk];
    g_keyboardPrev[vk] = down;
    return edge;
  };
  bool kbUp = keyPressed(VK_UP);
  bool kbDown = keyPressed(VK_DOWN);
  bool kbEnter = keyPressed(VK_RETURN);
  bool kbSpace = keyPressed(VK_SPACE);
  bool kbEscape = keyPressed(VK_ESCAPE);

  // Controller edges (virtual Xbox pad).
  XINPUT_STATE padState = {};
  bool connected = ReadXInput(padState);
  g_controllerConnected.store(connected, std::memory_order_relaxed);
  WORD buttons = connected ? padState.Gamepad.wButtons : 0;
  bool padUp = connected && ((buttons & XINPUT_GAMEPAD_DPAD_UP) || padState.Gamepad.sThumbLY > 17000);
  bool padDown = connected && ((buttons & XINPUT_GAMEPAD_DPAD_DOWN) || padState.Gamepad.sThumbLY < -17000);
  bool padA = connected && (buttons & XINPUT_GAMEPAD_A);
  bool padB = connected && (buttons & XINPUT_GAMEPAD_B);
  bool padView = connected && (buttons & XINPUT_GAMEPAD_BACK);
  bool padStart = connected && (buttons & XINPUT_GAMEPAD_START);

  if (g_firstInputFrame) {
    g_firstInputFrame = false;
    g_padPrev.valid = true;
    g_padPrev.buttons = buttons;
    g_padPrev.up = padUp;
    g_padPrev.down = padDown;
    g_padPrev.a = padA;
    g_padPrev.b = padB;
    g_padPrev.view = padView;
    g_padPrev.start = padStart;
    // Snapshot keyboard states so a held key does not activate immediately.
    for (int i = 0; i < 256; i++) g_keyboardPrev[i] = KeyDown(i);
    return;
  }

  auto edge = [](bool current, bool& previous) -> bool {
    bool pressed = current && !previous;
    previous = current;
    return pressed;
  };

  bool padUpEdge = edge(padUp, g_padPrev.up);
  bool padDownEdge = edge(padDown, g_padPrev.down);
  bool padAEdge = edge(padA, g_padPrev.a);
  bool padBEdge = edge(padB, g_padPrev.b);
  bool padViewEdge = edge(padView, g_padPrev.view);
  bool padStartEdge = edge(padStart, g_padPrev.start);

  if (kbUp || padUpEdge) focusRef = (focusRef + 1) % 2;
  if (kbDown || padDownEdge) focusRef = (focusRef + 1) % 2;
  g_focus.store(focusRef, std::memory_order_relaxed);

  bool confirm = kbEnter || kbSpace || padAEdge || padStartEdge;
  bool cancel = kbEscape || padBEdge || padViewEdge;

  if (cancel) {
    TriggerAction("resume");
    return;
  }
  if (confirm) {
    TriggerAction(focusRef == 0 ? "resume" : "stop");
  }
}

// --------------------------------------------------------------- Present hook
static HRESULT WINAPI HookedPresent(IDXGISwapChain* swapChain, UINT syncInterval, UINT flags) {
  if (!g_origPresent || !swapChain) return g_origPresent ? g_origPresent(swapChain, syncInterval, flags) : E_FAIL;

  // Tell Metro the game is actually presenting a D3D11 swapchain. Without
  // this signal (D3D9/D3D12/OpenGL/GDI games) Metro keeps using the Electron
  // overlay fallback instead of a native overlay that would never draw.
  if (!g_presentSeen.exchange(true, std::memory_order_acq_rel) && g_pipeConnected.load(std::memory_order_acquire)) {
    SendLine("EVENT present");
  }

  bool visible = IsOverlayVisible();

  if (visible || !g_imguiInitialized) {
    ID3D11Device* currentDevice = nullptr;
    if (SUCCEEDED(swapChain->GetDevice(IID_ID3D11Device, reinterpret_cast<void**>(&currentDevice))) && currentDevice) {
      if (g_imguiInitialized && g_device != currentDevice) {
        // The game recreated its D3D11 device (often during a fullscreen or
        // resolution switch). Rebuild ImGui against the new device.
        ReleaseImGui();
      }
      if (!g_imguiInitialized) {
        InitImGui(swapChain, currentDevice);
      }
      currentDevice->Release();
    }
  }

  if (!visible || !g_imguiInitialized || !g_device || !g_context) {
    return g_origPresent(swapChain, syncInterval, flags);
  }

  DXGI_SWAP_CHAIN_DESC desc = {};
  if (FAILED(swapChain->GetDesc(&desc)) || !desc.OutputWindow) {
    return g_origPresent(swapChain, syncInterval, flags);
  }
  g_gameHwnd = desc.OutputWindow;
  ID3D11Texture2D* backBuffer = nullptr;
  if (FAILED(swapChain->GetBuffer(0, IID_ID3D11Texture2D, reinterpret_cast<void**>(&backBuffer))) ||
      !backBuffer) {
    return g_origPresent(swapChain, syncInterval, flags);
  }
  D3D11_TEXTURE2D_DESC backDesc = {};
  backBuffer->GetDesc(&backDesc);
  ID3D11RenderTargetView* rtv = nullptr;
  HRESULT rtvResult = g_device->CreateRenderTargetView(backBuffer, nullptr, &rtv);
  backBuffer->Release();
  if (FAILED(rtvResult) || !rtv) {
    return g_origPresent(swapChain, syncInterval, flags);
  }

  // Advance state for a fresh overlay open.
  static bool wasVisible = false;
  bool becameVisible = visible && !wasVisible;
  wasVisible = visible;
  if (becameVisible) {
    g_firstInputFrame = true;
    g_focus.store(0, std::memory_order_relaxed);
  }

  float width = static_cast<float>(std::max<UINT>(1, backDesc.Width));
  float height = static_cast<float>(std::max<UINT>(1, backDesc.Height));
  ImGuiIO& io = ImGui::GetIO();
  io.DisplaySize = ImVec2(width, height);
  io.DisplayFramebufferScale = ImVec2(1.0f, 1.0f);
  io.DeltaTime = 1.0f / 60.0f;
  if (g_qpcReady) {
    LARGE_INTEGER now;
    QueryPerformanceCounter(&now);
    double elapsed = static_cast<double>(now.QuadPart - g_qpcLast.QuadPart) / static_cast<double>(g_qpcFreq.QuadPart);
    g_qpcLast = now;
    if (elapsed > 0.0001 && elapsed < 1.0) io.DeltaTime = static_cast<float>(elapsed);
  }

  ImVec2 mouse = ScreenToOverlayMouse(io.DisplaySize);
  io.AddMousePosEvent(mouse.x, mouse.y);
  io.AddMouseButtonEvent(0, g_mouseDown[0].load(std::memory_order_relaxed));

  ImGui_ImplDX11_NewFrame();
  ImGui::NewFrame();

  int focusRef = g_focus.load(std::memory_order_relaxed);
  HandleInput(focusRef);

  ImGui::SetNextWindowPos(ImVec2(0, 0));
  ImGui::SetNextWindowSize(io.DisplaySize);
  ImGui::PushStyleVar(ImGuiStyleVar_WindowPadding, ImVec2(0, 0));
  ImGui::Begin("##metro_overlay_root", nullptr,
               ImGuiWindowFlags_NoDecoration | ImGuiWindowFlags_NoMove | ImGuiWindowFlags_NoSavedSettings |
                   ImGuiWindowFlags_NoBackground | ImGuiWindowFlags_NoBringToFrontOnFocus |
                   ImGuiWindowFlags_NoNav | ImGuiWindowFlags_NoScrollbar | ImGuiWindowFlags_NoScrollWithMouse);
  DrawOverlayUI(io.DisplaySize);
  ImGui::End();
  ImGui::PopStyleVar();

  ImGui::Render();
  ID3D11RenderTargetView* targets[1] = {rtv};
  g_context->OMSetRenderTargets(1, targets, nullptr);
  ImGui_ImplDX11_RenderDrawData(ImGui::GetDrawData());
  rtv->Release();

  if (visible && !g_drawnEventSent.exchange(true, std::memory_order_acq_rel)) {
    SendLine("EVENT drawn");
  }

  return g_origPresent(swapChain, syncInterval, flags);
}

// --------------------------------------------------------------- D3D setup
static LRESULT CALLBACK DummyWndProc(HWND hwnd, UINT message, WPARAM wParam, LPARAM lParam) {
  return DefWindowProcW(hwnd, message, wParam, lParam);
}

static bool CreateD3DHooks() {
  WNDCLASSEXW wc = {};
  wc.cbSize = sizeof(wc);
  wc.lpfnWndProc = DummyWndProc;
  wc.hInstance = g_module;
  wc.lpszClassName = L"MetroOverlayDummyWindow";
  ATOM atom = RegisterClassExW(&wc);
  HWND hwnd = CreateWindowExW(0, wc.lpszClassName, L"", WS_OVERLAPPEDWINDOW, 0, 0, 8, 8, nullptr,
                              nullptr, g_module, nullptr);
  if (!hwnd) {
    if (atom) UnregisterClassW(wc.lpszClassName, g_module);
    return false;
  }

  DXGI_SWAP_CHAIN_DESC sd = {};
  sd.BufferCount = 1;
  sd.BufferDesc.Width = 8;
  sd.BufferDesc.Height = 8;
  sd.BufferDesc.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
  sd.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
  sd.OutputWindow = hwnd;
  sd.SampleDesc.Count = 1;
  sd.Windowed = TRUE;
  sd.SwapEffect = DXGI_SWAP_EFFECT_DISCARD;

  IDXGISwapChain* swapChain = nullptr;
  ID3D11Device* device = nullptr;
  ID3D11DeviceContext* context = nullptr;
  D3D_FEATURE_LEVEL featureLevel = D3D_FEATURE_LEVEL_11_0;
  HRESULT hr = D3D11CreateDeviceAndSwapChain(nullptr, D3D_DRIVER_TYPE_HARDWARE, nullptr, 0, nullptr, 0,
                                             D3D11_SDK_VERSION, &sd, &swapChain, &device, &featureLevel, &context);
  if (FAILED(hr) || !swapChain) {
    hr = D3D11CreateDeviceAndSwapChain(nullptr, D3D_DRIVER_TYPE_WARP, nullptr, 0, nullptr, 0,
                                       D3D11_SDK_VERSION, &sd, &swapChain, &device, &featureLevel, &context);
  }
  bool hooked = false;
  if (SUCCEEDED(hr) && swapChain) {
    void** vtable = *reinterpret_cast<void***>(swapChain);
    if (vtable && vtable[8]) {
      MH_STATUS status = MH_CreateHook(vtable[8], reinterpret_cast<LPVOID>(&HookedPresent),
                                       reinterpret_cast<LPVOID*>(&g_origPresent));
      hooked = (status == MH_OK && g_origPresent != nullptr);
    }
  }
  if (context) context->Release();
  if (device) device->Release();
  if (swapChain) swapChain->Release();
  DestroyWindow(hwnd);
  if (atom) UnregisterClassW(wc.lpszClassName, g_module);
  g_d3dHooked = hooked;
  return hooked;
}

// --------------------------------------------------------------- IPC thread
static void HandleServerLine(const std::string& rawLine) {
  std::string line = rawLine;
  while (!line.empty() && (line.back() == '\r' || line.back() == '\n')) line.pop_back();
  if (line.rfind("SHOW ", 0) == 0) {
    std::string title = Base64Decode(line.substr(5));
    {
      std::lock_guard<std::mutex> lock(g_titleMutex);
      g_title = title.empty() ? std::string("In Game") : title;
    }
    bool wasVisible = g_visible.exchange(true, std::memory_order_acq_rel);
    SetSuppressUntilIdle();
    if (!wasVisible) {
      g_focus.store(0, std::memory_order_relaxed);
      g_drawnEventSent.store(false, std::memory_order_relaxed);
      g_mouseMoved.store(false, std::memory_order_relaxed);
    }
    PostInputVisibility(true);
    SendLine("EVENT shown");
  } else if (line == "HIDE") {
    bool wasVisible = g_visible.exchange(false, std::memory_order_acq_rel);
    SetSuppressUntilIdle();
    PostInputVisibility(false);
    if (wasVisible) SendLine("EVENT hidden");
  } else if (line == "PING") {
    SendLine("PONG");
  }
}

static HANDLE ConnectPipeLoop() {
  wchar_t name[128] = {};
  swprintf(name, 128, L"\\\\.\\pipe\\metro-overlay-%lu", static_cast<unsigned long>(GetCurrentProcessId()));
  for (int attempt = 0; attempt < 600; attempt++) { // up to ~30 seconds
    HANDLE pipe = CreateFileW(name, GENERIC_READ | GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, 0, nullptr);
    if (pipe != INVALID_HANDLE_VALUE) return pipe;
    Sleep(50);
  }
  return INVALID_HANDLE_VALUE;
}

static DWORD WINAPI InitThreadProc(LPVOID) {
  MH_STATUS mh = MH_Initialize();
  int xinputCount = 0;
  bool d3d = false;
  if (mh == MH_OK || mh == MH_ERROR_ALREADY_INITIALIZED) {
    d3d = CreateD3DHooks();
    xinputCount = CreateXInputHooks();
    MH_EnableHook(MH_ALL_HOOKS);
  }

  // Start input hook thread.
  HANDLE inputThread = CreateThread(nullptr, 0, InputThreadProc, nullptr, 0, nullptr);
  if (inputThread) CloseHandle(inputThread);
  for (int i = 0; i < 200 && g_inputThreadId == 0; i++) Sleep(1);

  HANDLE pipe = ConnectPipeLoop();
  if (pipe == INVALID_HANDLE_VALUE) return 0;
  g_pipe = pipe;
  g_pipeConnected.store(true, std::memory_order_release);

  SendLine("HELLO 1");
  char hooksLine[160] = {};
  snprintf(hooksLine, sizeof(hooksLine), "HOOKS d3d11=%d xinput=%d input=%d present=%d", d3d ? 1 : 0,
           xinputCount, inputThread ? 1 : 0, g_presentSeen.load(std::memory_order_acquire) ? 1 : 0);
  SendLine(hooksLine);

  std::string pending;
  char buffer[2048];
  bool running = true;
  while (running) {
    // 1. Flush queued outgoing messages (pipe thread is the only writer).
    for (;;) {
      std::string out;
      {
        std::lock_guard<std::mutex> lock(g_outMutex);
        if (g_outQueue.empty()) break;
        out = std::move(g_outQueue.front());
        g_outQueue.erase(g_outQueue.begin());
      }
      DWORD written = 0;
      if (!WriteFile(pipe, out.data(), static_cast<DWORD>(out.size()), &written, nullptr) ||
          written != out.size()) {
        running = false;
        break;
      }
    }
    if (!running) break;

    // 2. Read anything the server has sent without blocking pending writes.
    DWORD available = 0;
    if (!PeekNamedPipe(pipe, nullptr, 0, nullptr, &available, nullptr)) {
      if (GetLastError() == ERROR_BROKEN_PIPE || GetLastError() == ERROR_PIPE_NOT_CONNECTED) break;
      Sleep(5);
      continue;
    }
    if (available == 0) {
      Sleep(5);
      continue;
    }
    DWORD read = 0;
    DWORD want = std::min<DWORD>(available, static_cast<DWORD>(sizeof(buffer)));
    if (!ReadFile(pipe, buffer, want, &read, nullptr) || read == 0) break;
    pending.append(buffer, read);
    size_t newline;
    while ((newline = pending.find('\n')) != std::string::npos) {
      std::string line = pending.substr(0, newline);
      pending.erase(0, newline + 1);
      HandleServerLine(line);
    }
    if (pending.size() > 65536) pending.clear();
  }

  // Metro closed the pipe or exited: hide and detach.
  g_pipeConnected.store(false, std::memory_order_release);
  g_visible.store(false, std::memory_order_relaxed);
  PostInputVisibility(false);
  {
    std::lock_guard<std::mutex> lock(g_outMutex);
    g_outQueue.clear();
  }
  if (g_pipe != INVALID_HANDLE_VALUE) {
    CloseHandle(g_pipe);
    g_pipe = INVALID_HANDLE_VALUE;
  }
  return 0;
}

BOOL APIENTRY DllMain(HMODULE module, DWORD reason, LPVOID) {
  if (reason == DLL_PROCESS_ATTACH) {
    g_module = module;
    DisableThreadLibraryCalls(module);
    HANDLE thread = CreateThread(nullptr, 0, InitThreadProc, nullptr, 0, nullptr);
    if (thread) CloseHandle(thread);
  } else if (reason == DLL_PROCESS_DETACH) {
    // The process is exiting; the OS releases hooks, pipe and devices.
  }
  return TRUE;
}
