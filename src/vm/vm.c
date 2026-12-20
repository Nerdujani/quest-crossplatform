/* vm.c — интерпретатор байткода QUEST (стек-машина).
 *
 * Исполняет образ .qbc (см. qbc.h) без динамической памяти: фиксированные
 * стеки значений и вызовов плюс пул строк qstr. Ввод-вывод целиком
 * делегируется платформенному ядру через qhost_t.
 */
#include "vm.h"
#include "qbc.h"
#include "qstr.h"

/* Кадр вызова. Аргументы остаются на стеке значений (позиция base..base+
 * nargs-1) и читаются телом функции через OP_LOADL. */
typedef struct {
    uint16_t retaddr; /* адрес возврата (смещение в секции кода) */
    int base;         /* позиция первого аргумента на стеке значений */
    uint8_t nargs;    /* число аргументов */
} qframe_t;

#define PUSH(v) do {                                                     \
        if (vsp >= VM_VSTACK)                                            \
            return VM_ERR_STACK;                                         \
        vstack[vsp++] = (v);                                             \
    } while (0)

#define POP(dst) do {                                                    \
        if (vsp == 0)                                                    \
            return VM_ERR_STACK;                                         \
        (dst) = vstack[--vsp];                                           \
    } while (0)

/* Чтение big-endian значений из образа (образ может лежать в ROM). */
static unsigned rd_u16(const uint8_t *p)
{
    return (unsigned)p[0] * 256u + (unsigned)p[1];
}

static int rd_i16(const uint8_t *p)
{
    unsigned u = rd_u16(p);
    return (u >= 0x8000u) ? (int)(u - 0x10000u) : (int)u;
}

/* Разбор заголовка, таблицы переменных и пула строк образа .qbc.
 * Пул добавляется в qstr по порядку (после qstr_init()), поэтому строка k
 * получает идентификатор k+1. При успехе *code_off указывает на начало
 * секции кода, а *nvars_out и *nstr_out — размеры разделов. */
static int vm_load(const uint8_t *image, size_t size, vm_info *info,
                   int *nvars_out, int *nstr_out, size_t *code_off_out)
{
    unsigned nvars, ncode, nstr, i;
    size_t pos;

    if (size < QBC_HEADER)
        return VM_ERR_SIZE;
    if (image[0] != QBC_MAGIC0 || image[1] != QBC_MAGIC1 ||
        image[2] != QBC_MAGIC2 || image[3] != QBC_VERSION)
        return VM_ERR_MAGIC;

    nvars = rd_u16(image + 4);
    ncode = rd_u16(image + 6);
    nstr  = rd_u16(image + 8);
    if (nvars > VM_VARS)
        return VM_ERR_SIZE; /* образ больше допустимого числа ячеек */

    pos = QBC_HEADER;
    if (size - pos < (size_t)nvars * QBC_VARW)
        return VM_ERR_SIZE;
    pos += (size_t)nvars * QBC_VARW;

    for (i = 0; i < nstr; i++) {
        unsigned len;
        if (size - pos < QBC_STRH)
            return VM_ERR_SIZE;
        len = rd_u16(image + pos);
        pos += QBC_STRH;
        if (size - pos < len)
            return VM_ERR_SIZE;
        if (qstr_add((const char *)image + pos, (uint16_t)len) < 0)
            return VM_ERR_STR; /* строка не помещается в арены */
        pos += len;
    }

    if (size - pos < ncode)
        return VM_ERR_SIZE;
    *code_off_out = pos;
    *nvars_out = (int)nvars;
    *nstr_out  = (int)nstr;
    if (info != NULL) {
        info->nvars = (int)nvars;
        info->ncode = (int)ncode;
        info->nstr  = (int)nstr;
    }
    return VM_OK;
}
int vm_run(const uint8_t *image, size_t size, qhost_t *host, vm_info *info)
{
    int32_t vstack[VM_VSTACK];
    qframe_t cstack[VM_CSTACK];
    /* 32-битные ячейки: OP_MARK возвращает упакованное значение
     * (used << 16 | top), которое не помещается в 16 бит. */
    int32_t vars[VM_VARS];
    char input[QIO_LINE];
    int vsp = 0, csp = 0;
    int nvars, nstr, rc;
    int32_t retval = 0; /* значение, снятое OP_RETV перед OP_RET */
    const uint8_t *code;
    size_t code_off;
    unsigned pc, code_len;

    qstr_init(); /* пул строк инициализируется до загрузки образа */
    rc = vm_load(image, size, info, &nvars, &nstr, &code_off);
    if (rc != VM_OK)
        return rc;
    code = image + code_off;
    code_len = rd_u16(image + 6); /* длина секции кода из заголовка */
    pc = 0;

    /* Начальные значения переменных из таблицы образа. */
    {
        int i;
        const uint8_t *vt = image + QBC_HEADER;
        for (i = 0; i < nvars; i++)
            vars[i] = (int32_t)rd_i16(vt + (size_t)i * QBC_VARW);
    }

#define FETCH8(dst) do {                                                 \
        if (pc + 1 > code_len) { rc = VM_ERR_OPER; goto done; }          \
        (dst) = code[pc++];                                              \
    } while (0)

#define FETCH16(dst) do {                                                 \
        if (pc + 2 > code_len) { rc = VM_ERR_OPER; goto done; }          \
        (dst) = (unsigned)code[pc] * 256u + (unsigned)code[pc + 1];       \
        pc += 2;                                                         \
    } while (0)

    for (;;) {
        uint8_t op;
        if (pc >= code_len) {
            rc = VM_OK; /* явный конец образа трактуем как HALT */
            goto done;
        }
        op = code[pc++];

        switch (op) {
        /* --- системные --- */
        case OP_HALT:
            rc = VM_OK;
            goto done;
        case OP_EXIT: {
            uint8_t c;
            FETCH8(c);
            host->exit((int32_t)c);
            rc = VM_OK; /* недостижимо: exit не возвращает управление */
            goto done;
        }
        case OP_NOP:
            break;

        /* --- загрузка/сохранение --- */
        case OP_LOADI: {
            unsigned u;
            FETCH16(u);
            PUSH((int32_t)(int16_t)u);
            break;
        }
        case OP_LOADG: {
            uint8_t idx;
            FETCH8(idx);
            if ((int)idx >= nvars) {
                rc = VM_ERR_OPER; goto done;
            }
            PUSH(vars[idx]);
            break;
        }
        case OP_STOREG: {
            uint8_t idx;
            int32_t v;
            FETCH8(idx);
            POP(v);
            if ((int)idx >= nvars) {
                rc = VM_ERR_OPER; goto done;
            }
            vars[idx] = v;
            break;
        }
        case OP_LOADL: {
            uint8_t idx;
            const qframe_t *fr;
            FETCH8(idx);
            if (csp == 0 || (int)idx >= cstack[csp - 1].nargs) {
                rc = VM_ERR_OPER; goto done;
            }
            fr = &cstack[csp - 1];
            PUSH(vstack[fr->base + idx]);
            break;
        }
        /* --- строки (идентификаторы qstr — целые на стеке) --- */
        case OP_LOADS: {
            unsigned idx;
            FETCH16(idx);
            if (idx >= (unsigned)nstr) {
                rc = VM_ERR_STR; goto done;
            }
            PUSH((int32_t)idx + 1); /* пул загружен после qstr_init */
            break;
        }
        case OP_CONCAT: {
            int32_t b, a, r;
            POP(b); POP(a);
            r = qstr_concat((int)a, (int)b);
            if (r < 0) { rc = VM_ERR_STR; goto done; }
            PUSH(r);
            break;
        }
        case OP_EQS: {
            int32_t b, a;
            POP(b); POP(a);
            PUSH(qstr_eq((int)a, (int)b));
            break;
        }
        case OP_CMPS: {
            int32_t b, a;
            POP(b); POP(a);
            PUSH(qstr_cmp((int)a, (int)b));
            break;
        }
        case OP_FIND: {
            int32_t from, needle, hay;
            POP(from); POP(needle); POP(hay);
            PUSH(qstr_find((int)hay, (int)needle, (int)from));
            break; /* -1 — штатный результат «не найдено» */
        }
        case OP_SUBSTR: {
            int32_t len, start, id, r;
            POP(len); POP(start); POP(id);
            r = qstr_substr((int)id, (int)start, (int)len);
            if (r < 0) { rc = VM_ERR_STR; goto done; }
            PUSH(r);
            break;
        }
        case OP_CHAR: {
            int32_t i, id;
            POP(i); POP(id);
            PUSH(qstr_char((int)id, (int)i));
            break; /* -1 — штатный результат «индекс вне строки» */
        }
        case OP_ITOA: {
            int32_t v, r;
            POP(v);
            r = qstr_itoa(v);
            if (r < 0) { rc = VM_ERR_STR; goto done; }
            PUSH(r);
            break;
        }
        case OP_LOWER: {
            int32_t id, r;
            POP(id);
            r = qstr_lower((int)id);
            if (r < 0) { rc = VM_ERR_STR; goto done; }
            PUSH(r);
            break;
        }
        case OP_STRLEN: {
            int32_t id;
            POP(id);
            PUSH(qstr_len((int)id));
            break;
        }
        case OP_MARK:
            PUSH(qstr_mark());
            break;
        case OP_RELEASE: {
            int32_t mark;
            POP(mark);
            qstr_release((int)mark);
            PUSH(0); /* SK_EXPR после любого встроенного делает POP */
            break;
        }
        /* --- арифметика (знаковая, переполнение по модулю 2^32) --- */
        case OP_ADD: {
            int32_t b, a;
            POP(b); POP(a);
            PUSH(a + b);
            break;
        }
        case OP_SUB: {
            int32_t b, a;
            POP(b); POP(a);
            PUSH(a - b);
            break;
        }
        case OP_MUL: {
            int32_t b, a;
            POP(b); POP(a);
            PUSH(a * b);
            break;
        }
        case OP_DIV: {
            int32_t b, a;
            POP(b); POP(a);
            if (b == 0) { rc = VM_ERR_OPER; goto done; }
            PUSH(a / b);
            break;
        }
        case OP_MOD: {
            int32_t b, a;
            POP(b); POP(a);
            if (b == 0) { rc = VM_ERR_OPER; goto done; }
            PUSH(a % b);
            break;
        }
        case OP_NEG: {
            int32_t a;
            POP(a);
            PUSH(-a);
            break;
        }
        case OP_NOT: {
            int32_t a;
            POP(a);
            PUSH(!a);
            break;
        }

        /* --- сравнения (результат 1 или 0) --- */
        case OP_EQ: case OP_NE: case OP_LT:
        case OP_LE: case OP_GT: case OP_GE: {
            int32_t b, a, r;
            POP(b); POP(a);
            switch (op) {
            case OP_EQ: r = (a == b); break;
            case OP_NE: r = (a != b); break;
            case OP_LT: r = (a <  b); break;
            case OP_LE: r = (a <= b); break;
            case OP_GT: r = (a >  b); break;
            default:    r = (a >= b); break; /* OP_GE */
            }
            PUSH(r);
            break;
        }

        /* --- переходы (адрес — смещение в секции кода) --- */
        case OP_JMP: {
            unsigned addr;
            FETCH16(addr);
            if (addr > code_len) { rc = VM_ERR_OPER; goto done; }
            pc = addr;
            break;
        }
        case OP_JZ: {
            unsigned addr;
            int32_t v;
            FETCH16(addr);
            POP(v);
            if (v == 0) {
                if (addr > code_len) { rc = VM_ERR_OPER; goto done; }
                pc = addr;
            }
            break;
        }
        case OP_JNZ: {
            unsigned addr;
            int32_t v;
            FETCH16(addr);
            POP(v);
            if (v != 0) {
                if (addr > code_len) { rc = VM_ERR_OPER; goto done; }
                pc = addr;
            }
            break;
        }
        /* --- стек --- */
        case OP_PUSH0:
            PUSH(0);
            break;
        case OP_POP:
            if (vsp == 0) { rc = VM_ERR_STACK; goto done; }
            vsp--;
            break;
        case OP_DUP: {
            int32_t v;
            POP(v);
            PUSH(v);
            PUSH(v);
            break;
        }
        case OP_SWAP: {
            int32_t b, a;
            POP(b); POP(a);
            PUSH(b); PUSH(a);
            break;
        }

        /* --- вызовы и возвраты --- */
        case OP_CALL: {
            unsigned addr;
            uint8_t nargs;
            qframe_t *fr;
            FETCH16(addr);
            FETCH8(nargs);
            if (addr > code_len) { rc = VM_ERR_OPER; goto done; }
            if (nargs > VM_ARGS || csp >= VM_CSTACK) {
                rc = VM_ERR_CALL; goto done;
            }
            if (vsp < (int)nargs) { rc = VM_ERR_STACK; goto done; }
            fr = &cstack[csp++];
            fr->retaddr = (uint16_t)pc;
            fr->base    = vsp - (int)nargs; /* аргументы уже на стеке */
            fr->nargs   = nargs;
            pc = addr;
            break;
        }
        case OP_RET: {
            qframe_t fr;
            if (csp == 0) { rc = VM_ERR_OPER; goto done; }
            fr = cstack[--csp];
            vsp = fr.base;          /* очистить аргументы кадра */
            PUSH(retval);           /* значение, снятое OP_RETV */
            pc = fr.retaddr;
            retval = 0;
            break;
        }
        case OP_RETV: {
            int32_t v;
            POP(v);
            retval = v;
            break;
        }

        /* --- ввод-вывод (через платформенное ядро) --- */
        case OP_PRINTS: {
            unsigned idx;
            uint16_t len = 0;
            const char *s;
            FETCH16(idx);
            if (idx >= (unsigned)nstr) { rc = VM_ERR_STR; goto done; }
            s = qstr_data((int)idx + 1, &len);
            if (s == NULL) { rc = VM_ERR_STR; goto done; }
            host->print_str(s, len);
            break;
        }
        case OP_PRINTI: {
            int32_t v;
            POP(v);
            host->print_int(v);
            break;
        }
        case OP_PRINTST: {
            int32_t id;
            uint16_t len = 0;
            const char *s;
            POP(id);
            s = qstr_data((int)id, &len);
            if (s == NULL) { rc = VM_ERR_STR; goto done; }
            host->print_str(s, len);
            break;
        }
        case OP_READLINE: {
            int n, id;
            n = host->read_line(input, QIO_LINE);
            if (n < 0) { rc = VM_EOF; goto done; }
            id = qstr_add(input, (uint16_t)n);
            if (id < 0) { rc = VM_ERR_STR; goto done; }
            PUSH((int32_t)id);
            break;
        }
        case OP_RANDOM: {
            unsigned n;
            int32_t r;
            FETCH16(n);
            if (n == 0) { rc = VM_ERR_OPER; goto done; }
            r = host->random((int32_t)n);
            PUSH(r);
            break;
        }

        default:
            rc = VM_ERR_OPCODE;
            goto done;
        }
    }

done:
    return rc;
}