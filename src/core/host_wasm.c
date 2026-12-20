/* host_wasm.c — платформенное ядро QUEST для браузера (WASM/Emscripten).
 *
 * Тот же интерфейс qhost_t, что и у host_win32.c, но ввод-вывод идёт
 * через страницу-терминал:
 *   - печать  -> stdout (перенаправлен в терминал HTML-страницы);
 *   - ввод    -> строка из поля ввода, доставляется опросом JS-буфера
 *                (window.__questInputLine); ожидание ввода реализовано
 *                через emscripten_sleep() (ASYNCIFY): виртуальная
 *                машина приостанавливается и не блокирует вкладку;
 *   - random  -> JS Math.random();
 *   - exit    -> flush + exit() (страница остаётся открыта).
 *
 * Динамическая память не используется — как и в остальных ядрах.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <emscripten.h>

#include "host.h"

/* Сигнализировать странице, что ВМ ждёт ввода (подсветить поле). */
static void wasm_wait_hint(void)
{
    EM_ASM({ if (window.__questOnWait) window.__questOnWait(); });
}

/* Есть ли в JS-буфере готовая строка ввода? Возвращает её длину,
 * либо -1, если буфер пуст (страница ещё не дала команду). */
static int wasm_poll_len(void)
{
    return EM_ASM_INT({
        var s = window.__questInputLine;
        return (s === undefined || s === null) ? -1 : s.length;
    });
}

/* Байт с индексом i из готовой строки ввода (или -1).
 * Аргумент EM_ASM доступен в JS как $0 (имена C-переменных не видны). */
static int wasm_poll_byte(int i)
{
    return EM_ASM_INT({
        var s = window.__questInputLine;
        return (s === undefined || s === null) ? -1 : s.charCodeAt($0) & 0xFF;
    }, i);
}

/* Очистить JS-буфер после приёма строки. */
static void wasm_consume(void)
{
    EM_ASM({ window.__questInputLine = null; });
}

/* Вывод строки длиной len (без обязательного '\0'). */
static void wasm_print_str(const char *s, uint16_t len)
{
    if (s != NULL && len > 0)
        fwrite(s, 1, len, stdout);
    fflush(stdout);
}

/* Вывод целого числа в десятичном виде. */
static void wasm_print_int(int32_t v)
{
    printf("%ld", (long)v);
    fflush(stdout);
}

/* Чтение строки из поля ввода страницы. Возвращает число символов
 * без завершающего перевода строки. Ожидание команды — через
 * emscripten_sleep(): ВМ «засыпает», вкладка остаётся отзывчивой.
 * Строки длиннее maxlen-1 символов обрезаются. */
static int wasm_read_line(char *buf, int maxlen)
{
    int n, i;

    if (buf == NULL || maxlen <= 0)
        return -1;
    buf[0] = '\0';

    wasm_wait_hint();
    while ((n = wasm_poll_len()) < 0)
        emscripten_sleep(10); /* 10 мс — период опроса поля ввода */

    if (n > maxlen - 1)
        n = maxlen - 1; /* обрезка длинных строк */
    for (i = 0; i < n; i++)
        buf[i] = (char)wasm_poll_byte(i);
    buf[n] = '\0';

    wasm_consume();
    return n;
}

/* Случайное число 0..n-1 (n > 0). */
static int32_t wasm_random(int32_t n)
{
    if (n <= 0)
        return 0;
    return EM_ASM_INT({
        return Math.floor(Math.random() * $0);
    }, n);
}

/* Завершение игры. В браузере exit() не закрывает вкладку: страница
 * с итогом сессии остаётся открыта (onExit в quest.html — no-op). */
static void wasm_exit(int32_t code)
{
    fflush(stdout);
    exit((int)code);
}

/* Единственный экземпляр ядра: все функции — статические. */
static qhost_t host_impl = {
    wasm_print_str,
    wasm_print_int,
    wasm_read_line,
    wasm_random,
    wasm_exit
};

qhost_t *host_wasm(void)
{
    return &host_impl;
}