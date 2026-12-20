@echo off
rem Файл в UTF-8; консоль по умолчанию CP866 — переключает в 65001,
rem иначе русский текст в echo отображается кракозябрами.
chcp 65001 >nul
rem build_web.bat — сборка браузерной (WASM) версии игры QUEST VM.
rem Использование:
rem   build_web.bat — сгенерировать заголовок образа (web\gen_image.js)
rem                    и скомпилировать ВМ с браузерным ядром в web\game_web.js
rem Результат: web\game_web.js (WASM встроен внутрь благодаря SINGLE_FILE).
rem Дальше откройте web\quest.html в браузере — игра запустится офлайн.
setlocal
pushd "%~dp0.."
set "ROOT=%CD%\"

rem 1) Среда Emscripten из toolchain\emsdk (emcc и node).
call "%ROOT%toolchain\emsdk\emsdk_env.bat" >nul
if errorlevel 1 (
    echo build_web.bat: не удалось настроить окружение emsdk.
    exit /b 1
)

rem 2) Встраиваем образ игры: game.qbc -> src\vm\game_image.h.
rem    Байт-код берётся из того же файла, что и консольная версия.
node "%ROOT%web\gen_image.js"
if errorlevel 1 (
    echo build_web.bat: не удалось сгенерировать game_image.h.
    exit /b 1
)

rem 3) Компилируем ВМ в WASM. Файлы vm.c и qstr.c — общие с консольной
rem    сборкой; host_wasm.c и runner_wasm.c — браузерно-специфичные.
rem    ASYNCIFY нужен, чтобы ввод из поля браузера не блокировал ВМ.
rem    EXIT_RUNTIME нужен, чтобы exit() игры (победа, гибель от дракона)
rem    дошёл до onExit в JS — иначе страница не узнает об окончании сессии.
rem    SINGLE_FILE встраивает .wasm прямо в game_web.js: браузеры блокируют
rem    загрузку .wasm через fetch/XHR при открытии страницы с диска (file://),
rem    поэтому без SINGLE_FILE quest.html при двойном клике не запустился бы.
emcc "%ROOT%src\vm\vm.c" "%ROOT%src\core\qstr.c" "%ROOT%src\core\host_wasm.c" "%ROOT%src\vm\runner_wasm.c" ^
    -I"%ROOT%src\vm" -I"%ROOT%src\core" ^
    -Os ^
    -sASYNCIFY=1 ^
    -sMODULARIZE=1 ^
    -sEXPORT_NAME=QuestModule ^
    -sEXIT_RUNTIME ^
    -sSINGLE_FILE=1 ^
    -o "%ROOT%web\game_web.js"
if errorlevel 1 (
    echo build_web.bat: ошибка компиляции.
    exit /b 1
)

echo.
echo build_web.bat: готово — web\game_web.js (WASM встроен внутрь).
echo Откройте web\quest.html в браузере, чтобы поиграть.
exit /b 0