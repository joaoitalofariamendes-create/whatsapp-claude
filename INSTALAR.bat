@echo off
rem Dois cliques: instala ou atualiza. Pode rodar de novo quando quiser.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0instalar.ps1"
pause
