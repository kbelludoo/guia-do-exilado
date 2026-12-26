## Win32, GDI, Clipboard, SendInput, Process Memory and WinHTTP native bindings.
## Zero external dependencies; targets Windows 10/11 x64 with --mm:orc.

import std/[os, strutils]

type
  HWND* = pointer
  HDC* = pointer
  HINSTANCE* = pointer
  HICON* = pointer
  HCURSOR* = pointer
  HMENU* = pointer
  HBRUSH* = pointer
  HPEN* = pointer
  HFONT* = pointer
  HBITMAP* = pointer
  HGDIOBJ* = pointer
  HHOOK* = pointer
  HANDLE* = pointer
  HINTERNET* = pointer
  WPARAM* = uint
  LPARAM* = int
  LRESULT* = int
  BOOL* = int32
  UINT* = uint32
  DWORD* = uint32
  WORD* = uint16
  BYTE* = uint8
  COLORREF* = uint32
  ATOM* = uint16
  WNDPROC* = proc(hwnd: HWND, msg: UINT, wp: WPARAM, lp: LPARAM): LRESULT {.stdcall.}
  HOOKPROC* = proc(code: int32, wp: WPARAM, lp: LPARAM): LRESULT {.stdcall.}

  POINT* {.pure.} = object
    x*, y*: int32

  RECT* {.pure.} = object
    left*, top*, right*, bottom*: int32

  MSG* {.pure.} = object
    hwnd*: HWND
    message*: UINT
    wParam*: WPARAM
    lParam*: LPARAM
    time*: DWORD
    pt*: POINT

  WNDCLASSEXW* {.pure.} = object
    cbSize*: UINT
    style*: UINT
    lpfnWndProc*: WNDPROC
    cbClsExtra*: int32
    cbWndExtra*: int32
    hInstance*: HINSTANCE
    hIcon*: HICON
    hCursor*: HCURSOR
    hbrBackground*: HBRUSH
    lpszMenuName*: WideCString
    lpszClassName*: WideCString
    hIconSm*: HICON

  PAINTSTRUCT* {.pure.} = object
    hdc*: HDC
    fErase*: BOOL
    rcPaint*: RECT
    fRestore*: BOOL
    fIncUpdate*: BOOL
    rgbReserved*: array[32, BYTE]

  KBDLLHOOKSTRUCT* {.pure.} = object
    vkCode*: DWORD
    scanCode*: DWORD
    flags*: DWORD
    time*: DWORD
    dwExtraInfo*: uint

  MSLLHOOKSTRUCT* {.pure.} = object
    pt*: POINT
    mouseData*: DWORD
    flags*: DWORD
    time*: DWORD
    dwExtraInfo*: uint

  KEYBDINPUT* {.pure.} = object
    wVk*: WORD
    wScan*: WORD
    dwFlags*: DWORD
    time*: DWORD
    dwExtraInfo*: uint

  MOUSEINPUT* {.pure.} = object
    dx*, dy*: int32
    mouseData*: DWORD
    dwFlags*: DWORD
    time*: DWORD
    dwExtraInfo*: uint

  HARDWAREINPUT* {.pure.} = object
    uMsg*: DWORD
    wParamL*, wParamH*: WORD

  INPUT_UNION* {.pure, union.} = object
    mi*: MOUSEINPUT
    ki*: KEYBDINPUT
    hi*: HARDWAREINPUT

  INPUT* {.pure.} = object
    kind*: DWORD
    u*: INPUT_UNION

  PROCESS_MEMORY_COUNTERS* {.pure.} = object
    cb*: DWORD
    PageFaultCount*: DWORD
    PeakWorkingSetSize*: uint
    WorkingSetSize*: uint
    QuotaPeakPagedPoolUsage*: uint
    QuotaPagedPoolUsage*: uint
    QuotaPeakNonPagedPoolUsage*: uint
    QuotaNonPagedPoolUsage*: uint
    PagefileUsage*: uint
    PeakPagefileUsage*: uint

  OPENFILENAMEW* {.pure.} = object
    lStructSize*: DWORD
    hwndOwner*: HWND
    hInstance*: HINSTANCE
    lpstrFilter*: pointer
    lpstrCustomFilter*: pointer
    nMaxCustFilter*: DWORD
    nFilterIndex*: DWORD
    lpstrFile*: pointer
    nMaxFile*: DWORD
    lpstrFileTitle*: pointer
    nMaxFileTitle*: DWORD
    lpstrInitialDir*: WideCString
    lpstrTitle*: WideCString
    Flags*: DWORD
    nFileOffset*: WORD
    nFileExtension*: WORD
    lpstrDefExt*: WideCString
    lCustData*: LPARAM
    lpfnHook*: pointer
    lpTemplateName*: WideCString
    pvReserved*: pointer
    dwReserved*: DWORD
    FlagsEx*: DWORD

  NOTIFYICONDATAW* {.pure.} = object
    cbSize*: DWORD
    hWnd*: HWND
    uID*: UINT
    uFlags*: UINT
    uCallbackMessage*: UINT
    hIcon*: HICON
    szTip*: array[128, uint16]
    dwState*: DWORD
    dwStateMask*: DWORD
    szInfo*: array[256, uint16]
    uTimeoutOrVersion*: UINT
    szInfoTitle*: array[64, uint16]
    dwInfoFlags*: DWORD
    guidItem*: array[16, uint8]
    hBalloonIcon*: HICON

  MINMAXINFO* {.pure.} = object
    ptReserved*: POINT
    ptMaxSize*: POINT
    ptMaxPosition*: POINT
    ptMinTrackSize*: POINT
    ptMaxTrackSize*: POINT

  LASTINPUTINFO* {.pure.} = object
    cbSize*: UINT
    dwTime*: DWORD

  BROWSEINFOW* {.pure.} = object
    hwndOwner*: HWND
    pidlRoot*: pointer
    pszDisplayName*: pointer
    lpszTitle*: WideCString
    ulFlags*: UINT
    lpfn*: pointer
    lParam*: LPARAM
    iImage*: int32

  DATA_BLOB* {.pure.} = object
    cbData*: DWORD
    pbData*: ptr byte

  BITMAPINFOHEADER* {.pure.} = object
    biSize*: DWORD
    biWidth*: int32
    biHeight*: int32
    biPlanes*: WORD
    biBitCount*: WORD
    biCompression*: DWORD
    biSizeImage*: DWORD
    biXPelsPerMeter*: int32
    biYPelsPerMeter*: int32
    biClrUsed*: DWORD
    biClrImportant*: DWORD

  RGBQUAD* {.pure.} = object
    rgbBlue*: BYTE
    rgbGreen*: BYTE
    rgbRed*: BYTE
    rgbReserved*: BYTE

  BITMAPINFO* {.pure.} = object
    bmiHeader*: BITMAPINFOHEADER
    bmiColors*: array[1, RGBQUAD]

const
  BI_RGB* = 0'u32
  DIB_RGB_COLORS* = 0'u32
  WS_POPUP* = 0x80000000'u32
  WS_THICKFRAME* = 0x00040000'u32
  WS_MINIMIZEBOX* = 0x00020000'u32
  WS_MAXIMIZEBOX* = 0x00010000'u32
  WS_OVERLAPPEDWINDOW* = 0x00CF0000'u32
  WS_VISIBLE* = 0x10000000'u32
  WS_EX_TOPMOST* = 0x00000008'u32
  WS_EX_TRANSPARENT* = 0x00000020'u32
  WS_EX_TOOLWINDOW* = 0x00000080'u32
  WS_EX_LAYERED* = 0x00080000'u32
  WS_EX_NOACTIVATE* = 0x08000000'u32

  SW_SHOWNORMAL* = 1'i32
  SW_MAXIMIZE* = 3'i32
  SW_SHOWNOACTIVATE* = 4'i32
  SW_SHOW* = 5'i32
  SW_MINIMIZE* = 6'i32
  SW_RESTORE* = 9'i32
  SW_HIDE* = 0'i32
  SWP_NOSIZE* = 0x0001'u32
  SWP_NOMOVE* = 0x0002'u32
  SWP_NOZORDER* = 0x0004'u32
  SWP_NOACTIVATE* = 0x0010'u32
  SWP_SHOWWINDOW* = 0x0040'u32
  HWND_TOPMOST* = cast[HWND](-1)

  LWA_COLORKEY* = 0x00000001'u32
  LWA_ALPHA* = 0x00000002'u32
  GWL_EXSTYLE* = -20'i32

  WM_CREATE* = 0x0001'u32
  WM_DESTROY* = 0x0002'u32
  WM_SIZE* = 0x0005'u32
  WM_CLOSE* = 0x0010'u32
  WM_PAINT* = 0x000F'u32
  WM_ERASEBKGND* = 0x0014'u32
  WM_GETMINMAXINFO* = 0x0024'u32
  WM_NCCALCSIZE* = 0x0083'u32
  WM_NCLBUTTONDOWN* = 0x00A1'u32
  HTCAPTION* = 2'u
  WM_COMMAND* = 0x0111'u32
  WM_TIMER* = 0x0113'u32
  WM_LBUTTONDOWN* = 0x0201'u32
  WM_LBUTTONUP* = 0x0202'u32
  WM_LBUTTONDBLCLK* = 0x0203'u32
  WM_RBUTTONUP* = 0x0205'u32
  WM_MOUSEMOVE* = 0x0200'u32
  WM_MOUSEWHEEL* = 0x020A'u32
  WM_USER* = 0x0400'u32

  NIM_ADD* = 0x00000000'u32
  NIM_MODIFY* = 0x00000001'u32
  NIM_DELETE* = 0x00000002'u32
  NIF_MESSAGE* = 0x00000001'u32
  NIF_ICON* = 0x00000002'u32
  NIF_TIP* = 0x00000004'u32

  MF_STRING* = 0x00000000'u32
  MF_SEPARATOR* = 0x00000800'u32
  TPM_RIGHTBUTTON* = 0x0002'u32
  TPM_BOTTOMALIGN* = 0x0020'u32
  VK_H* = 0x48

  WH_KEYBOARD_LL* = 13'i32
  WH_MOUSE_LL* = 14'i32
  WM_KEYDOWN* = 0x0100'u32
  WM_KEYUP* = 0x0101'u32
  WM_SYSKEYDOWN* = 0x0104'u32
  WM_SYSKEYUP* = 0x0105'u32
  LLKHF_INJECTED* = 0x00000010'u32

  VK_CONTROL* = 0x11
  VK_MENU* = 0x12
  VK_SHIFT* = 0x10
  VK_RETURN* = 0x0D
  VK_ESCAPE* = 0x1B
  VK_LEFT* = 0x25
  VK_UP* = 0x26
  VK_RIGHT* = 0x27
  VK_DOWN* = 0x28
  VK_F3* = 0x72
  VK_F5* = 0x74
  VK_F6* = 0x75
  VK_F7* = 0x76
  VK_B* = 0x42
  VK_C* = 0x43
  VK_D* = 0x44
  VK_F* = 0x46
  VK_I* = 0x49
  VK_L* = 0x4C
  VK_R* = 0x52
  VK_S* = 0x53
  VK_T* = 0x54
  VK_V* = 0x56
  VK_CAPITAL* = 0x14
  VK_F8* = 0x77
  BIF_RETURNONLYFSDIRS* = 0x00000001'u32
  BIF_NEWDIALOGSTYLE* = 0x00000040'u32
  SND_FILENAME* = 0x00020000'u32
  SND_ASYNC* = 0x0001'u32
  SND_NODEFAULT* = 0x0002'u32

  INPUT_KEYBOARD* = 1'u32
  KEYEVENTF_KEYUP* = 0x0002'u32
  KEYEVENTF_UNICODE* = 0x0004'u32

  CF_UNICODETEXT* = 13'u32
  GMEM_MOVEABLE* = 0x0002'u32

  SRCCOPY* = 0x00CC0020'u32
  TRANSPARENT_BK* = 1'i32
  DT_LEFT* = 0x00000000'u32
  DT_RIGHT* = 0x00000002'u32
  DT_WORDBREAK* = 0x00000010'u32
  DT_NOPREFIX* = 0x00000800'u32
  DT_END_ELLIPSIS* = 0x00008000'u32

  FW_NORMAL* = 400'i32
  FW_SEMIBOLD* = 600'i32
  FW_BOLD* = 700'i32
  DEFAULT_CHARSET* = 1'u32
  CLEARTYPE_QUALITY* = 5'u32

  PS_SOLID* = 0'i32
  NULL_BRUSH* = 5'i32

  PROCESS_QUERY_LIMITED_INFORMATION* = 0x1000'u32
  ERROR_ALREADY_EXISTS* = 183'u32

  # WinHTTP constants
  WINHTTP_ACCESS_TYPE_DEFAULT_PROXY* = 0'u32
  WINHTTP_FLAG_SECURE* = 0x00800000'u32
  WINHTTP_ADDREQ_FLAG_ADD* = 0x20000000'u32
  WINHTTP_ADDREQ_FLAG_REPLACE* = 0x80000000'u32
  WINHTTP_QUERY_STATUS_CODE* = 19'u32
  WINHTTP_QUERY_RAW_HEADERS_CRLF* = 22'u32
  WINHTTP_QUERY_FLAG_NUMBER* = 0x20000000'u32
  WINHTTP_OPTION_UPGRADE_TO_WEB_SOCKET* = 114'u32
  WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE* = 2'i32
  WINHTTP_WEB_SOCKET_UTF8_FRAGMENT_BUFFER_TYPE* = 3'i32
  WINHTTP_WEB_SOCKET_CLOSE_BUFFER_TYPE* = 4'i32
  WINHTTP_WEB_SOCKET_SUCCESS_CLOSE_STATUS* = 1000'u16

  OFN_PATHMUSTEXIST* = 0x00000800'u32
  OFN_FILEMUSTEXIST* = 0x00001000'u32
  OFN_NOCHANGEDIR* = 0x00000008'u32

# ---- kernel32 ----
proc GetModuleHandleW*(lpModuleName: WideCString): HINSTANCE {.importc, stdcall, dynlib: "kernel32".}
proc GetLastError*(): DWORD {.importc, stdcall, dynlib: "kernel32".}
proc GetCurrentProcess*(): HANDLE {.importc, stdcall, dynlib: "kernel32".}
proc OpenProcess*(dwDesiredAccess: DWORD, bInheritHandle: BOOL, dwProcessId: DWORD): HANDLE {.importc, stdcall, dynlib: "kernel32".}
proc CloseHandle*(hObject: HANDLE): BOOL {.importc, stdcall, dynlib: "kernel32".}
proc QueryFullProcessImageNameW*(hProcess: HANDLE, dwFlags: DWORD, lpExeName: pointer, lpdwSize: ptr DWORD): BOOL {.importc, stdcall, dynlib: "kernel32".}
proc CreateMutexW*(lpMutexAttributes: pointer, bInitialOwner: BOOL, lpName: WideCString): HANDLE {.importc, stdcall, dynlib: "kernel32".}
proc GlobalAlloc*(uFlags: UINT, dwBytes: uint): HANDLE {.importc, stdcall, dynlib: "kernel32".}
proc GlobalLock*(hMem: HANDLE): pointer {.importc, stdcall, dynlib: "kernel32".}
proc GlobalUnlock*(hMem: HANDLE): BOOL {.importc, stdcall, dynlib: "kernel32".}
proc GlobalFree*(hMem: HANDLE): HANDLE {.importc, stdcall, dynlib: "kernel32".}
proc Sleep*(dwMilliseconds: DWORD) {.importc, stdcall, dynlib: "kernel32".}
proc GetTickCount64*(): uint64 {.importc, stdcall, dynlib: "kernel32".}
proc LoadLibraryW*(lpLibFileName: WideCString): HINSTANCE {.importc, stdcall, dynlib: "kernel32".}
proc GetProcAddress*(hModule: HINSTANCE, lpProcName: cstring): pointer {.importc, stdcall, dynlib: "kernel32".}
proc FreeLibrary*(hLibModule: HINSTANCE): BOOL {.importc, stdcall, dynlib: "kernel32".}

# ---- ole32 ----
const COINIT_APARTMENTTHREADED* = 0x2'u32
proc CoInitializeEx*(pvReserved: pointer, dwCoInit: DWORD): int32 {.importc, stdcall, dynlib: "ole32".}
proc CoUninitialize*() {.importc, stdcall, dynlib: "ole32".}
proc CoTaskMemFree*(pv: pointer) {.importc, stdcall, dynlib: "ole32".}
proc Beep*(dwFreq, dwDuration: DWORD): BOOL {.importc, stdcall, dynlib: "kernel32".}
proc LocalFree*(hMem: pointer): pointer {.importc, stdcall, dynlib: "kernel32".}
proc SetDllDirectoryW*(lpPathName: WideCString): BOOL {.importc, stdcall, dynlib: "kernel32".}
proc PlaySoundW*(pszSound: WideCString, hmod: HINSTANCE, fdwSound: DWORD): BOOL {.importc, stdcall, dynlib: "winmm".}

# ---- crypt32 (DPAPI) ----
const CRYPTPROTECT_UI_FORBIDDEN* = 0x1'u32
proc CryptProtectData*(pDataIn: ptr DATA_BLOB, szDataDescr: WideCString, pOptionalEntropy: ptr DATA_BLOB,
                       pvReserved, pPromptStruct: pointer, dwFlags: DWORD, pDataOut: ptr DATA_BLOB): BOOL {.importc, stdcall, dynlib: "crypt32".}
proc CryptUnprotectData*(pDataIn: ptr DATA_BLOB, ppszDataDescr: ptr WideCString, pOptionalEntropy: ptr DATA_BLOB,
                         pvReserved, pPromptStruct: pointer, dwFlags: DWORD, pDataOut: ptr DATA_BLOB): BOOL {.importc, stdcall, dynlib: "crypt32".}

proc dpapiEncrypt*(plain: string): string =
  if plain.len == 0: return ""
  var inCopy = plain
  var blobIn = DATA_BLOB(cbData: DWORD(inCopy.len), pbData: cast[ptr byte](addr inCopy[0]))
  var blobOut: DATA_BLOB
  if CryptProtectData(addr blobIn, nil, nil, nil, nil, CRYPTPROTECT_UI_FORBIDDEN, addr blobOut) != 0 and blobOut.pbData != nil:
    defer: discard LocalFree(blobOut.pbData)
    result = newString(int(blobOut.cbData))
    copyMem(addr result[0], blobOut.pbData, int(blobOut.cbData))

proc dpapiDecrypt*(cipher: string): string =
  if cipher.len == 0: return ""
  var inCopy = cipher
  var blobIn = DATA_BLOB(cbData: DWORD(inCopy.len), pbData: cast[ptr byte](addr inCopy[0]))
  var blobOut: DATA_BLOB
  if CryptUnprotectData(addr blobIn, nil, nil, nil, nil, CRYPTPROTECT_UI_FORBIDDEN, addr blobOut) != 0 and blobOut.pbData != nil:
    defer: discard LocalFree(blobOut.pbData)
    result = newString(int(blobOut.cbData))
    copyMem(addr result[0], blobOut.pbData, int(blobOut.cbData))

# ---- psapi ----
proc K32GetProcessMemoryInfo*(hProcess: HANDLE, ppsmemCounters: ptr PROCESS_MEMORY_COUNTERS, cb: DWORD): BOOL {.importc, stdcall, dynlib: "kernel32".}

# ---- user32 ----
proc RegisterClassExW*(lpwcx: ptr WNDCLASSEXW): ATOM {.importc, stdcall, dynlib: "user32".}
proc CreateWindowExW*(dwExStyle: DWORD, lpClassName: WideCString, lpWindowName: WideCString,
  dwStyle: DWORD, x, y, nWidth, nHeight: int32, hWndParent: HWND, hMenu: pointer,
  hInstance: HINSTANCE, lpParam: pointer): HWND {.importc, stdcall, dynlib: "user32".}
proc DestroyWindow*(hwnd: HWND): BOOL {.importc, stdcall, dynlib: "user32".}
proc IsZoomed*(hwnd: HWND): BOOL {.importc, stdcall, dynlib: "user32".}
proc IsIconic*(hwnd: HWND): BOOL {.importc, stdcall, dynlib: "user32".}
proc ClientToScreen*(hwnd: HWND, lpPoint: ptr POINT): BOOL {.importc, stdcall, dynlib: "user32".}
proc GetLastInputInfo*(plii: ptr LASTINPUTINFO): BOOL {.importc, stdcall, dynlib: "user32".}
proc GetTickCount*(): DWORD {.importc, stdcall, dynlib: "kernel32".}
proc SetFocus*(hwnd: HWND): HWND {.importc, stdcall, dynlib: "user32".}
proc DefWindowProcW*(hwnd: HWND, msg: UINT, wp: WPARAM, lp: LPARAM): LRESULT {.importc, stdcall, dynlib: "user32".}
proc ShowWindow*(hwnd: HWND, nCmdShow: int32): BOOL {.importc, stdcall, dynlib: "user32".}
proc SetWindowPos*(hwnd, hWndInsertAfter: HWND, x, y, cx, cy: int32, uFlags: UINT): BOOL {.importc, stdcall, dynlib: "user32".}
proc SetLayeredWindowAttributes*(hwnd: HWND, crKey: COLORREF, bAlpha: BYTE, dwFlags: DWORD): BOOL {.importc, stdcall, dynlib: "user32".}
proc GetWindowLongW*(hwnd: HWND, nIndex: int32): int32 {.importc, stdcall, dynlib: "user32".}
proc SetWindowLongW*(hwnd: HWND, nIndex: int32, dwNewLong: int32): int32 {.importc, stdcall, dynlib: "user32".}
proc InvalidateRect*(hwnd: HWND, lpRect: ptr RECT, bErase: BOOL): BOOL {.importc, stdcall, dynlib: "user32".}
proc UpdateWindow*(hwnd: HWND): BOOL {.importc, stdcall, dynlib: "user32".}
proc BeginPaint*(hwnd: HWND, lpPaint: ptr PAINTSTRUCT): HDC {.importc, stdcall, dynlib: "user32".}
proc EndPaint*(hwnd: HWND, lpPaint: ptr PAINTSTRUCT): BOOL {.importc, stdcall, dynlib: "user32".}
proc GetMessageW*(lpMsg: ptr MSG, hwnd: HWND, wMsgFilterMin, wMsgFilterMax: UINT): BOOL {.importc, stdcall, dynlib: "user32".}
proc PeekMessageW*(lpMsg: ptr MSG, hwnd: HWND, wMsgFilterMin, wMsgFilterMax, wRemoveMsg: UINT): BOOL {.importc, stdcall, dynlib: "user32".}
proc TranslateMessage*(lpMsg: ptr MSG): BOOL {.importc, stdcall, dynlib: "user32".}
proc DispatchMessageW*(lpMsg: ptr MSG): LRESULT {.importc, stdcall, dynlib: "user32".}
proc PostQuitMessage*(nExitCode: int32) {.importc, stdcall, dynlib: "user32".}
proc PostMessageW*(hwnd: HWND, msg: UINT, wp: WPARAM, lp: LPARAM): BOOL {.importc, stdcall, dynlib: "user32".}
proc SendMessageW*(hwnd: HWND, msg: UINT, wp: WPARAM, lp: LPARAM): LRESULT {.importc, stdcall, dynlib: "user32".}
proc ReleaseCapture*(): BOOL {.importc, stdcall, dynlib: "user32".}
proc SetTimer*(hwnd: HWND, nIDEvent: uint, uElapse: UINT, lpTimerFunc: pointer): uint {.importc, stdcall, dynlib: "user32".}
proc KillTimer*(hwnd: HWND, uIDEvent: uint): BOOL {.importc, stdcall, dynlib: "user32".}
proc GetClientRect*(hwnd: HWND, lpRect: ptr RECT): BOOL {.importc, stdcall, dynlib: "user32".}
proc GetWindowRect*(hwnd: HWND, lpRect: ptr RECT): BOOL {.importc, stdcall, dynlib: "user32".}
proc FillRect*(hdc: HDC, lprc: ptr RECT, hbr: HBRUSH): int32 {.importc, stdcall, dynlib: "user32".}
proc DrawTextW*(hdc: HDC, lpchText: WideCString, cchText: int32, lprc: ptr RECT, format: UINT): int32 {.importc, stdcall, dynlib: "user32".}
proc LoadCursorW*(hInstance: HINSTANCE, lpCursorName: pointer): HCURSOR {.importc, stdcall, dynlib: "user32".}
proc LoadIconW*(hInstance: HINSTANCE, lpIconName: pointer): HICON {.importc, stdcall, dynlib: "user32".}
proc CreatePopupMenu*(): HMENU {.importc, stdcall, dynlib: "user32".}
proc AppendMenuW*(hMenu: HMENU, uFlags: UINT, uIDNewItem: uint, lpNewItem: WideCString): BOOL {.importc, stdcall, dynlib: "user32".}
proc TrackPopupMenu*(hMenu: HMENU, uFlags: UINT, x, y, nReserved: int32, hWnd: HWND, prcRect: pointer): BOOL {.importc, stdcall, dynlib: "user32".}
proc DestroyMenu*(hMenu: HMENU): BOOL {.importc, stdcall, dynlib: "user32".}
proc SetForegroundWindow*(hWnd: HWND): BOOL {.importc, stdcall, dynlib: "user32".}
proc GetCursorPos*(lpPoint: ptr POINT): BOOL {.importc, stdcall, dynlib: "user32".}
proc GetForegroundWindow*(): HWND {.importc, stdcall, dynlib: "user32".}
proc GetWindowThreadProcessId*(hwnd: HWND, lpdwProcessId: ptr DWORD): DWORD {.importc, stdcall, dynlib: "user32".}
proc GetAsyncKeyState*(vKey: int32): int16 {.importc, stdcall, dynlib: "user32".}
proc SetWindowsHookExW*(idHook: int32, lpfn: HOOKPROC, hmod: HINSTANCE, dwThreadId: DWORD): HHOOK {.importc, stdcall, dynlib: "user32".}
proc UnhookWindowsHookEx*(hhk: HHOOK): BOOL {.importc, stdcall, dynlib: "user32".}
proc CallNextHookEx*(hhk: HHOOK, nCode: int32, wp: WPARAM, lp: LPARAM): LRESULT {.importc, stdcall, dynlib: "user32".}
proc SendInput*(cInputs: UINT, pInputs: ptr INPUT, cbSize: int32): UINT {.importc, stdcall, dynlib: "user32".}
proc OpenClipboard*(hWndNewOwner: HWND): BOOL {.importc, stdcall, dynlib: "user32".}
proc CloseClipboard*(): BOOL {.importc, stdcall, dynlib: "user32".}
proc EmptyClipboard*(): BOOL {.importc, stdcall, dynlib: "user32".}
proc GetClipboardData*(uFormat: UINT): HANDLE {.importc, stdcall, dynlib: "user32".}
proc SetClipboardData*(uFormat: UINT, hMem: HANDLE): HANDLE {.importc, stdcall, dynlib: "user32".}
proc GetSystemMetrics*(nIndex: int32): int32 {.importc, stdcall, dynlib: "user32".}
proc GetDC*(hWnd: HWND): HDC {.importc, stdcall, dynlib: "user32".}
proc ReleaseDC*(hWnd: HWND, hDC: HDC): int32 {.importc, stdcall, dynlib: "user32".}

# ---- gdi32 ----
proc CreateCompatibleDC*(hdc: HDC): HDC {.importc, stdcall, dynlib: "gdi32".}
proc DeleteDC*(hdc: HDC): BOOL {.importc, stdcall, dynlib: "gdi32".}
proc CreateCompatibleBitmap*(hdc: HDC, cx, cy: int32): HBITMAP {.importc, stdcall, dynlib: "gdi32".}
proc SelectObject*(hdc: HDC, h: HGDIOBJ): HGDIOBJ {.importc, stdcall, dynlib: "gdi32".}
proc DeleteObject*(ho: HGDIOBJ): BOOL {.importc, stdcall, dynlib: "gdi32".}
proc BitBlt*(hdc: HDC, x, y, cx, cy: int32, hdcSrc: HDC, x1, y1: int32, rop: DWORD): BOOL {.importc, stdcall, dynlib: "gdi32".}
proc GetDIBits*(hdc: HDC, hbm: HBITMAP, start, cLines: UINT, lpvBits: pointer, lpbmi: ptr BITMAPINFO, usage: UINT): int32 {.importc, stdcall, dynlib: "gdi32".}
proc CreateSolidBrush*(color: COLORREF): HBRUSH {.importc, stdcall, dynlib: "gdi32".}
proc CreatePen*(iStyle, cWidth: int32, color: COLORREF): HPEN {.importc, stdcall, dynlib: "gdi32".}
proc GetStockObject*(i: int32): HGDIOBJ {.importc, stdcall, dynlib: "gdi32".}
proc RoundRect*(hdc: HDC, left, top, right, bottom, width, height: int32): BOOL {.importc, stdcall, dynlib: "gdi32".}
proc Rectangle*(hdc: HDC, left, top, right, bottom: int32): BOOL {.importc, stdcall, dynlib: "gdi32".}
proc Ellipse*(hdc: HDC, left, top, right, bottom: int32): BOOL {.importc, stdcall, dynlib: "gdi32".}
proc MoveToEx*(hdc: HDC, x, y: int32, lppt: pointer): BOOL {.importc, stdcall, dynlib: "gdi32".}
proc LineTo*(hdc: HDC, x, y: int32): BOOL {.importc, stdcall, dynlib: "gdi32".}
proc SetBkMode*(hdc: HDC, mode: int32): int32 {.importc, stdcall, dynlib: "gdi32".}
proc SetTextColor*(hdc: HDC, color: COLORREF): COLORREF {.importc, stdcall, dynlib: "gdi32".}
proc CreateFontW*(cHeight, cWidth, cEscapement, cOrientation, cWeight: int32,
  bItalic, bUnderline, bStrikeOut, iCharSet, iOutPrecision, iClipPrecision,
  iQuality, iPitchAndFamily: DWORD, pszFaceName: WideCString): HFONT {.importc, stdcall, dynlib: "gdi32".}

# ---- winhttp ----
proc WinHttpOpen*(pszAgentW: WideCString, dwAccessType: DWORD, pszProxyW, pszProxyBypassW: WideCString, dwFlags: DWORD): HINTERNET {.importc, stdcall, dynlib: "winhttp".}
proc WinHttpConnect*(hSession: HINTERNET, pswzServerName: WideCString, nServerPort: WORD, dwReserved: DWORD): HINTERNET {.importc, stdcall, dynlib: "winhttp".}
proc WinHttpOpenRequest*(hConnect: HINTERNET, pwszVerb, pwszObjectName, pwszVersion, pwszReferrer: WideCString,
  ppwszAcceptTypes: pointer, dwFlags: DWORD): HINTERNET {.importc, stdcall, dynlib: "winhttp".}
proc WinHttpAddRequestHeaders*(hRequest: HINTERNET, lpszHeaders: WideCString, dwHeadersLength: DWORD, dwModifiers: DWORD): BOOL {.importc, stdcall, dynlib: "winhttp".}
proc WinHttpSendRequest*(hRequest: HINTERNET, lpszHeaders: WideCString, dwHeadersLength: DWORD,
  lpOptional: pointer, dwOptionalLength, dwTotalLength: DWORD, dwContext: uint): BOOL {.importc, stdcall, dynlib: "winhttp".}
proc WinHttpReceiveResponse*(hRequest: HINTERNET, lpReserved: pointer): BOOL {.importc, stdcall, dynlib: "winhttp".}
proc WinHttpQueryHeaders*(hRequest: HINTERNET, dwInfoLevel: DWORD, pwszName: WideCString,
  lpBuffer: pointer, lpdwBufferLength, lpdwIndex: ptr DWORD): BOOL {.importc, stdcall, dynlib: "winhttp".}
proc WinHttpQueryDataAvailable*(hRequest: HINTERNET, lpdwNumberOfBytesAvailable: ptr DWORD): BOOL {.importc, stdcall, dynlib: "winhttp".}
proc WinHttpReadData*(hRequest: HINTERNET, lpBuffer: pointer, dwNumberOfBytesToRead: DWORD, lpdwNumberOfBytesRead: ptr DWORD): BOOL {.importc, stdcall, dynlib: "winhttp".}
proc WinHttpCloseHandle*(hInternet: HINTERNET): BOOL {.importc, stdcall, dynlib: "winhttp".}
proc WinHttpSetTimeouts*(hInternet: HINTERNET, nResolveTimeout, nConnectTimeout, nSendTimeout, nReceiveTimeout: int32): BOOL {.importc, stdcall, dynlib: "winhttp".}
proc WinHttpSetOption*(hInternet: HINTERNET, dwOption: DWORD, lpBuffer: pointer, dwBufferLength: DWORD): BOOL {.importc, stdcall, dynlib: "winhttp".}
proc WinHttpWebSocketCompleteUpgrade*(hRequest: HINTERNET, pContext: uint): HINTERNET {.importc, stdcall, dynlib: "winhttp".}
proc WinHttpWebSocketSend*(hWebSocket: HINTERNET, eBufferType: int32, pvBuffer: pointer, dwBufferLength: DWORD): DWORD {.importc, stdcall, dynlib: "winhttp".}
proc WinHttpWebSocketReceive*(hWebSocket: HINTERNET, pvBuffer: pointer, dwBufferLength: DWORD, pdwBytesRead: ptr DWORD, peBufferType: ptr int32): DWORD {.importc, stdcall, dynlib: "winhttp".}
proc WinHttpWebSocketClose*(hWebSocket: HINTERNET, usStatus: WORD, pvReason: pointer, dwReasonLength: DWORD): DWORD {.importc, stdcall, dynlib: "winhttp".}

# ---- shell32 ----
proc ShellExecuteW*(hwnd: HWND, lpOperation, lpFile, lpParameters, lpDirectory: WideCString, nShowCmd: int32): HINSTANCE {.importc, stdcall, dynlib: "shell32".}
proc Shell_NotifyIconW*(dwMessage: DWORD, lpData: ptr NOTIFYICONDATAW): BOOL {.importc, stdcall, dynlib: "shell32".}
proc SHBrowseForFolderW*(lpbi: ptr BROWSEINFOW): pointer {.importc, stdcall, dynlib: "shell32".}
proc SHGetPathFromIDListW*(pidl: pointer, pszPath: pointer): BOOL {.importc, stdcall, dynlib: "shell32".}

proc openFolderDialog*(owner: HWND, title: string): string =
  var dispBuf = newSeq[uint16](512)
  var bi: BROWSEINFOW
  bi.hwndOwner = owner
  bi.pszDisplayName = addr dispBuf[0]
  bi.lpszTitle = newWideCString(title)
  bi.ulFlags = BIF_RETURNONLYFSDIRS or BIF_NEWDIALOGSTYLE
  let pidl = SHBrowseForFolderW(addr bi)
  if pidl != nil:
    defer: CoTaskMemFree(pidl)
    var pathBuf = newSeq[uint16](4096)
    if SHGetPathFromIDListW(pidl, addr pathBuf[0]) != 0:
      return $cast[WideCString](addr pathBuf[0])
  ""

proc getIdleSeconds*(): int =
  var lii: LASTINPUTINFO
  lii.cbSize = UINT(sizeof(LASTINPUTINFO))
  if GetLastInputInfo(addr lii) != 0:
    let nowT = GetTickCount()
    if nowT >= lii.dwTime:
      return int((nowT - lii.dwTime) div 1000'u32)
  0

proc getForegroundClientRect*(): tuple[ok: bool, x, y, w, h: int32] =
  let fg = GetForegroundWindow()
  if fg == nil: return (false, 0'i32, 0'i32, 0'i32, 0'i32)
  var cr: RECT
  if GetClientRect(fg, addr cr) == 0: return (false, 0'i32, 0'i32, 0'i32, 0'i32)
  var pt = POINT(x: cr.left, y: cr.top)
  if ClientToScreen(fg, addr pt) == 0: return (false, 0'i32, 0'i32, 0'i32, 0'i32)
  (true, pt.x, pt.y, cr.right - cr.left, cr.bottom - cr.top)

# ---- comdlg32 ----
proc GetOpenFileNameW*(lpofn: ptr OPENFILENAMEW): BOOL {.importc, stdcall, dynlib: "comdlg32".}

proc openFileDialog*(owner: HWND, title: string, filters: openArray[(string, string)]): string =
  ## Opens native Win32 Open File dialog and returns selected UTF-8 path (or "" if canceled).
  var filterW: seq[uint16]
  for f in filters:
    let lbl = newWideCString(f[0])
    var i = 0
    while uint16(lbl[i]) != 0'u16:
      filterW.add(uint16(lbl[i]))
      inc i
    filterW.add(0'u16)
    let pat = newWideCString(f[1])
    i = 0
    while uint16(pat[i]) != 0'u16:
      filterW.add(uint16(pat[i]))
      inc i
    filterW.add(0'u16)
  filterW.add(0'u16)

  var fileBuf = newSeq[uint16](4096)
  var ofn: OPENFILENAMEW
  ofn.lStructSize = DWORD(sizeof(OPENFILENAMEW))
  ofn.hwndOwner = owner
  ofn.lpstrFilter = if filterW.len > 0: addr filterW[0] else: nil
  ofn.nFilterIndex = 1
  ofn.lpstrFile = addr fileBuf[0]
  ofn.nMaxFile = DWORD(fileBuf.len)
  ofn.lpstrTitle = newWideCString(title)
  ofn.Flags = OFN_PATHMUSTEXIST or OFN_FILEMUSTEXIST or OFN_NOCHANGEDIR

  if GetOpenFileNameW(addr ofn) != 0:
    return $cast[WideCString](addr fileBuf[0])
  ""

# ---- Helpers ----

func rgb*(r, g, b: uint8): COLORREF {.inline.} =
  COLORREF(uint32(r) or (uint32(g) shl 8) or (uint32(b) shl 16))

proc getWorkingSetMB*(): float =
  var pmc: PROCESS_MEMORY_COUNTERS
  pmc.cb = DWORD(sizeof(pmc))
  if K32GetProcessMemoryInfo(GetCurrentProcess(), addr pmc, pmc.cb) != 0:
    return float(pmc.WorkingSetSize) / (1024.0 * 1024.0)
  0.0

proc getForegroundExeName*(): string =
  let fg = GetForegroundWindow()
  if fg == nil: return ""
  var pid: DWORD = 0
  discard GetWindowThreadProcessId(fg, addr pid)
  if pid == 0: return ""
  let hp = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid)
  if hp == nil: return ""
  defer: discard CloseHandle(hp)
  var buf = newSeq[uint16](512)
  var sz: DWORD = DWORD(buf.len)
  if QueryFullProcessImageNameW(hp, 0, addr buf[0], addr sz) != 0 and sz > 0:
    let full = $cast[WideCString](addr buf[0])
    return extractFilename(full).toLowerAscii()
  ""

type
  SetDpiAwarenessContextFn = proc(ctx: pointer): BOOL {.stdcall.}

proc enablePerMonitorDpiAwareness*(): bool =
  ## Habilita Per-Monitor V2 DPI Awareness (-4) dinamicamente em user32.dll (fallback seguro).
  let user32 = GetModuleHandleW(newWideCString("user32.dll"))
  if user32 == nil: return false
  let procAddr = GetProcAddress(user32, "SetProcessDpiAwarenessContext")
  if procAddr != nil:
    let fn = cast[SetDpiAwarenessContextFn](procAddr)
    if fn(cast[pointer](-4)) != 0:
      return true
  let threadAddr = GetProcAddress(user32, "SetThreadDpiAwarenessContext")
  if threadAddr != nil:
    let fn = cast[SetDpiAwarenessContextFn](threadAddr)
    return fn(cast[pointer](-4)) != 0
  false

proc captureScreenRectBgra*(x, y, w, h: int32): seq[uint8] =
  ## Captura região da tela em BGRA top-down via BitBlt + GetDIBits (0% GPU, cleanup determinístico).
  if w <= 0 or h <= 0 or w > 7680 or h > 4320:
    return @[]
  let screenDc = GetDC(nil)
  if screenDc == nil:
    return @[]
  defer: discard ReleaseDC(nil, screenDc)
  let memDc = CreateCompatibleDC(screenDc)
  if memDc == nil:
    return @[]
  defer: discard DeleteDC(memDc)
  let bmp = CreateCompatibleBitmap(screenDc, w, h)
  if bmp == nil:
    return @[]
  defer: discard DeleteObject(bmp)
  let oldObj = SelectObject(memDc, bmp)
  defer: discard SelectObject(memDc, oldObj)
  if BitBlt(memDc, 0, 0, w, h, screenDc, x, y, SRCCOPY) == 0:
    return @[]
  var bi: BITMAPINFO
  bi.bmiHeader.biSize = DWORD(sizeof(BITMAPINFOHEADER))
  bi.bmiHeader.biWidth = w
  bi.bmiHeader.biHeight = -h # top-down
  bi.bmiHeader.biPlanes = 1'u16
  bi.bmiHeader.biBitCount = 32'u16
  bi.bmiHeader.biCompression = BI_RGB
  result = newSeq[uint8](int(w) * int(h) * 4)
  if GetDIBits(memDc, bmp, 0'u32, UINT(h), addr result[0], addr bi, DIB_RGB_COLORS) == 0:
    return @[]

proc isPoe2Focused*(): bool =
  let exe = getForegroundExeName()
  exe in [
    "pathofexile.exe", "pathofexile_x64.exe",
    "pathofexilesteam.exe", "pathofexile_x64steam.exe",
    "pathofexile_kg.exe", "pathofexile_x64_kg.exe",
    "pathofexile2.exe", "pathofexile2_x64.exe"
  ]

proc isKeyDown*(vk: int32): bool {.inline.} =
  (GetAsyncKeyState(vk) and 0x8000'i16) != 0

proc getClipboardUtf8*(): string =
  if OpenClipboard(nil) == 0:
    return ""
  defer: discard CloseClipboard()
  let h = GetClipboardData(CF_UNICODETEXT)
  if h == nil:
    return ""
  let p = GlobalLock(h)
  if p == nil:
    return ""
  defer: discard GlobalUnlock(h)
  result = $cast[WideCString](p)

proc setClipboardUtf8*(text: string): bool =
  let w = newWideCString(text)
  let bytesLen = (w.len + 1) * 2
  if OpenClipboard(nil) == 0:
    return false
  defer: discard CloseClipboard()
  discard EmptyClipboard()
  let hMem = GlobalAlloc(GMEM_MOVEABLE, uint(bytesLen))
  if hMem == nil:
    return false
  let p = GlobalLock(hMem)
  if p == nil:
    discard GlobalFree(hMem)
    return false
  copyMem(p, addr w[0], bytesLen)
  discard GlobalUnlock(hMem)
  if SetClipboardData(CF_UNICODETEXT, hMem) == nil:
    discard GlobalFree(hMem)
    return false
  true

proc sendKeyCombo*(mods: openArray[WORD], key: WORD) =
  var inputs: seq[INPUT]
  for m in mods:
    var inp: INPUT
    inp.kind = INPUT_KEYBOARD
    inp.u.ki.wVk = m
    inputs.add(inp)
  block:
    var inp: INPUT
    inp.kind = INPUT_KEYBOARD
    inp.u.ki.wVk = key
    inputs.add(inp)
  block:
    var inp: INPUT
    inp.kind = INPUT_KEYBOARD
    inp.u.ki.wVk = key
    inp.u.ki.dwFlags = KEYEVENTF_KEYUP
    inputs.add(inp)
  for i in countdown(mods.len - 1, 0):
    var inp: INPUT
    inp.kind = INPUT_KEYBOARD
    inp.u.ki.wVk = mods[i]
    inp.u.ki.dwFlags = KEYEVENTF_KEYUP
    inputs.add(inp)
  if inputs.len > 0:
    discard SendInput(UINT(inputs.len), addr inputs[0], int32(sizeof(INPUT)))

proc sendCtrlC*() =
  sendKeyCombo([WORD(VK_CONTROL)], WORD(VK_C))

proc sendCtrlFAndPaste*(text: string): bool =
  if not setClipboardUtf8(text):
    return false
  sendKeyCombo([WORD(VK_CONTROL)], WORD(VK_F))
  Sleep(25)
  sendKeyCombo([WORD(VK_CONTROL)], WORD(VK_V))
  true

proc sendChatLine*(text: string): bool =
  if not setClipboardUtf8(text):
    return false
  sendKeyCombo([], WORD(VK_RETURN))
  Sleep(25)
  sendKeyCombo([WORD(VK_CONTROL)], WORD(VK_V))
  Sleep(20)
  sendKeyCombo([], WORD(VK_RETURN))
  true

proc setClickThrough*(hwnd: HWND, enabled: bool) =
  var ex = GetWindowLongW(hwnd, GWL_EXSTYLE)
  if enabled:
    ex = ex or int32(WS_EX_TRANSPARENT) or int32(WS_EX_NOACTIVATE)
  else:
    ex = ex and (not int32(WS_EX_TRANSPARENT))
  discard SetWindowLongW(hwnd, GWL_EXSTYLE, ex)

proc fillSolidRect*(hdc: HDC, r: RECT, color: COLORREF) =
  let br = CreateSolidBrush(color)
  defer: discard DeleteObject(br)
  var rr = r
  discard FillRect(hdc, addr rr, br)

proc drawFramedBox*(hdc: HDC, r: RECT, bg, border: COLORREF, radius = 8'i32) =
  let br = CreateSolidBrush(bg)
  let pen = CreatePen(PS_SOLID, 1, border)
  let oldBr = SelectObject(hdc, br)
  let oldPen = SelectObject(hdc, pen)
  defer:
    discard SelectObject(hdc, oldBr)
    discard SelectObject(hdc, oldPen)
    discard DeleteObject(br)
    discard DeleteObject(pen)
  if radius > 0:
    discard RoundRect(hdc, r.left, r.top, r.right, r.bottom, radius, radius)
  else:
    discard Rectangle(hdc, r.left, r.top, r.right, r.bottom)

proc drawText*(hdc: HDC, text: string, r: RECT, color: COLORREF, font: HFONT,
               flags: UINT = DT_LEFT or DT_WORDBREAK or DT_NOPREFIX) =
  let oldFont = SelectObject(hdc, font)
  let oldColor = SetTextColor(hdc, color)
  let oldBk = SetBkMode(hdc, TRANSPARENT_BK)
  defer:
    discard SelectObject(hdc, oldFont)
    discard SetTextColor(hdc, oldColor)
    discard SetBkMode(hdc, oldBk)
  var rr = r
  let w = newWideCString(text)
  discard DrawTextW(hdc, w, -1, addr rr, flags)

type
  HttpResponse* = object
    statusCode*: int
    headersRaw*: string
    body*: string
    error*: string

proc getEdgeWebViewUserAgent*(): string =
  let root = r"C:\Program Files (x86)\Microsoft\EdgeWebView\Application"
  var best = ""
  if dirExists(root):
    for kind, path in walkDir(root):
      if kind == pcDir:
        let nm = extractFilename(path)
        if nm.len > 0 and nm[0] in {'0'..'9'} and nm > best:
          best = nm
  if best.len == 0: best = "131.0.0.0"
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" & best & " Safari/537.36 Edg/" & best

proc httpRequest*(httpMethod, host, pathAndQuery: string,
                  extraHeaders = "", body = "",
                  timeoutMs = 12000'i32, useTls = true): HttpResponse =
  let hSession = WinHttpOpen(newWideCString(getEdgeWebViewUserAgent()),
                             WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, nil, nil, 0)
  if hSession == nil:
    result.error = "WinHttpOpen failed: " & $GetLastError()
    return
  defer: discard WinHttpCloseHandle(hSession)

  discard WinHttpSetTimeouts(hSession, timeoutMs, timeoutMs, timeoutMs, timeoutMs)

  let port: WORD = if useTls: 443'u16 else: 80'u16
  let hConnect = WinHttpConnect(hSession, newWideCString(host), port, 0)
  if hConnect == nil:
    result.error = "WinHttpConnect failed: " & $GetLastError()
    return
  defer: discard WinHttpCloseHandle(hConnect)

  let flags = if useTls: WINHTTP_FLAG_SECURE else: 0'u32
  let hReq = WinHttpOpenRequest(hConnect, newWideCString(httpMethod),
                                newWideCString(pathAndQuery), nil, nil, nil, flags)
  if hReq == nil:
    result.error = "WinHttpOpenRequest failed: " & $GetLastError()
    return
  defer: discard WinHttpCloseHandle(hReq)

  if extraHeaders.len > 0:
    discard WinHttpAddRequestHeaders(hReq, newWideCString(extraHeaders),
                                     DWORD(extraHeaders.len),
                                     WINHTTP_ADDREQ_FLAG_ADD or WINHTTP_ADDREQ_FLAG_REPLACE)

  var optPtr: pointer = nil
  var optLen: DWORD = 0
  var bodyCopy = body
  if bodyCopy.len > 0:
    optPtr = addr bodyCopy[0]
    optLen = DWORD(bodyCopy.len)

  if WinHttpSendRequest(hReq, nil, 0, optPtr, optLen, optLen, 0) == 0:
    result.error = "WinHttpSendRequest failed: " & $GetLastError()
    return

  if WinHttpReceiveResponse(hReq, nil) == 0:
    result.error = "WinHttpReceiveResponse failed: " & $GetLastError()
    return

  var status: DWORD = 0
  var statusSize: DWORD = DWORD(sizeof(status))
  discard WinHttpQueryHeaders(hReq, WINHTTP_QUERY_STATUS_CODE or WINHTTP_QUERY_FLAG_NUMBER,
                              nil, addr status, addr statusSize, nil)
  result.statusCode = int(status)

  var hdrBytes: DWORD = 0
  discard WinHttpQueryHeaders(hReq, WINHTTP_QUERY_RAW_HEADERS_CRLF, nil, nil, addr hdrBytes, nil)
  if hdrBytes > 0:
    var wbuf = newSeq[uint16](hdrBytes div 2 + 2)
    if WinHttpQueryHeaders(hReq, WINHTTP_QUERY_RAW_HEADERS_CRLF, nil, addr wbuf[0], addr hdrBytes, nil) != 0:
      result.headersRaw = $cast[WideCString](addr wbuf[0])

  var outBody = newStringOfCap(4096)
  while true:
    var avail: DWORD = 0
    if WinHttpQueryDataAvailable(hReq, addr avail) == 0 or avail == 0:
      break
    var chunk = newString(avail)
    var readBytes: DWORD = 0
    if WinHttpReadData(hReq, addr chunk[0], avail, addr readBytes) == 0 or readBytes == 0:
      break
    chunk.setLen(int(readBytes))
    outBody.add(chunk)
  result.body = move(outBody)
