@echo off
setlocal
cd /d "%~dp0"
set "ZHISHI_SYNC_HOME=%~dp0"
powershell.exe -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $root=$env:ZHISHI_SYNC_HOME; $exe=Join-Path $env:LOCALAPPDATA 'Programs\Python\Python312\pythonw.exe'; $app=Join-Path $root 'sync.py'; if(!(Test-Path -LiteralPath $app) -or !(Test-Path -LiteralPath $exe) -or !(Test-Path -LiteralPath (Join-Path $root 'device.bin'))){throw 'Missing program or enrollment'}; $target=Join-Path ([Environment]::GetFolderPath('Startup')) 'ZhishiExcelSync.lnk';$ws=New-Object -ComObject WScript.Shell;$link=$ws.CreateShortcut($target);$arg=[char]34+$app+[char]34+' watch';if((Test-Path -LiteralPath $target) -and ($link.TargetPath -ne $exe -or $link.Arguments -ne $arg)){throw 'Startup name already used'};$link.TargetPath=$exe;$link.Arguments=$arg;$link.WorkingDirectory=$root;$link.Description='Sync desktop timetable to www.daofazuoye.cn';$link.Save();if(!(Test-Path -LiteralPath $target)){throw 'Could not install shortcut'};Start-Process -FilePath $exe -ArgumentList $arg -WorkingDirectory $root -WindowStyle Hidden;Write-Host 'Zhishi Excel sync starts automatically at sign-in.'"
if errorlevel 1 pause
endlocal
