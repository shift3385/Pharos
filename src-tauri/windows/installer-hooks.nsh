; Hooks of the Windows installer (INT-01 L5, ADR-0054 §4), included by the
; NSIS script Tauri generates (bundle.windows.nsis.installerHooks, set only in
; tauri.installer.conf.json, which scripts/build-installer.mjs merges in).
;
; The command line ships as $INSTDIR\bin\pharos.exe. Installing puts that
; folder on the user's PATH and uninstalling takes it off. The CLI edits the
; PATH itself (`pharos setup-path add|remove <dir>`): strings in this NSIS
; build are at most 1024 characters, shorter than many PATHs, and editing it
; here could truncate it. A failure never stops the installer: it is logged
; and the manual explains how to call pharos.exe by its full path.

!macro NSIS_HOOK_POSTINSTALL
  DetailPrint "Pharos: añadiendo $INSTDIR\bin al PATH del usuario"
  nsExec::ExecToLog '"$INSTDIR\bin\pharos.exe" setup-path add "$INSTDIR\bin"'
  Pop $0
  StrCmp $0 "0" +2 0
    DetailPrint "Pharos: no se pudo añadir $INSTDIR\bin al PATH ($0). El CLI se puede usar con su ruta completa."
!macroend

; Uninstalling with «Delete the application data» ticked removes everything
; Pharos keeps on this computer (FIX-53). Tauri's own block only removes the
; two data folders, and not at all when the uninstaller runs with /UPDATE; the
; session, the database key, the AI keys and the CLI's tokens are in Windows
; Credential Manager, so the next install opened signed in on the old data.
;
; PREUNINSTALL runs first, right after the confirmation page, while nothing
; has been removed yet: it asks once more (the data cannot be recovered) and
; cancels the whole uninstall on «No». When the installer of another version
; launched this uninstaller, it runs in place ($EXEDIR is $INSTDIR; started
; from Windows it runs from a copy in the temp folder) and the question says
; that the existing data will not be kept. Exit code 1 is «cancelled by the
; user» for that installer, which goes back to its page. Passive mode has no
; one to ask: /DELETEAPPDATA is the answer.
;
; The CLI is deleted with the rest of the install folder, so a copy is kept
; in $PLUGINSDIR to delete the credentials in POSTUNINSTALL, once the app is
; closed (`pharos setup-purge`).

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
    ${If} $PassiveMode <> 1
      ${If} $EXEDIR == $INSTDIR
        MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "Estás instalando Pharos sobre una versión existente y marcaste «eliminar los datos de la aplicación».$\n$\nLos datos existentes NO se conservarán: se eliminarán de este equipo la base de datos local y sus copias, la sesión iniciada, las claves guardadas en Windows (base de datos, IA y línea de comandos), la configuración, los registros y la caché. La versión nueva empezará vacía.$\n$\nNo se puede deshacer. ¿Eliminar todo y continuar?$\n$\n(The existing Pharos data on this computer will be permanently deleted. Continue?)" /SD IDYES IDYES pharos_purge_confirmed
      ${Else}
        MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "Marcaste «eliminar los datos de la aplicación».$\n$\nSe eliminará de este equipo todo lo de Pharos: la base de datos local y sus copias, la sesión iniciada, las claves guardadas en Windows (base de datos, IA y línea de comandos), la configuración, los registros y la caché.$\n$\nNo se puede deshacer. ¿Eliminar todo y desinstalar?$\n$\n(All Pharos data on this computer will be permanently deleted. Continue?)" /SD IDYES IDYES pharos_purge_confirmed
      ${EndIf}
      SetErrorLevel 1
      Quit
      pharos_purge_confirmed:
    ${EndIf}
    InitPluginsDir
    ${If} ${FileExists} "$INSTDIR\bin\pharos.exe"
      CopyFiles /SILENT "$INSTDIR\bin\pharos.exe" "$PLUGINSDIR\pharos-purge.exe"
    ${EndIf}
  ${EndIf}
  IfFileExists "$INSTDIR\bin\pharos.exe" 0 +3
    nsExec::ExecToLog '"$INSTDIR\bin\pharos.exe" setup-path remove "$INSTDIR\bin"'
    Pop $0
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
    DetailPrint "Pharos: eliminando la sesión y las claves guardadas en Windows"
    ${If} ${FileExists} "$PLUGINSDIR\pharos-purge.exe"
      nsExec::ExecToLog '"$PLUGINSDIR\pharos-purge.exe" setup-purge'
      Pop $0
      ${If} $0 != "0"
        DetailPrint "Pharos: no se pudieron eliminar las credenciales ($0). Quedan en el Administrador de credenciales de Windows."
      ${EndIf}
    ${Else}
      DetailPrint "Pharos: sin pharos.exe no se eliminan las credenciales. Quedan en el Administrador de credenciales de Windows."
    ${EndIf}
    DetailPrint "Pharos: eliminando los datos, la configuración, los registros y la caché"
    SetShellVarContext current
    RMDir /r "$APPDATA\${BUNDLEID}"
    RMDir /r "$LOCALAPPDATA\${BUNDLEID}"
    RMDir /r "$APPDATA\${PRODUCTNAME}\cli"
    RMDir "$APPDATA\${PRODUCTNAME}"
    RMDir "$INSTDIR\bin"
    RMDir "$INSTDIR"
  ${EndIf}
!macroend
