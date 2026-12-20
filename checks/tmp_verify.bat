@echo off
rem Файл в UTF-8; консоль по умолчанию CP866 — переключает в 65001,
rem иначе русский текст в echo отображается кракозябрами.
chcp 65001 >nul
rem checks\tmp_verify.bat — прогон всех сценариев через qvm с проверкой кода возврата.
rem Пути строятся от расположения этого файла, запускать можно из любого каталога.
setlocal
set "ROOT=%~dp0.."
set "QVM=%ROOT%\build\qvm.exe"
set "GAME=%ROOT%\game.qbc"
set "OUT=%~dp0tmp_verify_out.txt"
set "fail=0"

call :run "полная победа"      "%~dp0tmp_win.txt"      0
call :run "смерть от дракона"  "%~dp0tmp_gameover.txt" 1
call :run "тёмная комната"     "%~dp0tmp_dark.txt"     0
call :run "стресс-тест"        "%~dp0tmp_stress.txt"   0
call :run "EOF на 2-й команде" "%~dp0tmp_eof.txt"      0

echo ----------------------------------------
if %fail%==0 (echo ВСЕ ТЕСТЫ ПРОЙДЕНЫ) else (echo ЕСТЬ ПАДЕНИЯ: %fail%)
exit /b %fail%

:run
set "name=%~1"
set "infile=%~2"
set "expect=%~3"
%QVM% %GAME% < %infile% > %OUT% 2>&1
set "rc=%ERRORLEVEL%"
if "%rc%"=="%expect%" (echo OK    [%name%] rc=%rc%) else (echo FAIL  [%name%] rc=%rc%, ожидался %expect% & set /a fail+=1)
del %OUT% >nul 2>&1
exit /b 0