/* host.h — интерфейс между ВМ и платформенным ядром.
 *
 * Платформенное ядро (win32 / posix / wasm / dos / 6502) предоставляет
 * реализацию qhost_t. Игровая логика (байткод) вызывает эти функции
 * через коды OP_PRINTS / OP_PRINTI / OP_READLINE / OP_RANDOM / OP_EXIT.
 */
#ifndef HOST_H
#define HOST_H

#include <stdint.h>

/* Максимальная длина одной строки ввода (команды игрока). */
#define QIO_LINE 128

typedef struct {
    /* Вывод строки длиной len (может не содержать '\0'). */
    void (*print_str)(const char *s, uint16_t len);
    /* Вывод целого числа (десятичный вид). */
    void (*print_int)(int32_t v);
    /* Чтение строки из ввода в buf (не более maxlen-1 символов + '\0').
     * Возвращает количество прочитанных символов или -1 при EOF. */
    int (*read_line)(char *buf, int maxlen);
    /* Случайное число из диапазона 0..n-1 (n > 0). */
    int32_t (*random)(int32_t n);
    /* Завершение программы с кодом возврата. Не возвращает управление. */
    void (*exit)(int32_t code);
} qhost_t;

#endif /* HOST_H */