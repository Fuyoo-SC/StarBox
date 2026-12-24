' StarBox bridge launcher (hidden).
' Called by start-mfd.bat: starts the bridge with NO console window and NO taskbar button,
' writing its output to app\bridge.log.
' Usage: wscript //nologo bridge-hidden.vbs "<node.exe>" "<app dir>" "<log file>"
Option Explicit
Dim sh, fso, nodeExe, appDir, logFile, cmd
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
nodeExe = WScript.Arguments(0)
appDir  = WScript.Arguments(1)
logFile = WScript.Arguments(2)

sh.CurrentDirectory = appDir
On Error Resume Next
If fso.FileExists(logFile) Then fso.DeleteFile logFile, True
On Error GoTo 0

' window style 0 = hidden; False = do not wait, return immediately
cmd = "cmd.exe /c " & Chr(34) & Chr(34) & nodeExe & Chr(34) & " server.js 1>" & Chr(34) & logFile & Chr(34) & " 2>&1" & Chr(34)
sh.Run cmd, 0, False
