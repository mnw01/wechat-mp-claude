@echo off
rem Hybrid mode, local side: fetch GitHub Trending candidates (cloud sessions cannot reach github.com/trending).
rem Output: data\candidates-YYYY-MM-DD.json (Beijing date), synced to the cloud via Google Drive.
chcp 65001 >nul
cd /d "%~dp0.."
if not exist logs mkdir logs
echo ===== %date% %time% fetch start ===== >> logs\fetch.log
node scripts\fetch-trending.js --out=data\candidates-latest.json >> logs\fetch.log 2>&1
echo ===== %date% %time% fetch end ===== >> logs\fetch.log
