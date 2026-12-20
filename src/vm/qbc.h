/* qbc.h — формат образа .qbc и система команд ВМ QUEST.
 *
 * Общий заголовок для интерпретатора (vm.c) и компилятора (qcc).
 *
 * Раскладка образа (все многобайтные значения — big-endian):
 *
 *   смещение 0  : 'Q' 'B' 'C' 0x01          — сигнатура и версия (4 байта)
 *   смещение 4  : u16 nvars                 — число ячеек переменных
 *   смещение 6  : u16 ncode                 — длина секции кода в байтах
 *   смещение 8  : u16 nstr                  — число строк в пуле
 *   смещение 10 : таблица переменных — nvars значений i16 (начальные)
 *   далее       : пул строк — nstr записей «u16 длина + байты без '\0'»
 *   далее       : секция кода — ncode байт команд
 *
 * Идентификаторы строк пула (0-based) при загрузке отображаются в
 * идентификаторы qstr последовательно: строка k получает id = k + 1,
 * так как пул добавляется в qstr сразу после qstr_init() по порядку.
 *
 * В комментариях к кодам операндов указаны их размеры/типы
 * (u8/u16 — big-endian, если не оговорено иное).
 */
#ifndef QBC_H
#define QBC_H

#define QBC_MAGIC0   'Q'
#define QBC_MAGIC1   'B'
#define QBC_MAGIC2   'C'
#define QBC_VERSION  0x01

#define QBC_HEADER   10      /* размер заголовка в байтах */
#define QBC_VARW     2       /* размер ячейки переменной (i16, BE) */
#define QBC_STRH     2       /* размер заголовка строки пула (u16 len, BE) */

/* --- Система команд ---------------------------------------------------
 * Операнды многобайтные, big-endian. Адреса (jmp/call) — смещения
 * внутри секции кода. */

/* Системные */
#define OP_HALT      0x00    /* нормальное завершение */
#define OP_EXIT      0x01    /* u8: завершить программу кодом host->exit */
#define OP_NOP       0x02    /* бездействие */

/* Загрузка/сохранение */
#define OP_LOADI     0x10    /* u16: поместить константу (знаковое 16-бит) */
#define OP_LOADG     0x11    /* u8: поместить vars[idx] */
#define OP_STOREG    0x12    /* u8: vars[idx] = снять */
#define OP_LOADL     0x13    /* u8: поместить аргумент кадра args[idx] */

/* Строковые операции (идентификаторы qstr — обычные целые на стеке) */
#define OP_LOADS     0x20    /* u16: поместить id строки пула idx */
#define OP_CONCAT    0x21    /* b+a -> новая строка */
#define OP_EQS       0x22    /* 1/0 равенства строк */
#define OP_CMPS      0x23    /* -1/0/1 лексикографически */
#define OP_FIND      0x24    /* hay, needle, from -> индекс или -1 */
#define OP_SUBSTR    0x25    /* id, start, len -> новая строка */
#define OP_CHAR      0x26    /* id, i -> байт или -1 */
#define OP_ITOA      0x27    /* число -> строка-представление */
#define OP_LOWER     0x28    /* id -> копия в нижнем регистре */
#define OP_STRLEN    0x29    /* id -> длина */
#define OP_MARK      0x2A    /* снимок арены qstr -> на стек */
#define OP_RELEASE   0x2B    /* откат арены к снимку */

/* Арифметика (знаковые 32-бит, переполнение — по модулю 2^32) */
#define OP_ADD       0x30
#define OP_SUB       0x31
#define OP_MUL       0x32
#define OP_DIV       0x33    /* деление на 0 — ошибка VM_ERR_OPER */
#define OP_MOD       0x34    /* остаток; деление на 0 — ошибка */
#define OP_NEG       0x35
#define OP_NOT       0x36    /* логическое отрицание (1/0) */

/* Сравнения (результат 1 или 0) */
#define OP_EQ        0x40
#define OP_NE        0x41
#define OP_LT        0x42
#define OP_LE        0x43
#define OP_GT        0x44
#define OP_GE        0x45

/* Переходы (адрес — u16, смещение в секции кода) */
#define OP_JMP       0x50    /* u16: безусловный переход */
#define OP_JZ        0x51    /* u16: переход если снято == 0 */
#define OP_JNZ       0x52    /* u16: переход если снято != 0 */

/* Стек и вызовы */
#define OP_PUSH0     0x53    /* поместить 0 */
#define OP_POP       0x54    /* снять без использования */
#define OP_DUP       0x55    /* дублировать верхушку */
#define OP_SWAP      0x56    /* поменять верхушки местами */
#define OP_CALL      0x57    /* u16 addr, u8 nargs: аргументы уже лежат на
                              * стеке (первым — самый нижний); кадр:
                              * {адрес возврата, base, число аргументов} */
#define OP_RET       0x58    /* возврат: очистить стек до base кадра,
                              * положить retval на стек, перейти по
                              * адресу возврата */
#define OP_RETV      0x59    /* retval = снять (значение возврата) */

/* Ввод-вывод */
#define OP_PRINTS    0x60    /* u16: напечатать строку пула idx */
#define OP_PRINTI    0x61    /* напечатать целое (снять) */
#define OP_PRINTST   0x62    /* напечатать строку с вершины стека */
#define OP_READLINE  0x63    /* прочитать строку -> id в qstr; EOF — ошибка */
#define OP_RANDOM    0x64    /* u16: host->random(n) -> на стек */

#endif /* QBC_H */