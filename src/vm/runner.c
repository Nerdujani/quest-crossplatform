/* runner.c — запуск образов .qbc консольным исполняемым файлом qvm.
 *
 * Использование: qvm.exe <игра.qbc>
 * Образ читается целиком в статический буфер, ядро win32 подключается
 * как платформенное, управление передаётся vm_run().
 */
#include <stdio.h>
#include <string.h>

#include "vm.h"
#include "qbc.h"

/* Максимальный размер образа .qbc: заголовок + таблица переменных
 * (256*2) + пул строк (4096*2 + 60000) + код (65535), с запасом. */
#define QVM_MAX_IMG 140000

static uint8_t image[QVM_MAX_IMG]; /* статика: образ до ~135 КБ */

/* Платформенное ядро Windows (реализовано в src/core/host_win32.c). */
qhost_t *host_win32(void);

/* Человекочитаемое имя кода ошибки ВМ. */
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

int main(int argc, char **argv)
{
    const char *path;
    long fsz;
    size_t size;
    qhost_t *host;
    vm_info info;
    int rc;
    FILE *f;

    if (argc < 2) {
        fprintf(stderr, "QUEST VM v1.0\n"
                        "Usage: %s <game.qbc>\n", argv[0]);
        return 1;
    }
    path = argv[1];

    f = fopen(path, "rb");
    if (!f) {
        fprintf(stderr, "Error: cannot open '%s'\n", path);
        return 1;
    }
    if (fseek(f, 0, SEEK_END) != 0 || (fsz = ftell(f)) < 0) {
        fprintf(stderr, "Error: cannot determine size of '%s'\n", path);
        fclose(f);
        return 1;
    }
    if (fsz < QBC_HEADER || fsz > (long)sizeof(image)) {
        fprintf(stderr, "Error: '%s' has invalid size (%ld bytes)\n", path, fsz);
        fclose(f);
        return 1;
    }
    rewind(f);
    size = fread(image, 1, sizeof(image), f);
    fclose(f);
    if (size != (size_t)fsz) {
        fprintf(stderr, "Error: read error on '%s'\n", path);
        return 1;
    }

    host = host_win32();
    rc = vm_run(image, size, host, &info);
    /* VM_EOF означает, что игрок закрыл ввод — нормальное завершение
     * сессии, а не сбой ВМ. Код возврата 0, без сообщения об ошибке. */
    if (rc == VM_EOF)
        return 0;
    if (rc != VM_OK) {
        fprintf(stderr, "\nVM error (%d): %s\n", rc, vm_err_name(rc));
        return 2;
    }
    return 0;
}