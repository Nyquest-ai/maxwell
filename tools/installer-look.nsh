; Maxwell's look for Setup (0.93). Only the appearance lives here; what Setup
; installs, checks and backs up stays in installer.nsi.
;
; A first install: one dark page (Install), then a dark progress page, and
; Maxwell opens by itself when it is done. No Finish page.
; Maxwell's one-click update (/UPDATE): a small borderless card, "Updating
; Maxwell to x.y.z", with a progress bar and nothing to click; Maxwell reopens.
; Errors still show a message box and keep the window open, as before.
; Everything uses stock NSIS (nsDialogs, System) and Windows' own DWM calls,
; which older Windows ignores.

!include "nsDialogs.nsh"
!include "WinMessages.nsh"

!define LOOK_BG "121B2E"
!define LOOK_TEXT "F2F4FA"
!define LOOK_MUTED "9AA4BC"
; COLORREF (0x00BBGGRR) for the progress bar: #4F7BEA on #26314A.
!define LOOK_BAR 0x00EA7B4F
!define LOOK_TRACK 0x004A3126

Var lookDpi
Var lookTitleFont
Var lookBodyFont
Var lookSmallFont
Var lookIcon
Var lookCardFont

; Pixels at 100% scale to this display.
!macro LOOK_PX OUT VALUE
  IntOp ${OUT} ${VALUE} * $lookDpi
  IntOp ${OUT} ${OUT} / 96
!macroend

!macro LOOK_HIDE ID
  GetDlgItem $0 $HWNDPARENT ${ID}
  ShowWindow $0 ${SW_HIDE}
!macroend

; A static text on a page: parent, text, x, y, width, height (pixels at 100%), font, colour. Leaves the handle in $R9.
!macro LOOK_TEXT PARENT TEXT X Y W H FONT COLOR
  !insertmacro LOOK_PX $R5 ${X}
  !insertmacro LOOK_PX $R6 ${Y}
  !insertmacro LOOK_PX $R7 ${W}
  !insertmacro LOOK_PX $R8 ${H}
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "", i 0x50000000, i R5, i R6, i R7, i R8, p ${PARENT}, p 0, p 0, p 0) p.R9'
  SendMessage $R9 ${WM_SETTEXT} 0 "STR:${TEXT}"
  SendMessage $R9 ${WM_SETFONT} ${FONT} 1
  SetCtlColors $R9 ${COLOR} ${LOOK_BG}
!macroend

; The Maxwell icon at SIZE pixels (at 100%) on a page. Leaves the handle in $R9.
!macro LOOK_ICON PARENT X Y SIZE
  !insertmacro LOOK_PX $R5 ${X}
  !insertmacro LOOK_PX $R6 ${Y}
  !insertmacro LOOK_PX $R7 ${SIZE}
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "", i 0x50000043, i R5, i R6, i R7, i R7, p ${PARENT}, p 0, p 0, p 0) p.R9'
  System::Call 'user32::LoadImageW(p 0, w "$PLUGINSDIR\maxwell.ico", i 1, i R7, i R7, i 0x10) p.s'
  Pop $lookIcon
  SendMessage $R9 0x0170 $lookIcon 0
  SetCtlColors $R9 "" ${LOOK_BG}
!macroend

Function lookInit
  InitPluginsDir
  File "/oname=$PLUGINSDIR\maxwell.ico" "${payload}\Maxwell.ico"
  System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i .r0'
  ${If} $0 < 96
    StrCpy $0 96
  ${EndIf}
  StrCpy $lookDpi $0
  CreateFont $lookTitleFont "Segoe UI Semibold" 18 600
  CreateFont $lookBodyFont "Segoe UI" 10 400
  CreateFont $lookSmallFont "Segoe UI" 9 400
  CreateFont $lookCardFont "Segoe UI Semibold" 12 600
  ; A dark title bar (Windows 10 2004 and later) and a dark window.
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 20, *i 1, i 4)'
  SetCtlColors $HWNDPARENT ${LOOK_TEXT} ${LOOK_BG}
  ; No white header, etched lines or branding text.
  !insertmacro LOOK_HIDE 1034
  !insertmacro LOOK_HIDE 1037
  !insertmacro LOOK_HIDE 1038
  !insertmacro LOOK_HIDE 1039
  !insertmacro LOOK_HIDE 1035
  !insertmacro LOOK_HIDE 1045
  !insertmacro LOOK_HIDE 1028
  !insertmacro LOOK_HIDE 1256
  ; Dark buttons where Windows has them.
  ${For} $1 1 3
    GetDlgItem $0 $HWNDPARENT $1
    System::Call 'uxtheme::SetWindowTheme(p r0, w "DarkMode_Explorer", p 0)'
  ${Next}
  ${If} $quick == 1
    ; The update card: no title bar or buttons, centred, rounded on Windows 11.
    !insertmacro LOOK_HIDE 1
    !insertmacro LOOK_HIDE 2
    !insertmacro LOOK_HIDE 3
    System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -16) i .r0'
    IntOp $0 $0 & 0xFF30FFFF
    System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -16, i r0)'
    !insertmacro LOOK_PX $1 460
    !insertmacro LOOK_PX $2 132
    System::Call 'user32::GetSystemMetrics(i 0) i .r3'
    System::Call 'user32::GetSystemMetrics(i 1) i .r4'
    IntOp $3 $3 - $1
    IntOp $3 $3 / 2
    IntOp $4 $4 - $2
    IntOp $4 $4 / 3
    System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r3, i r4, i r1, i r2, i 0x24)'
    System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 33, *i 2, i 4)'
  ${EndIf}
FunctionEnd

; The first page of a manual install.
Var lookPage
Function lookWelcome
  ${If} $quick == 1
    Abort
  ${EndIf}
  nsDialogs::Create 1044
  Pop $lookPage
  SetCtlColors $lookPage ${LOOK_TEXT} ${LOOK_BG}
  !insertmacro LOOK_ICON $lookPage 36 36 64
  !insertmacro LOOK_TEXT $lookPage "Maxwell ${version}" 116 38 360 36 $lookTitleFont ${LOOK_TEXT}
  !insertmacro LOOK_TEXT $lookPage "Many AI assistants. One workspace." 116 74 360 22 $lookBodyFont ${LOOK_MUTED}
  !insertmacro LOOK_TEXT $lookPage "Setup installs Maxwell for you, in your Programs folder, and opens it when it is done. The integrated terminal is included. An installed Maxwell is backed up first, and your chats, settings and projects are kept. Close Maxwell before you continue." 36 126 420 110 $lookBodyFont ${LOOK_TEXT}
  !insertmacro LOOK_TEXT $lookPage "${extra}" 36 244 420 46 $lookBodyFont ${LOOK_TEXT}
  !insertmacro LOOK_TEXT $lookPage "Privacy: Maxwell sends no telemetry. It asks GitHub whether a newer release exists when it starts and every 6 hours (turn this off in Settings > Updates), and otherwise connects only to the assistants and services you choose." 36 302 420 64 $lookSmallFont ${LOOK_MUTED}
  GetDlgItem $0 $HWNDPARENT 3
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:Install"
  nsDialogs::Show
FunctionEnd

; The progress page: the Maxwell icon, a title, a thin bar and one status line.
Function lookProgress
  FindWindow $R0 "#32770" "" $HWNDPARENT
  SetCtlColors $R0 ${LOOK_TEXT} ${LOOK_BG}
  GetDlgItem $0 $R0 1016
  ShowWindow $0 ${SW_HIDE}
  GetDlgItem $0 $R0 1027
  ShowWindow $0 ${SW_HIDE}
  ${If} $quick == 1
    ; The whole card.
    System::Call '*(i,i,i,i) p.r1'
    System::Call 'user32::GetClientRect(p $HWNDPARENT, p r1)'
    System::Call '*$1(i,i,i.r2,i.r3)'
    System::Free $1
    System::Call 'user32::SetWindowPos(p R0, p 0, i 0, i 0, i r2, i r3, i 0x14)'
    !insertmacro LOOK_ICON $R0 24 26 40
    !insertmacro LOOK_TEXT $R0 "Updating Maxwell to ${version}" 80 24 360 28 $lookCardFont ${LOOK_TEXT}
    !insertmacro LOOK_TEXT $R0 "Maxwell reopens with your chats and tabs when it is done." 80 52 360 20 $lookSmallFont ${LOOK_MUTED}
    StrCpy $R1 24
    StrCpy $R2 96
    StrCpy $R3 412
  ${Else}
    ; The area under the title bar, above the buttons.
    GetDlgItem $0 $HWNDPARENT 1044
    System::Call '*(i,i,i,i) p.r1'
    System::Call 'user32::GetWindowRect(p r0, p r1)'
    System::Call 'user32::MapWindowPoints(p 0, p $HWNDPARENT, p r1, i 2)'
    System::Call '*$1(i.r2, i.r3, i.r4, i.r5)'
    System::Free $1
    IntOp $4 $4 - $2
    IntOp $5 $5 - $3
    System::Call 'user32::SetWindowPos(p R0, p 0, i r2, i r3, i r4, i r5, i 0x14)'
    !insertmacro LOOK_ICON $R0 36 36 64
    !insertmacro LOOK_TEXT $R0 "Installing Maxwell ${version}" 116 46 360 36 $lookTitleFont ${LOOK_TEXT}
    !insertmacro LOOK_TEXT $R0 "This takes a minute. Maxwell opens when it is done." 116 82 360 22 $lookBodyFont ${LOOK_MUTED}
    StrCpy $R1 36
    StrCpy $R2 150
    StrCpy $R3 420
  ${EndIf}
  ; A thin bar in Maxwell's blue, without Windows' theme so the colours apply.
  GetDlgItem $0 $R0 1004
  System::Call 'uxtheme::SetWindowTheme(p r0, w " ", w " ")'
  System::Call 'user32::GetWindowLongW(p r0, i -20) i .r1'
  IntOp $1 $1 & 0xFFFDFFFF
  System::Call 'user32::SetWindowLongW(p r0, i -20, i r1)'
  SendMessage $0 0x0409 0 ${LOOK_BAR}
  SendMessage $0 0x2001 0 ${LOOK_TRACK}
  !insertmacro LOOK_PX $5 $R1
  !insertmacro LOOK_PX $6 $R2
  !insertmacro LOOK_PX $7 $R3
  !insertmacro LOOK_PX $8 6
  System::Call 'user32::SetWindowPos(p r0, p 0, i r5, i r6, i r7, i r8, i 0x34)'
  ; One status line under the bar (hidden on the update card).
  GetDlgItem $0 $R0 1006
  ${If} $quick == 1
    ShowWindow $0 ${SW_HIDE}
  ${Else}
    SetCtlColors $0 ${LOOK_MUTED} ${LOOK_BG}
    SendMessage $0 ${WM_SETFONT} $lookSmallFont 1
    IntOp $R2 $R2 + 16
    !insertmacro LOOK_PX $6 $R2
    !insertmacro LOOK_PX $8 20
    System::Call 'user32::SetWindowPos(p r0, p 0, i r5, i r6, i r7, i r8, i 0x14)'
  ${EndIf}
  ; Nothing to click while it installs. A failure brings Close back (lookFailed).
  !insertmacro LOOK_HIDE 1
  !insertmacro LOOK_HIDE 2
  !insertmacro LOOK_HIDE 3
FunctionEnd

; After a failure, Setup has already said why in a message box. Called just before
; each Abort in the install section. The update card closes (Setup's exit code
; tells Maxwell's updater, which reopens Maxwell and says the update did not
; install); a manual install shows its button again, which closes Setup.
!macro LOOK_FAILED
  ${If} $quick == 1
    Quit
  ${EndIf}
  GetDlgItem $0 $HWNDPARENT 2
  ShowWindow $0 ${SW_SHOW}
!macroend
