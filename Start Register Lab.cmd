@echo off
setlocal
cd /d "%~dp0"
title Flight Points Register Lab
echo Opening Register Lab on this PC. Training only starts when you choose Start training.
node --import tsx scripts/register-studio.mjs
if errorlevel 1 pause
