@echo off
rem Hybrid mode, local side: git pull drafts written by the cloud, push them to the WeChat draft box,
rem then grab new photos from your own X likes (for tomorrow's photo card), git push everything back.
rem No claude call here. Credentials: %USERPROFILE%\.wechat-mp\wechat-mp.env (never committed).
rem X login lives in %USERPROFILE%\.wechat-mp\x-profile (first time: node scripts\fetch-x-likes.js --login).
chcp 65001 >nul
cd /d "%~dp0.."
if not exist logs mkdir logs
if exist "%USERPROFILE%\.wechat-mp\wechat-mp.env" set "WECHAT_MP_ENV=%USERPROFILE%\.wechat-mp\wechat-mp.env"
echo ===== %date% %time% push start ===== >> logs\push.log
git pull --rebase --autostash >> logs\push.log 2>&1
node scripts\push-outbox.js >> logs\push.log 2>&1
echo ===== %date% %time% x likes start ===== >> logs\push.log
node scripts\fetch-x-likes.js > logs\x-likes-last.json 2>> logs\push.log
type logs\x-likes-last.json >> logs\push.log
findstr /c:"\"ok\":true" logs\x-likes-last.json >nul || node -e "const fs=require('fs');const d=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});fs.mkdirSync('data',{recursive:true});fs.writeFileSync('data/x-likes-failed-'+d+'.txt',fs.readFileSync('logs/x-likes-last.json','utf8'))" >> logs\push.log 2>&1
git add -A outbox articles data inbox >> logs\push.log 2>&1
git commit -m "local push results" >> logs\push.log 2>&1
git pull --rebase --autostash >> logs\push.log 2>&1
git push >> logs\push.log 2>&1
echo ===== %date% %time% push end ===== >> logs\push.log
