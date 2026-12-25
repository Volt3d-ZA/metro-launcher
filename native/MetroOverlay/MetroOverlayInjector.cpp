// Metro Overlay Injector: loads MetroOverlayHook.dll into a launched game.
// Usage: MetroOverlayInjector.exe <pid> <absolute dll path>
// Exit codes: 0 injected, 2 bad args, 3 OpenProcess, 4 target is 32-bit (WOW64),
// 5 VirtualAlloc/WriteProcessMemory failed, 6 CreateRemoteThread failed or timed out,
// 7 LoadLibrary returned NULL inside the game.

#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <cstdio>
#include <cwchar>

int wmain(int argc, wchar_t** argv) {
  if (argc < 3) {
    fwprintf(stderr, L"usage: MetroOverlayInjector.exe <pid> <dll path>\n");
    return 2;
  }
  DWORD pid = wcstoul(argv[1], nullptr, 10);
  const wchar_t* dllPath = argv[2];
  if (pid == 0 || !dllPath || !*dllPath) return 2;

  HANDLE process = OpenProcess(PROCESS_CREATE_THREAD | PROCESS_QUERY_LIMITED_INFORMATION |
                                   PROCESS_VM_OPERATION | PROCESS_VM_WRITE | PROCESS_VM_READ,
                               FALSE, pid);
  if (!process) {
    fwprintf(stderr, L"OpenProcess(%lu) failed: %lu\n", pid, GetLastError());
    return 3;
  }

  BOOL wow64 = FALSE;
  if (IsWow64Process(process, &wow64) && wow64) {
    fwprintf(stderr, L"target %lu is 32-bit; the overlay hook is x64 only\n", pid);
    CloseHandle(process);
    return 4;
  }

  const SIZE_T bytes = (wcslen(dllPath) + 1) * sizeof(wchar_t);
  void* remote = VirtualAllocEx(process, nullptr, bytes, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
  if (!remote) {
    fwprintf(stderr, L"VirtualAllocEx failed: %lu\n", GetLastError());
    CloseHandle(process);
    return 5;
  }
  if (!WriteProcessMemory(process, remote, dllPath, bytes, nullptr)) {
    fwprintf(stderr, L"WriteProcessMemory failed: %lu\n", GetLastError());
    VirtualFreeEx(process, remote, 0, MEM_RELEASE);
    CloseHandle(process);
    return 5;
  }

  HMODULE kernel32 = GetModuleHandleW(L"kernel32.dll");
  LPTHREAD_START_ROUTINE start = kernel32
      ? reinterpret_cast<LPTHREAD_START_ROUTINE>(reinterpret_cast<void*>(GetProcAddress(kernel32, "LoadLibraryW")))
      : nullptr;
  if (!start) {
    fwprintf(stderr, L"LoadLibraryW address not found\n");
    VirtualFreeEx(process, remote, 0, MEM_RELEASE);
    CloseHandle(process);
    return 6;
  }

  HANDLE thread = CreateRemoteThread(process, nullptr, 0, start, remote, 0, nullptr);
  if (!thread) {
    fwprintf(stderr, L"CreateRemoteThread failed: %lu\n", GetLastError());
    VirtualFreeEx(process, remote, 0, MEM_RELEASE);
    CloseHandle(process);
    return 6;
  }

  DWORD wait = WaitForSingleObject(thread, 10000);
  DWORD moduleBase = 0;
  if (wait == WAIT_OBJECT_0) GetExitCodeThread(thread, &moduleBase);
  CloseHandle(thread);
  // Give LoadLibrary's DllMain thread a moment to start its worker before the
  // remote memory is released. The DLL copies the path in DllMain synchronously
  // (DllMain returns before we free), so release is safe once the thread ends.
  VirtualFreeEx(process, remote, 0, MEM_RELEASE);
  CloseHandle(process);

  if (wait != WAIT_OBJECT_0) {
    fwprintf(stderr, L"LoadLibrary remote thread timed out\n");
    return 6;
  }
  if (!moduleBase) {
    fwprintf(stderr, L"LoadLibrary returned NULL in the target process\n");
    return 7;
  }
  wprintf(L"injected at 0x%lx\n", moduleBase);
  return 0;
}
