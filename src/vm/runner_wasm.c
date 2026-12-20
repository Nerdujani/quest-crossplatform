/* runner_wasm.c — запуск образа .qbc в браузере (WASM-версия qvm).
 *
 * Отличия от консольного runner.c — лишь два:
 *   1. образ игры не читается с диска, а встроен прямо в бинарник:
 *      game_image.h содержит те же байты, что и game.qbc (образ
 *      генерируется скриптом web\gen_image.js из корня проекта);
 *   2. платформенное ядро — host_wasm() (терминал HTML-страницы,
 *      ввод из поля ввода, случайные числа от JS) вместо host_win32().
 *
 * Виртуальная машина (vm.c) и строковая библиотека (qstr.c) — те же
 * самые файлы, что и в консольной версии: ни одна строка их кода не
 * менялась под браузер. Это и есть демонстрация переносимости.
 */
#include <stdio.h>
#include <string.h>

#include "vm.h"
#include "game_image.h"

/* Платформенное ядро браузера (реализовано в src/core/host_wasm.c). */
qhost_t *host_wasm(void);

/* Человекочитаемое имя кода ошибки ВМ (как в runner.c). */
static const char *vm_err_name(int rc)
{
    switch (rc) {
    case VM_OK:         return "ok";
    case VM_EOF:        return "input closed (EOF)";
    case VM_ERR_MAGIC:  return "bad image signature or version";
    case VM_ERR_SIZE:   return "image too small or truncated";
    case VM_ERR_OPCODE: return "unknown opcode";
    case VM_ERR_OPER:   return "bad operand (address/index)";
    case VM_ERR_STACK:  return "stack overflow/underflow";
    case VM_ERR_CALL:   return "call stack overflow";
    case VM_ERR_STR:    return "invalid string id or string pool full";
    default:            return "unknown error";
    }
}

int main(void)
{
    qhost_t *host;
    vm_info info;
    int rc;

    /* Образ передаётся прямо из встроенного массива: ВМ читает его
     * только на чтение (const), копировать буфер не требуется. */
    host = host_wasm();
    rc = vm_run(game_image, (size_t)GAME_IMAGE_SIZE, host, &info);

    /* VM_EOF означает, что игрок закрыл ввод — нормальное завершение
     * сессии, а не сбой ВМ. */
    if (rc == VM_EOF)
        return 0;
    if (rc != VM_OK) {
        fprintf(stderr, "\nVM error (%d): %s\n", rc, vm_err_name(rc));
        return 2;
    }
    return 0;
}