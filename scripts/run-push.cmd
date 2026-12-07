@echo off
rem Hybrid mode, local side: git pull drafts written by the cloud, push them to the WeChat draft box, git push results back.
rem No claude call here. Credentials: %USERPROFILE%\.wechat-mp\wechat-mp.env (never committed).
chcp 65001 >nul
cd /d "%~dp0.."
if not exist logs mkdir logs
if exist "%USERPROFILE%\.wechat-mp\wechat-mp.env" set "WECHAT_MP_ENV=%USERPROFILE%\.wechat-mp\wechat-mp.env"
echo ===== %date% %time% push start ===== >> logs\push.log
git pull --rebase --autostash >> logs\push.log 2>&1
node scripts\push-outbox.js >> logs\push.log 2>&1
git add -A outbox articles data >> logs\push.log 2>&1
git commit -m "local push results" >> logs\push.log 2>&1
git pull --rebase --autostash >> logs\push.log 2>&1
git push >> logs\push.log 2>&1
echo ===== %date% %time% push end ===== >> logs\push.log
