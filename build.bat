@echo off
rem Файл в UTF-8; консоль по умолчанию CP866 — переключает в 65001,
rem иначе русский текст в echo отображается кракозябрами.
chcp 65001 >nul
rem build.bat — сборка проекта QUEST портативным тулчейном из toolchain\.
rem Использование:
rem   build.bat          — собрать всё (configure + build)
rem   build.bat test     — собрать и запустить тесты (CTest)
rem   build.bat clean    — удалить каталог build\
setlocal
set "ROOT=%~dp0"
set "PATH=%ROOT%toolchain\mingw64\bin;%ROOT%toolchain\cmake\bin;%PATH%"

if /i "%~1"=="clean" (
    if exist "%ROOT%build" rmdir /s /q "%ROOT%build"
    echo Папка build\ удалена.
    exit /b 0
)

cmake -S "%ROOT%." -B "%ROOT%build" -G "Ninja" -DCMAKE_BUILD_TYPE=Release
if errorlevel 1 exit /b 1

cmake --build "%ROOT%build"
if errorlevel 1 exit /b 1

if /i "%~1"=="test" (
    ctest --test-dir "%ROOT%build" --output-on-failure
    if errorlevel 1 exit /b 1
)
exit /b 0