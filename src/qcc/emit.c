/* emit.c — эмиттер QUEST: AST -> байткод .qbc и листинг (disasm).
 *
 * Компилятор не использует динамическую память: код собирается в
 * фиксированном буфере, пул строк — в фиксированном буфере с дедупликацией.
 * Порядок секций кода: тело main(), OP_HALT, тела функций. Вызовы
 * функций и переходы патчатся по мере набора известными адресами или
 * отложенно (таблицы brks/calls/mret).
 */
#include "qcc.h"
#include "qbc.h"

#include <string.h>
#include <stdio.h>
#include <stdarg.h>

/* --- размеры внутренних буферов --- */
#define EMIT_MAX_CODE   65535  /* секция кода — u16 в заголовке */
#define EMIT_MAX_FUNCS  QCC_MAX_FUNCS
#define EMIT_MAX_BRKS   256    /* отложенные переходы break */
#define EMIT_MAX_CALLS  1024   /* отложенные адреса вызовов функций */
#define EMIT_MAX_LOOPS  64     /* максимальная вложенность циклов */
#define EMIT_MAX_MRET   64     /* отложенные return внутри main() */

/* Состояние эмиттера на время одного вызова qcc_emit(). */
static struct {
    q_program *prog;
    const char **err;
    int      errline;    /* строка исходника для сообщения об ошибке */

    /* секция кода */
    uint8_t  code[EMIT_MAX_CODE];
    int      cpos;       /* длина секции кода */

    /* пул строк (независимый буфер; в образ копируется целиком) */
    uint8_t  pool[QCC_MAX_POOLLEN + QCC_MAX_POOL * QBC_STRH];
    int      pool_len;   /* суммарный размер записей пула */
    int      pool_cnt;   /* число строк в пуле */

    /* отложенные переходы break */
    struct { int pos; int depth; } brks[EMIT_MAX_BRKS];
    int nbrk;
    int loop_depth;
    int loop_start[EMIT_MAX_LOOPS]; /* адрес начала цикла для continue */

    /* отложенные адреса вызовов функций */
    struct { int pos; int fi; } calls[EMIT_MAX_CALLS];
    int ncall;

    /* отложенные return внутри main(): патчатся на OP_HALT */
    struct { int pos; int has_val; } mret[EMIT_MAX_MRET];
    int nmret;

    int      func_addr[EMIT_MAX_FUNCS]; /* код начала функции fi, -1 — нет */
    int      nfuncs;
    int      in_main;   /* 1 — эмитим тело main() */
} E;

/* --- запись в секцию кода --- */

static int code_room(int n)
{
    if (E.cpos + n > EMIT_MAX_CODE) {
        if (E.err != NULL)
            *E.err = "секция кода слишком велика (> 65535 байт)";
        return 0;
    }
    return 1;
}

static int emit_op(uint8_t op)
{
    if (!code_room(1))
        return 0;
    E.code[E.cpos++] = op;
    return 1;
}

static int emit_u8(int v)
{
    if (!code_room(1))
        return 0;
    E.code[E.cpos++] = (uint8_t)(v & 0xFF);
    return 1;
}

/* Положить u16-операнд и вернуть позицию его первого байта (для патча). */
static int emit_u16_slot(int v)
{
    int first;
    if (!code_room(3))
        return -1;
    first = E.cpos;
    E.code[E.cpos++] = (uint8_t)((v >> 8) & 0xFF);
    E.code[E.cpos++] = (uint8_t)(v & 0xFF);
    return first;
}

static void patch_u16(int pos, int addr)
{
    E.code[pos]     = (uint8_t)((addr >> 8) & 0xFF);
    E.code[pos + 1] = (uint8_t)(addr & 0xFF);
}

/* Переход с известным адресом. */
static int emit_jump(uint8_t op, int addr)
{
    if (!emit_op(op))
        return 0;
    return emit_u16_slot(addr) >= 0;
}

/* Переход с неизвестным адресом: вернуть позицию операнда (для патча). */
static int emit_jump_later(uint8_t op)
{
    if (!emit_op(op))
        return -1;
    return emit_u16_slot(0);
}

/* --- пул строк --- */

static int pool_find(const char *data, int len)
{
    int p = 0; /* пул — независимый буфер, начинается с нуля */
    int i;
    for (i = 0; i < E.pool_cnt; i++) {
        int len_i = (E.pool[p] << 8) | E.pool[p + 1];
        p += QBC_STRH;
        if (len_i == len && memcmp(E.pool + p, data, (size_t)len) == 0)
            return i;
        p += len_i;
    }
    return -1;
}

/* Вернуть индекс строки в пуле, добавив её при отсутствии. */
static int intern_str(const char *data, int len, int line)
{
    int idx;
    if (len < 0 || len > QCC_MAX_STR) {
        E.errline = line;
        if (E.err != NULL)
            *E.err = "строковый литерал слишком длинный";
        return -1;
    }
    idx = pool_find(data, len);
    if (idx >= 0)
        return idx;
    if (E.pool_cnt >= QCC_MAX_POOL ||
        E.pool_len + QBC_STRH + len > QCC_MAX_POOLLEN) {
        E.errline = line;
        if (E.err != NULL)
            *E.err = "переполнение пула строк";
        return -1;
    }
    E.pool[E.pool_len++] = (uint8_t)((len >> 8) & 0xFF);
    E.pool[E.pool_len++] = (uint8_t)(len & 0xFF);
    memcpy(E.pool + E.pool_len, data, (size_t)len);
    E.pool_len += len;
    return E.pool_cnt++;
}

/* --- выражения --- */

static int emit_expr(q_expr *e);
static int emit_stmt(q_stmt *s);

static int emit_num_const(q_expr *e)
{
    if (e->num < -32768 || e->num > 32767) {
        E.errline = e->line;
        if (E.err != NULL)
            *E.err = "константа не помещается в 16-битную ячейку ВМ";
        return 0;
    }
    if (!emit_op(OP_LOADI))
        return 0;
    return emit_u16_slot(e->num & 0xFFFF) >= 0;
}

static int emit_call_builtin(const q_builtin *bi, q_expr *e)
{
    q_expr_list *l = e->args;

    switch (bi->builtin_kind) {
        case BK_LEN:
            if (!emit_expr(l->items[0])) return 0;
            return emit_op(OP_STRLEN);
        case BK_CHAR:
            if (!emit_expr(l->items[0])) return 0;
            if (!emit_expr(l->items[1])) return 0;
            return emit_op(OP_CHAR);
        case BK_SUBSTR:
            if (!emit_expr(l->items[0])) return 0;
            if (!emit_expr(l->items[1])) return 0;
            if (!emit_expr(l->items[2])) return 0;
            return emit_op(OP_SUBSTR);
        case BK_FIND:
            if (!emit_expr(l->items[0])) return 0;
            if (!emit_expr(l->items[1])) return 0;
            if (!emit_expr(l->items[2])) return 0;
            return emit_op(OP_FIND);
        case BK_CAT:
            if (!emit_expr(l->items[0])) return 0;
            if (!emit_expr(l->items[1])) return 0;
            return emit_op(OP_CONCAT);
        case BK_ITOA:
            if (!emit_expr(l->items[0])) return 0;
            return emit_op(OP_ITOA);
        case BK_LOWER:
            if (!emit_expr(l->items[0])) return 0;
            return emit_op(OP_LOWER);
        case BK_CMP:
            if (!emit_expr(l->items[0])) return 0;
            if (!emit_expr(l->items[1])) return 0;
            return emit_op(OP_CMPS);
        case BK_RANDOM: {
            int n = l->items[0]->num; /* константа проверена парсером */
            if (n < 1 || n > 65535) {
                E.errline = e->line;
                if (E.err != NULL)
                    *E.err = "аргумент random() должен быть в диапазоне 1..65535";
                return 0;
            }
            if (!emit_op(OP_RANDOM))
                return 0;
            return emit_u16_slot(n) >= 0;
        }
        case BK_MARK:
            return emit_op(OP_MARK);
        case BK_RELEASE:
            if (!emit_expr(l->items[0])) return 0;
            return emit_op(OP_RELEASE);
        case BK_READLN:
            return emit_op(OP_READLINE);
        default:
            E.errline = e->line;
            if (E.err != NULL)
                *E.err = "внутренняя ошибка: неизвестная встроенная операция";
            return 0;
    }
}

static int emit_call_user(q_expr *e)
{
    q_expr_list *l = e->args;
    int fi = e->num;
    int slot, i;

    if (fi < 0 || fi >= E.nfuncs) {
        E.errline = e->line;
        if (E.err != NULL)
            *E.err = "внутренняя ошибка: неверный индекс функции";
        return 0;
    }
    if (l->count > QCC_MAX_ARGS) {
        E.errline = e->line;
        if (E.err != NULL)
            *E.err = "слишком много аргументов вызова";
        return 0;
    }
    for (i = 0; i < l->count; i++)
        if (!emit_expr(l->items[i]))
            return 0;
    if (!emit_op(OP_CALL))
        return 0;
    slot = emit_u16_slot(0); /* адрес функции — станет известен позже */
    if (slot < 0)
        return 0;
    if (!emit_u8(l->count))
        return 0;
    if (E.ncall >= EMIT_MAX_CALLS) {
        E.errline = e->line;
        if (E.err != NULL)
            *E.err = "слишком много вызовов функций";
        return 0;
    }
    E.calls[E.ncall].pos = slot;
    E.calls[E.ncall].fi = fi;
    E.ncall++;
    return 1;
}

/* Короткозамкнутые AND/OR с нормализацией результата в 0/1.
 * AND: a; JZ L_false; b; JMP L_end; L_false: PUSH0; L_end:
 * OR:  a; JNZ L_true;  b; JMP L_end; L_true: LOADI 1; L_end: */
static int emit_logic(q_expr *e, int op)
{
    int pz, pend, target_pos;

    if (!emit_expr(e->a))
        return 0;
    if (op == BOP_AND) {
        pz = emit_jump_later(OP_JZ);   /* a ложен -> путь false */
        if (pz < 0)
            return 0;
        if (!emit_expr(e->b))
            return 0;
        pend = emit_jump_later(OP_JMP); /* пропустить путь false */
        if (pend < 0)
            return 0;
        target_pos = E.cpos;            /* JZ должен прыгнуть СЮДА (на PUSH0) */
        if (!emit_op(OP_PUSH0))
            return 0;
    } else {
        pz = emit_jump_later(OP_JNZ);  /* a истинна -> путь true */
        if (pz < 0)
            return 0;
        if (!emit_expr(e->b))
            return 0;
        pend = emit_jump_later(OP_JMP); /* пропустить путь true */
        if (pend < 0)
            return 0;
        target_pos = E.cpos;            /* JNZ должен прыгнуть СЮДА (на LOADI 1) */
        if (!emit_op(OP_LOADI))
            return 0;
        if (!emit_u16_slot(1))
            return 0;
    }
    patch_u16(pz, target_pos); /* путь false/true — начало константы */
    patch_u16(pend, E.cpos);   /* конец выражения — здесь */
    return 1;
}

static int emit_bin(q_expr *e)
{
    int op = e->num;

    if (op == BOP_AND || op == BOP_OR)
        return emit_logic(e, op);

    /* строковые сравнения: dedicated-операнды ВМ, а не целочисленные */
    if (e->a != NULL && e->a->type == QT_STR) {
        if (!emit_expr(e->a))
            return 0;
        if (!emit_expr(e->b))
            return 0;
        switch (op) {
            case BOP_EQ:
                return emit_op(OP_EQS);
            case BOP_NE:
                if (!emit_op(OP_EQS))
                    return 0;
                return emit_op(OP_NOT);
            case BOP_LT:
            case BOP_LE:
            case BOP_GT:
            case BOP_GE: {
                uint8_t cmp_op;
                if (!emit_op(OP_CMPS))
                    return 0;
                if (!emit_op(OP_LOADI))
                    return 0;
                if (!emit_u16_slot(0))
                    return 0;
                cmp_op = (op == BOP_LT) ? OP_LT :
                         (op == BOP_LE) ? OP_LE :
                         (op == BOP_GT) ? OP_GT : OP_GE;
                return emit_op(cmp_op);
            }
            default:
                E.errline = e->line;
                if (E.err != NULL)
                    *E.err = "для строк допустимы только сравнения ==";
                return 0;
        }
    }

    /* арифметика и целочисленные сравнения */
    if (!emit_expr(e->a))
        return 0;
    if (!emit_expr(e->b))
        return 0;
    switch (op) {
        case BOP_ADD:
            if (e->type == QT_STR)
                return emit_op(OP_CONCAT); /* '+' перегружен для строк */
            return emit_op(OP_ADD);
        case BOP_SUB: return emit_op(OP_SUB);
        case BOP_MUL: return emit_op(OP_MUL);
        case BOP_DIV: return emit_op(OP_DIV);
        case BOP_MOD: return emit_op(OP_MOD);
        case BOP_EQ:  return emit_op(OP_EQ);
        case BOP_NE:  return emit_op(OP_NE);
        case BOP_LT:  return emit_op(OP_LT);
        case BOP_LE:  return emit_op(OP_LE);
        case BOP_GT:  return emit_op(OP_GT);
        case BOP_GE:  return emit_op(OP_GE);
        default:
            E.errline = e->line;
            if (E.err != NULL)
                *E.err = "внутренняя ошибка: неизвестная бинарная операция";
            return 0;
    }
}

static int emit_expr(q_expr *e)
{
    if (!e) {
        if (E.err != NULL)
            *E.err = "внутренняя ошибка: пустое выражение";
        return 0;
    }
    E.errline = e->line;
    switch (e->kind) {
        case EK_NUM:
            return emit_num_const(e);
        case EK_STR: {
            int idx = intern_str(e->text, (int)strlen(e->text), e->line);
            if (idx < 0)
                return 0;
            if (!emit_op(OP_LOADS))
                return 0;
            return emit_u16_slot(idx) >= 0;
        }
        case EK_VAR:
            if (!emit_op(OP_LOADG))
                return 0;
            return emit_u8(e->num);
        case EK_PARAM:
            if (!emit_op(OP_LOADL))
                return 0;
            return emit_u8(e->num);
        case EK_CALL: {
            const q_builtin *bi = q_builtin_find(e->text);
            if (bi != NULL)
                return emit_call_builtin(bi, e);
            return emit_call_user(e);
        }
        case EK_BIN:
            return emit_bin(e);
        case EK_UN:
            if (!emit_expr(e->a))
                return 0;
            return emit_op(e->num == UOP_NEG ? OP_NEG : OP_NOT);
        default:
            if (E.err != NULL)
                *E.err = "внутренняя ошибка: неизвестный тип выражения";
            return 0;
    }
}

/* --- инструкции --- */

static int emit_stmt_list(q_stmt *s)
{
    for (; s != NULL; s = s->next)
        if (!emit_stmt(s))
            return 0;
    return 1;
}

/* Патчик отложенных return main() на адрес конца тела main. */
static int patch_main_rets(int addr)
{
    int i;
    for (i = 0; i < E.nmret; i++) {
        patch_u16(E.mret[i].pos, addr);
        if (E.mret[i].has_val && !emit_op(OP_POP))
            return 0;
    }
    E.nmret = 0;
    return 1;
}

static int emit_stmt(q_stmt *s)
{
    switch (s->kind) {
        case SK_DECL:
            if (s->init != NULL) {
                if (!emit_expr(s->init))
                    return 0;
            } else if (s->type == QT_STR) {
                int idx = intern_str("", 0, s->line);
                if (idx < 0)
                    return 0;
                if (!emit_op(OP_LOADS))
                    return 0;
                if (!emit_u16_slot(idx))
                    return 0;
            } else {
                if (!emit_op(OP_PUSH0))
                    return 0;
            }
            if (!emit_op(OP_STOREG))
                return 0;
            return emit_u8(s->slot);

        case SK_ASSIGN:
            if (!emit_expr(s->value))
                return 0;
            if (!emit_op(OP_STOREG))
                return 0;
            return emit_u8(s->slot);

        case SK_EXPR:
            if (!emit_expr(s->value))
                return 0;
            return emit_op(OP_POP);

        case SK_IF: {
            int p_else, p_end;
            if (!emit_expr(s->cond))
                return 0;
            if (!emit_op(OP_JZ))
                return 0;
            p_else = emit_u16_slot(0);
            if (p_else < 0)
                return 0;
            if (!emit_stmt(s->then_b))
                return 0;
            if (s->else_b != NULL) {
                if (!emit_op(OP_JMP))
                    return 0;
                p_end = emit_u16_slot(0);
                if (p_end < 0)
                    return 0;
                patch_u16(p_else, E.cpos);
                if (!emit_stmt(s->else_b))
                    return 0;
                patch_u16(p_end, E.cpos);
            } else {
                patch_u16(p_else, E.cpos);
            }
            return 1;
        }

        case SK_WHILE: {
            int p_start, p_end, p_cond;
            int i, w, r;
            if (E.loop_depth >= EMIT_MAX_LOOPS) {
                E.errline = s->line;
                if (E.err != NULL)
                    *E.err = "вложенность циклов слишком велика";
                return 0;
            }
            p_start = E.cpos;
            E.loop_start[E.loop_depth] = p_start; /* для continue */
            E.loop_depth++;
            if (!emit_expr(s->cond))
                goto while_fail;
            if (!emit_op(OP_JZ))
                goto while_fail;
            p_end = emit_u16_slot(0); /* адрес станет известен после тела */
            if (p_end < 0)
                goto while_fail;
            if (!emit_stmt(s->body))
                goto while_fail;
            if (!emit_op(OP_JMP))
                goto while_fail;
            p_cond = emit_u16_slot(0);
            if (p_cond < 0)
                goto while_fail;
            patch_u16(p_cond, p_start);
            patch_u16(p_end, E.cpos);
            /* патчим отложенные break текущего уровня и уплотняем таблицу */
            for (i = 0; i < E.nbrk; i++)
                if (E.brks[i].depth == E.loop_depth)
                    patch_u16(E.brks[i].pos, E.cpos);
            for (w = 0, r = 0; r < E.nbrk; r++)
                if (E.brks[r].depth != E.loop_depth)
                    E.brks[w++] = E.brks[r];
            E.nbrk = w;
            E.loop_depth--;
            return 1;
        while_fail:
            E.loop_depth--;
            return 0;
        }

        case SK_BREAK: {
            int slot;
            if (E.loop_depth == 0) {
                E.errline = s->line;
                if (E.err != NULL)
                    *E.err = "break вне цикла";
                return 0;
            }
            if (!emit_op(OP_JMP))
                return 0;
            slot = emit_u16_slot(0);
            if (slot < 0)
                return 0;
            if (E.nbrk >= EMIT_MAX_BRKS) {
                E.errline = s->line;
                if (E.err != NULL)
                    *E.err = "слишком много переходов break";
                return 0;
            }
            E.brks[E.nbrk].pos = slot;
            E.brks[E.nbrk].depth = E.loop_depth;
            E.nbrk++;
            return 1;
        }

        case SK_CONTINUE: {
            int slot;
            if (E.loop_depth == 0) {
                E.errline = s->line;
                if (E.err != NULL)
                    *E.err = "continue вне цикла";
                return 0;
            }
            if (!emit_op(OP_JMP))
                return 0;
            slot = emit_u16_slot(0);
            if (slot < 0)
                return 0;
            patch_u16(slot, E.loop_start[E.loop_depth - 1]);
            return 1;
        }

        case SK_BLOCK:
            return emit_stmt_list(s->next);

        case SK_RETURN:
            if (E.in_main) {
                /* return в main(): переход к концу тела (OP_HALT).
                 * Значение отбрасывается, адрес патчится позже. */
                int slot;
                if (E.nmret >= EMIT_MAX_MRET) {
                    E.errline = s->line;
                    if (E.err != NULL)
                        *E.err = "слишком много return в main()";
                    return 0;
                }
                if (s->ret != NULL && !emit_expr(s->ret))
                    return 0;
                if (!emit_op(OP_JMP))
                    return 0;
                slot = emit_u16_slot(0);
                if (slot < 0)
                    return 0;
                E.mret[E.nmret].pos = slot;
                E.mret[E.nmret].has_val = (s->ret != NULL);
                E.nmret++;
                return 1;
            }
            if (s->ret != NULL) {
                if (!emit_expr(s->ret))
                    return 0;
            } else {
                if (!emit_op(OP_LOADI))
                    return 0;
                if (!emit_u16_slot(0))
                    return 0;
            }
            if (!emit_op(OP_RETV))
                return 0;
            return emit_op(OP_RET);

        case SK_PRINT:
            if (s->out == NULL) {
                E.errline = s->line;
                if (E.err != NULL)
                    *E.err = "внутренняя ошибка: пустое выражение print";
                return 0;
            }
            E.errline = s->line;
            if (!emit_expr(s->out))
                return 0;
            return emit_op(s->out->type == QT_STR ? OP_PRINTST : OP_PRINTI);

        case SK_EXIT: {
            int code = 0;
            if (s->code != NULL) {
                if (s->code->kind != EK_NUM ||
                    s->code->num < 0 || s->code->num > 255) {
                    E.errline = s->line;
                    if (E.err != NULL)
                        *E.err = "код exit должен быть константой 0..255";
                    return 0;
                }
                code = s->code->num;
            }
            if (!emit_op(OP_EXIT))
                return 0;
            return emit_u8(code);
        }

        default:
            E.errline = s->line;
            if (E.err != NULL)
                *E.err = "внутренняя ошибка: неизвестный тип инструкции";
            return 0;
    }
}

/* --- функции и глобальные инициализаторы --- */

/* Вернуть начальное значение i16 для ячейки переменной или -1, если
 * инициализатор нетривиальный (таблица получит 0/пустую строку, а
 * код инициализации эмитится через SK_DECL). */
static int trivial_init(q_var *v, int line)
{
    if (v->init == NULL) {
        if (v->type == QT_STR) {
            int idx = intern_str("", 0, line);
            return idx < 0 ? -1 : idx + 1; /* id qstr = индекс + 1 */
        }
        return 0;
    }
    if (v->type == QT_INT && v->init->kind == EK_NUM) {
        if (v->init->num < -32768 || v->init->num > 32767) {
            E.errline = line;
            if (E.err != NULL)
                *E.err = "начальное значение не помещается в 16-битную ячейку";
            return -1;
        }
        return v->init->num;
    }
    if (v->type == QT_STR && v->init->kind == EK_STR) {
        int idx = intern_str(v->init->text, (int)strlen(v->init->text), line);
        return idx < 0 ? -1 : idx + 1;
    }
    return -1; /* нетривиальный инициализатор */
}

static int emit_function(q_func *f, int fi)
{
    int i;
    E.func_addr[fi] = E.cpos;
    /* f->body — узел SK_BLOCK; emit_stmt_list обходит цепочку детей,
     * поэтому передаём ->next, иначе тело эмитится дважды */
    if (!emit_stmt_list(f->body->next))
        return 0;
    /* неявный эпилог: если управление дошло до конца тела — вернуть 0 */
    if (!emit_op(OP_LOADI))
        return 0;
    if (!emit_u16_slot(0))
        return 0;
    if (!emit_op(OP_RETV))
        return 0;
    return emit_op(OP_RET);
}

/* Собрать заголовок, таблицу переменных, пул и код в выходной образ.
 * Возвращает длину образа или -1 при ошибке. */
static int assemble(q_program *prog, uint8_t *out)
{
    size_t p = 0;
    int i;

    /* Таблица переменных пишется ПЕРВОЙ: trivial_init() может интернировать
     * строки в пул, поэтому pool_cnt/pool_len финализируются до записи
     * заголовка (иначе nstr в заголовке не совпадёт с содержимым пула).
     * Таблица всегда лежит по фиксированному смещению сразу после заголовка. */
    for (i = 0; i < prog->nvars; i++) {
        int v = trivial_init(&prog->vars[i], prog->vars[i].func);
        if (v < 0)
            v = 0; /* нетривиальный: таблица — ноль, код — в SK_DECL */
        out[QBC_HEADER + i * QBC_VARW]     = (uint8_t)((v >> 8) & 0xFF);
        out[QBC_HEADER + i * QBC_VARW + 1] = (uint8_t)(v & 0xFF);
    }

    /* заголовок: 'Q','B','C',0x01, nvars u16, ncode u16, nstr u16 */
    out[p++] = 'Q'; out[p++] = 'B'; out[p++] = 'C'; out[p++] = 0x01;
    out[p++] = (uint8_t)((prog->nvars >> 8) & 0xFF);
    out[p++] = (uint8_t)(prog->nvars & 0xFF);
    out[p++] = (uint8_t)((E.cpos >> 8) & 0xFF);
    out[p++] = (uint8_t)(E.cpos & 0xFF);
    out[p++] = (uint8_t)((E.pool_cnt >> 8) & 0xFF);
    out[p++] = (uint8_t)(E.pool_cnt & 0xFF);

    /* таблица переменных уже записана — перешагиваем её */
    p += (size_t)prog->nvars * QBC_VARW;

    /* пул строк */
    memcpy(out + p, E.pool, (size_t)E.pool_len);
    p += (size_t)E.pool_len;

    /* секция кода */
    memcpy(out + p, E.code, (size_t)E.cpos);
    p += (size_t)E.cpos;

    return (int)p;
}

int qcc_emit(q_program *prog, uint8_t *out, size_t *outlen, const char **err)
{
    int i, halt_pos;

    if (out == NULL || outlen == NULL) {
        if (err != NULL)
            *err = "внутренняя ошибка: пустые выходные параметры";
        return 0;
    }
    memset(&E, 0, sizeof(E));
    E.prog = prog;
    E.err = err;
    for (i = 0; i < EMIT_MAX_FUNCS; i++)
        E.func_addr[i] = -1;
    E.nfuncs = prog->nfuncs;

    /* 1. тело main() начинается с адреса 0 (ВМ стартует с pc=0) */
    E.in_main = 1;
    if (prog->main_body != NULL && !emit_stmt_list(prog->main_body->next))
        return 0;
    halt_pos = E.cpos;
    if (!emit_op(OP_HALT))
        return 0;
    if (!patch_main_rets(halt_pos))
        return 0;
    E.in_main = 0;

    /* 2. тела функций */
    for (i = 0; i < prog->nfuncs; i++)
        if (!emit_function(&prog->funcs[i], i))
            return 0;

    /* 3. патчим отложенные адреса вызовов */
    for (i = 0; i < E.ncall; i++) {
        int fi = E.calls[i].fi;
        if (fi < 0 || fi >= prog->nfuncs || E.func_addr[fi] < 0) {
            if (err != NULL)
                *err = "внутренняя ошибка: адрес функции не найден";
            return 0;
        }
        patch_u16(E.calls[i].pos, E.func_addr[fi]);
    }

    /* 4. сборка образа */
    {
        int len = assemble(prog, out);
        if (len < 0)
            return 0;
        *outlen = (size_t)len;
    }
    return 1;
}

/* --- дисасемблер --- */

static const char *op_name(unsigned op)
{
    switch (op) {
        case OP_HALT: return "HALT";
        case OP_EXIT: return "EXIT";
        case OP_NOP: return "NOP";
        case OP_LOADI: return "LOADI";
        case OP_LOADG: return "LOADG";
        case OP_STOREG: return "STOREG";
        case OP_LOADL: return "LOADL";
        case OP_LOADS: return "LOADS";
        case OP_CONCAT: return "CONCAT";
        case OP_EQS: return "EQS";
        case OP_CMPS: return "CMPS";
        case OP_FIND: return "FIND";
        case OP_SUBSTR: return "SUBSTR";
        case OP_CHAR: return "CHAR";
        case OP_ITOA: return "ITOA";
        case OP_LOWER: return "LOWER";
        case OP_STRLEN: return "STRLEN";
        case OP_MARK: return "MARK";
        case OP_RELEASE: return "RELEASE";
        case OP_ADD: return "ADD";
        case OP_SUB: return "SUB";
        case OP_MUL: return "MUL";
        case OP_DIV: return "DIV";
        case OP_MOD: return "MOD";
        case OP_NEG: return "NEG";
        case OP_NOT: return "NOT";
        case OP_EQ: return "EQ";
        case OP_NE: return "NE";
        case OP_LT: return "LT";
        case OP_LE: return "LE";
        case OP_GT: return "GT";
        case OP_GE: return "GE";
        case OP_JMP: return "JMP";
        case OP_JZ: return "JZ";
        case OP_JNZ: return "JNZ";
        case OP_PUSH0: return "PUSH0";
        case OP_POP: return "POP";
        case OP_DUP: return "DUP";
        case OP_SWAP: return "SWAP";
        case OP_CALL: return "CALL";
        case OP_RET: return "RET";
        case OP_RETV: return "RETV";
        case OP_PRINTS: return "PRINTS";
        case OP_PRINTI: return "PRINTI";
        case OP_PRINTST: return "PRINTST";
        case OP_READLINE: return "READLINE";
        case OP_RANDOM: return "RANDOM";
        default: return "???";
    }
}

/* Добавить строку в буфер листинга с усечением по buflen. */
static int dis_out(char *buf, size_t buflen, size_t *pn, const char *fmt, ...)
{
    int n;
    va_list ap;
    if (*pn >= buflen)
        return 0;
    va_start(ap, fmt);
    n = vsnprintf(buf + *pn, buflen - *pn, fmt, ap);
    va_end(ap);
    if (n < 0)
        return 0;
    if ((size_t)n >= buflen - *pn)
        *pn = buflen - 1;
    else
        *pn += (size_t)n;
    return 1;
}

int qcc_disasm(const uint8_t *img, size_t size, char *buf, size_t buflen)
{
    size_t p, code_off, code_end, pool_off;
    int nvars, ncode, nstr, i;
    size_t pn = 0;

    if (img == NULL || buf == NULL || buflen == 0)
        return 0;
    buf[0] = '\0';
    if (size < QBC_HEADER)
        return dis_out(buf, buflen, &pn, "<образ меньше заголовка>\n");
    if (memcmp(img, "QBC", 3) != 0 || img[3] != 0x01)
        return dis_out(buf, buflen, &pn, "<неверная сигнатура образа>\n");

    nvars  = (img[4] << 8) | img[5];
    ncode  = (img[6] << 8) | img[7];
    nstr   = (img[8] << 8) | img[9];

    pool_off = (size_t)QBC_HEADER + (size_t)nvars * QBC_VARW;
    code_off = pool_off;
    for (i = 0; i < nstr; i++) {
        if (code_off + QBC_STRH > size)
            return dis_out(buf, buflen, &pn, "<образ обрезан в пуле строк>\n");
        code_off += QBC_STRH + ((img[code_off] << 8) | img[code_off + 1]);
    }
    code_end = code_off + (size_t)ncode;
    if (code_end > size)
        return dis_out(buf, buflen, &pn, "<образ обрезан в секции кода>\n");

    dis_out(buf, buflen, &pn,
            "; QUEST .qbc: nvars=%d ncode=%d nstr=%d\n", nvars, ncode, nstr);
    dis_out(buf, buflen, &pn, "; переменные: ");
    for (i = 0; i < nvars; i++) {
        size_t vp = (size_t)QBC_HEADER + (size_t)i * QBC_VARW;
        int v = (int)(int16_t)((img[vp] << 8) | img[vp + 1]);
        dis_out(buf, buflen, &pn, "%s%d", i ? ", " : "", v);
    }
    dis_out(buf, buflen, &pn, "\n; пул строк: ");
    {
        size_t pp = pool_off;
        for (i = 0; i < nstr; i++) {
            int len = (img[pp] << 8) | img[pp + 1];
            pp += QBC_STRH;
            dis_out(buf, buflen, &pn, "\n;  [%d] \"", i);
            {
                int j;
                for (j = 0; j < len; j++) {
                    unsigned char c = img[pp + j];
                    if (c >= 0x20 && c < 0x7F && c != '"')
                        dis_out(buf, buflen, &pn, "%c", c);
                    else
                        dis_out(buf, buflen, &pn, "\\x%02X", c);
                }
            }
            dis_out(buf, buflen, &pn, "\"");
            pp += len;
        }
    }
    dis_out(buf, buflen, &pn, "\n");

    p = code_off;
    while (p < code_end) {
        unsigned op = img[p];
        dis_out(buf, buflen, &pn, "%04zx: %-8s", p - code_off, op_name(op));
        switch (op) {
            case OP_LOADI: case OP_LOADS: case OP_PRINTS:
            case OP_JMP: case OP_JZ: case OP_JNZ: case OP_RANDOM:
                if (p + 2 >= code_end) {
                    dis_out(buf, buflen, &pn, " <обрезано>\n");
                    p = code_end;
                    break;
                }
                dis_out(buf, buflen, &pn, " %d",
                        (int)(int16_t)((img[p + 1] << 8) | img[p + 2]));
                p += 3;
                break;
            case OP_LOADG: case OP_STOREG: case OP_LOADL: case OP_EXIT:
                if (p + 1 >= code_end) {
                    dis_out(buf, buflen, &pn, " <обрезано>\n");
                    p = code_end;
                    break;
                }
                dis_out(buf, buflen, &pn, " %d", img[p + 1]);
                p += 2;
                break;
            case OP_CALL:
                if (p + 3 >= code_end) {
                    dis_out(buf, buflen, &pn, " <обрезано>\n");
                    p = code_end;
                    break;
                }
                dis_out(buf, buflen, &pn, " %d, nargs=%d",
                        (int)(int16_t)((img[p + 1] << 8) | img[p + 2]),
                        img[p + 3]);
                p += 4;
                break;
            default:
                p += 1;
                break;
        }
        if (p < code_end || pn > 0)
            dis_out(buf, buflen, &pn, "\n");
        if (pn + 1 >= buflen)
            break;
    }
    buf[buflen - 1] = '\0';
    return (int)pn;
}