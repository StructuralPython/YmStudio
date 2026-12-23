; electron-builder NSIS include (package.json nsis.include).
; Uninstalling (not updating) asks whether to remove YmStudio's own ymprint
; too: the environment the bundled uv set up (uv_bundled.md, section 3), about
; 650 MB in the local app data folder. Documents are never touched.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ${if} ${FileExists} "$LOCALAPPDATA\YmStudio\python\*.*"
      MessageBox MB_YESNO|MB_ICONQUESTION "Also remove YmStudio's own ymprint?$\r$\n$\r$\n$LOCALAPPDATA\YmStudio\python (about 650 MB)$\r$\n$\r$\nYour documents aren't affected. Keep it if you'll reinstall YmStudio." /SD IDNO IDNO ymKeepOwnYmprint
        RMDir /r "$LOCALAPPDATA\YmStudio\python"
      ymKeepOwnYmprint:
    ${endIf}
  ${endIf}
!macroend
