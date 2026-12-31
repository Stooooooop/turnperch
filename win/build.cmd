@echo off
setlocal
pushd "%~dp0.." || exit /b 1
set "CSC=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist "%CSC%" set "CSC=%SystemRoot%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
if not exist "%CSC%" (
  echo The .NET Framework 4.x C# compiler is missing.
  goto :failed
)
set "ICON="
if exist win\TurnPerch.ico set "ICON=/win32icon:win\TurnPerch.ico"
"%CSC%" /nologo /codepage:65001 /optimize+ /target:winexe /platform:anycpu /out:TurnPerch.exe %ICON% /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll win\TurnPerch.cs win\Wire.cs win\Sources.cs
if errorlevel 1 goto :failed
if /i "%~1"=="--smoke" (
  start "" /wait "%CD%\TurnPerch.exe" --smoke
  if errorlevel 1 goto :failed
  echo Windows demo smoke test passed.
)
popd
exit /b 0
:failed
popd
exit /b 1
