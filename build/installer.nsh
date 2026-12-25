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

; Metro 0.2.6 required administrator rights, so it could not use the HKCU Run
; key and registered a scheduled task instead. Version 0.2.7 goes back to a
; normal, non-elevated app, so the installer (which is elevated for one more
; release to be able to stop the old process and change the protected task)
; migrates that choice to the classic Run value and removes the task.
;
; The installer and uninstaller must also be elevated to reliably stop a
; running Metro before replacing its files.
!macro customHeader
  RequestExecutionLevel admin
!macroend

!ifndef BUILD_UNINSTALLER
  Var MetroHadStartupTask
  Var MetroHadStartupValue
!endif

; Metro's window close button only hides it to the tray, and
; electron-builder's default per-user process check cannot launch its cmd.exe
; pipeline on every machine (nsExec does not expand %SYSTEMROOT%), which
; leaves Metro running while the installer tries to replace its files.
!macro customCheckAppRunning
  ; Kill any running copy for every account so an elevated installer can
  ; replace the files even when Metro was started by a standard user.
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM "${APP_EXECUTABLE_FILENAME}"'
  Pop $R8
  Sleep 500
!macroend

!macro customInit
  StrCpy $MetroHadStartupValue "0"
  !insertmacro detectMetroStartupTask
  !insertmacro removeLegacySail
!macroend

; Remember whether startup was enabled before the old version is uninstalled.
; The uninstaller deletes both the task and the Run value, so the Run value has
; to be restored in customInstall, after uninstallOldVersion ran. This covers
; normal upgrades as well as the 0.2.6 task migration.
; Ask schtasks instead of testing the task file path: this is a 32-bit
; installer, so the file system redirector maps System32 to SysWOW64 and the
; real task file would be invisible.
!macro detectMetroStartupTask
  StrCpy $MetroHadStartupTask "0"
  ReadRegStr $R8 HKEY_CURRENT_USER "Software\Microsoft\Windows\CurrentVersion\Run" "com.local.metro"
  StrCmp $R8 "" metroStartupValueChecked
    StrCpy $MetroHadStartupValue "1"
  metroStartupValueChecked:

  nsExec::ExecToStack '"$SYSDIR\schtasks.exe" /query /tn "com.local.metro"'
  Pop $R9
  Pop $R8
  StrCmp $R9 "0" 0 metroStartupChecked
    StrCpy $MetroHadStartupTask "1"
  metroStartupChecked:
!macroend

!macro customInstall
  ; The app stores its effective startup choice outside the install folder.
  ; "enabled" lets an upgrade restore the Run value even when the old
  ; uninstaller removed it; "disabled" keeps a Task Manager disable intact.
  ; An older install has no marker, so fall back to the Run value/task.
  IfFileExists "$APPDATA\metro-launcher\startup-enabled" 0 metroStartupMarkerMissing
    FileOpen $R7 "$APPDATA\metro-launcher\startup-enabled" r
    FileRead $R7 $R8
    FileClose $R7
    StrCmp $R8 "disabled" metroStartupInstalled metroRestoreStartup

  metroStartupMarkerMissing:
    StrCmp $MetroHadStartupValue "1" metroRestoreStartup
    StrCmp $MetroHadStartupTask "1" metroRestoreStartup
    Goto metroStartupInstalled

  metroRestoreStartup:
    WriteRegStr HKEY_CURRENT_USER "Software\Microsoft\Windows\CurrentVersion\Run" "com.local.metro" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --startup'
    nsExec::Exec '"$SYSDIR\schtasks.exe" /delete /tn "com.local.metro" /f'
    Pop $R9
    ; Register both mechanisms before the next sign-in. Some PCs ignore the
    ; legacy Run list even without the DisableCurrentUserRun policy, and the
    ; Startup folder shortcut is Explorer's other, independent startup path.
    ; Both pass --startup; the app ignores the duplicate launch.
    CreateDirectory "$APPDATA\Microsoft\Windows\Start Menu\Programs\Startup"
    CreateShortcut "$APPDATA\Microsoft\Windows\Start Menu\Programs\Startup\Metro.lnk" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "--startup"
  metroStartupInstalled:
  ; Bundle ViGEmBus and HidHide so Metro Input works on a fresh PC without a
  ; separate manual driver setup. Both installers are Advanced Installer EXE
  ; bootstrappers: /exenoui hides the bootstrapper UI, /qn hides the MSI UI.
  !insertmacro installMetroInputDrivers
!macroend

!macro installMetroInputDrivers
  ; ViGEmBus provides the virtual Xbox 360 controller. Check the installed
  ; driver files as well as the service: an uninstall without a reboot can
  ; leave the service entry behind, which must not make setup skip the driver.
  IfFileExists "$PROGRAMFILES64\Nefarius Software Solutions\ViGEm Bus Driver\ViGEmBus.sys" 0 metroVigemInstall
    nsExec::ExecToStack '"$SYSDIR\sc.exe" query ViGEmBus'
    Pop $R9
    Pop $R8
    StrCmp $R9 "0" metroVigemPresent
  metroVigemInstall:
    IfFileExists "$INSTDIR\resources\MetroInput\drivers\ViGEmBus_Setup.exe" 0 metroVigemPresent
      DetailPrint "Installing ViGEmBus for Metro Input..."
      ExecWait '"$INSTDIR\resources\MetroInput\drivers\ViGEmBus_Setup.exe" /exenoui /qn /norestart' $R9
      DetailPrint "ViGEmBus installer exit code: $R9"
  metroVigemPresent:

  ; HidHide hides the physical controller from games while Metro Input maps it.
  IfFileExists "$PROGRAMFILES64\Nefarius Software Solutions\HidHide\x64\HidHideCLI.exe" 0 metroHidHideInstall
    nsExec::ExecToStack '"$SYSDIR\sc.exe" query HidHide'
    Pop $R9
    Pop $R8
    StrCmp $R9 "0" metroHidHideInstalled
  metroHidHideInstall:
    IfFileExists "$INSTDIR\resources\MetroInput\drivers\HidHide_Setup.exe" 0 metroHidHideInstalled
      DetailPrint "Installing HidHide for Metro Input..."
      ExecWait '"$INSTDIR\resources\MetroInput\drivers\HidHide_Setup.exe" /exenoui /qn /norestart' $R9
      DetailPrint "HidHide installer exit code: $R9"
  metroHidHideInstalled:

  ; HidHide's installer creates this desktop shortcut. Metro Input is
  ; configured inside Metro, so setup must not leave an extra desktop icon.
  SetShellVarContext all
  Delete "$DESKTOP\HidHide Configuration Client.lnk"
  SetShellVarContext current
  Delete "$DESKTOP\HidHide Configuration Client.lnk"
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
  ; Remove the startup task that Metro 0.2.6 registered, in case the app was
  ; not started since the installer migrated it back to the Run value.
  nsExec::Exec '"$SYSDIR\schtasks.exe" /delete /tn "com.local.metro" /f'
  Pop $R9

  ; Metro registers itself for Windows sign-in through HKCU\...\Run and a
  ; Startup folder shortcut (two independent Explorer startup paths).
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.local.metro"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "com.local.metro"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run32" "com.local.metro"
  Delete "$APPDATA\Microsoft\Windows\Start Menu\Programs\Startup\Metro.lnk"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\StartupFolder" "Metro.lnk"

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
