; Metro installer hook: remove a legacy Sail installation on upgrade.
;
; Sail 0.1.x used a different application id (com.local.saillauncher), so its
; install directory, shortcuts, and uninstall registry entry are invisible to
; electron-builder's normal upgrade handling. Users who receive Metro as a
; Sail auto-update would otherwise end up with both launchers installed.
;
; The GUID below is UUID v5 of Sail's old appId with electron-builder's fixed
; NSIS namespace, i.e. exactly the key Sail 0.1.x registered itself under.

!define SAIL_GUID "e75eead5-5dcb-5d2b-9497-83a0ee7ab47f"
!define SAIL_UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${SAIL_GUID}"
!define SAIL_INSTALL_KEY "Software\${SAIL_GUID}"

; Metro always runs elevated, so the installer and uninstaller must request
; administrator rights too. Otherwise a non-elevated installer could not stop
; a running Metro or replace its files during an update, and the uninstaller
; could not remove an elevated process.
;
; This macro is expanded after electron-builder's own RequestExecutionLevel
; line, so NSIS applies this one (the last declaration wins).
!macro customHeader
  RequestExecutionLevel admin
!macroend

; Metro's window close button only hides the window to the tray, so a graceful
; close request never ends the process. electron-builder's default per-user
; process check also cannot launch its cmd.exe pipeline on every machine
; (nsExec does not expand %SYSTEMROOT%), which leaves Metro running while the
; installer tries to replace its files. Stop Metro directly instead.
!macro customCheckAppRunning
  ReadEnvStr $R8 "USERNAME"
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM "${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq $R8"'
  Pop $R8
  Sleep 500
!macroend

!macro customInit
  !insertmacro removeLegacySail
!macroend

!macro removeLegacySail
  StrCpy $R7 "$LOCALAPPDATA\Programs\sail-launcher"

  ; Prefer Sail's registered uninstaller: it removes files, shortcuts, and
  ; registry entries using the same logic Sail used when uninstalled normally.
  ReadRegStr $R9 HKEY_CURRENT_USER "${SAIL_UNINSTALL_KEY}" "QuietUninstallString"
  StrCmp $R9 "" 0 sailUninstall
  ReadRegStr $R9 HKEY_CURRENT_USER "${SAIL_UNINSTALL_KEY}" "UninstallString"
  StrCmp $R9 "" sailCleanup

  sailUninstall:
    DetailPrint "Removing previous Sail installation..."
    ExecWait '$R9 /S' $R8

  ; Clean up anything the old uninstaller could not remove (missing or
  ; damaged uninstaller, files locked by a running Sail process, etc.).
  sailCleanup:
    nsExec::Exec 'taskkill /F /IM Sail.exe'
    Pop $R8

    Delete "$APPDATA\Microsoft\Windows\Start Menu\Programs\Sail.lnk"
    Delete "$APPDATA\Microsoft\Windows\Start Menu\Programs\Sail\Sail.lnk"
    Delete "$DESKTOP\Sail.lnk"
    DeleteRegKey HKEY_CURRENT_USER "${SAIL_UNINSTALL_KEY}"
    DeleteRegKey HKEY_CURRENT_USER "${SAIL_INSTALL_KEY}"

    ; The old uninstaller can still be finishing when ExecWait returns (NSIS
    ; relaunches itself from a temporary copy), which keeps the install folder
    ; locked. Retry briefly until the folder is gone.
    StrCpy $R8 0
  sailRemoveDir:
    System::Call 'kernel32::GetFileAttributesW(w "$R7") i .R0'
    IntCmp $R0 -1 sailDirRemoved
    RMDir /r "$R7"
    System::Call 'kernel32::GetFileAttributesW(w "$R7") i .R0'
    IntCmp $R0 -1 sailDirRemoved
    Sleep 500
    IntOp $R8 $R8 + 1
    IntCmp $R8 8 sailDirRemoved sailRemoveDir sailDirRemoved
  sailDirRemoved:
!macroend

!macro customUnInstall
  ; Metro registers itself for Windows sign-in as a scheduled task (elevated
  ; programs cannot be started from the HKCU Run key).
  nsExec::Exec '"$SYSDIR\schtasks.exe" /delete /tn "com.local.metro" /f'
  Pop $R8

  ; Older versions used the HKCU Run value; remove it if it is still around.
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.local.metro"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "com.local.metro"

  ; Remove any stale Sail startup values left behind by an older version.
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.local.saillauncher"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "electron.app.Sail"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "electron.app.sail-launcher"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "sail-launcher"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Sail"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "com.local.saillauncher"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "electron.app.Sail"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "electron.app.sail-launcher"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "sail-launcher"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Sail"
!macroend
