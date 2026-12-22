' StarBox bridge tray launcher (hidden).
' Called by start-mfd.bat after the pairing window is hidden: starts tools\bridge-tray.ps1
' with NO console window and NO taskbar button. The tray icon lives in the "show hidden icons"
' overflow menu; right-click it to view the pairing code or stop the bridge.
' Usage: wscript //nologo tray-hidden.vbs "<root dir>" "<node.exe>"
Option Explicit
Dim sh, root, nodeExe, ps1, cmd
Set sh = CreateObject("WScript.Shell")
root = WScript.Arguments(0)
nodeExe = ""
If WScript.Arguments.Count > 1 Then nodeExe = WScript.Arguments(1)
If Right(root, 1) <> "\" Then root = root & "\"
ps1 = root & "tools\bridge-tray.ps1"
cmd = "powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File " & Chr(34) & ps1 & Chr(34) & " " & Chr(34) & root & Chr(34) & " " & Chr(34) & nodeExe & Chr(34)
sh.Run cmd, 0, False