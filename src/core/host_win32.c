/* host_win32.c — платформенное ядро QUEST для Windows (консоль).
 *
 * Реализация qhost_t через стандартный ввод-вывод (stdio): печать,
 * чтение строки, rand() и exit(). Динамическая память не используется.
 * Порт на другие платформы (posix/wasm/6502) предоставляет свой
 * qhost_t с тем же интерфейсом.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "host.h"

/* Вывод строки длиной len (без обязательного '\0'). */
static void win32_print_str(const char *s, uint16_t len)
{
    if (s != NULL && len > 0)
        fwrite(s, 1, len, stdout);
    fflush(stdout);
}

/* Вывод целого числа в десятичном виде. */
static void win32_print_int(int32_t v)
{
    printf("%ld", (long)v);
    fflush(stdout);
}

/* Чтение строки из stdin. Возвращает число символов без завершающего
 * перевода строки, либо -1 при EOF. Строки длиннее maxlen-1 символов
 * обрезаются, а остаток вычитывается, чтобы не исказить следующий ввод. */
static int win32_read_line(char *buf, int maxlen)
{
    int n;

    if (buf == NULL || maxlen <= 0)
        return -1;
    buf[0] = '\0';
    if (fgets(buf, maxlen, stdin) == NULL)
        return -1; /* EOF: игрок закрыл ввод */

    n = (int)strlen(buf);
    while (n > 0 && (buf[n - 1] == '\n' || buf[n - 1] == '\r'))
        buf[--n] = '\0';

    /* Если строка была обрезана, выбрасываем её хвост до конца строки. */
    if (n == maxlen - 1) {
        int c;
        while ((c = getchar()) != EOF && c != '\n')
            ;
    }
    return n;
}

/* Случайное число 0..n-1 (n > 0). Сид — один раз при первом вызове. */
static int32_t win32_random(int32_t n)
{
    static int seeded = 0;

    if (!seeded) {
        srand((unsigned)time(NULL));
        seeded = 1;
    }
    if (n <= 0)
        return 0;
    return rand() % n;
}

/* Завершение программы; управление не возвращается. */
static void win32_exit(int32_t code)
{
    fflush(stdout);
    exit((int)code);
}

/* Единственный экземпляр ядра: все функции — статические. */
static qhost_t host_impl = {
    win32_print_str,
    win32_print_int,
    win32_read_line,
    win32_random,
    win32_exit
};

qhost_t *host_win32(void)
{
    return &host_impl;
}