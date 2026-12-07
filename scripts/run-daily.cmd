@echo off
rem Daily GitHub Trending run for Windows Task Scheduler.
rem Path-independent: works from the project root via %~dp0, so the Chinese folder name never goes into schtasks.
chcp 65001 >nul
cd /d "%~dp0.."
if not exist logs mkdir logs
echo ===== %date% %time% start ===== >> logs\daily.log
"%USERPROFILE%\.local\bin\claude.exe" -p "/wechat-daily" --allowedTools "Bash(node *) Read Write Edit Glob Grep" >> logs\daily.log 2>&1
echo ===== %date% %time% end (exit %errorlevel%) ===== >> logs\daily.log
