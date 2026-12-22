; Agents keep baak.exe open as their MCP server. Windows does not replace a running program but lets it be renamed, so
; the old file steps aside and open sessions go on until they reconnect.
!macro BAAK_STEP_ASIDE
  Delete "$INSTDIR\baak-old-*.exe"
  System::Call "kernel32::GetTickCount() i .r9"
  Rename "$INSTDIR\baak.exe" "$INSTDIR\baak-old-$9.exe"
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro BAAK_STEP_ASIDE
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro BAAK_STEP_ASIDE
  Delete /REBOOTOK "$INSTDIR\baak-old-$9.exe"
!macroend
