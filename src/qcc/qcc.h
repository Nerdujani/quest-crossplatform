/* qcc.h — общие определения компилятора QUEST (qcc).
 *
 * qcc транслирует исходники .qst в байткод .qbc (формат — qbc.h).
 * Компилятор однопоточный, без динамической памяти на хосте:
 * лексер, парсер в AST и эмиттер используют фиксированные массивы.
 */
#ifndef QCC_H
#define QCC_H

#include <stdint.h>
#include <stddef.h>

/* --- Ограничения компилятора (совпадают с ограничениями ВМ) --- */
#define QCC_MAX_SRC     65535  /* максимальный размер исходника, байт */
#define QCC_MAX_TOK     8192   /* максимум токенов */
#define QCC_MAX_GLOBALS 256    /* максимум глобальных/локальных ячеек (VM_VARS) */
#define QCC_MAX_FUNCS   64     /* максимум функций в модуле */
#define QCC_MAX_ARGS    8      /* максимум аргументов (VM_ARGS) */
#define QCC_MAX_PARAMS  8      /* максимум параметров функции */
#define QCC_MAX_POOL    4096   /* максимум строк в пуле (.qbc nstr — u16) */
#define QCC_MAX_POOLLEN 60000  /* суммарный размер пула (запас до 65535) */
#define QCC_MAX_LIT     512    /* максимум литералов в одной строке исходника */
#define QCC_MAX_STR     256    /* максимум длина буфера токена/строки */
#define QCC_MAX_JUMPS   512    /* максимум незакрытых переходов (для патча) */

/* Типы значений QUEST */
typedef enum {
    QT_INT = 0,   /* целое (в ВМ — int32 на стеке, ячейка i16) */
    QT_STR = 1,   /* строка (идентификатор qstr на стеке) */
    QT_VOID = 2
} q_type;

/* Токены */
typedef enum {
    TK_EOF = 0,
    TK_NUM,        /* целое число */
    TK_STR,        /* строковый литерал */
    TK_IDENT,      /* идентификатор */
    /* ключевые слова */
    TK_INT, TK_STR_KW, TK_FN, TK_IF, TK_ELSE, TK_WHILE, TK_RETURN,
    TK_PRINT, TK_BREAK, TK_CONTINUE, TK_EXIT, TK_TRUE, TK_FALSE,
    /* операторы и пунктуация */
    TK_ASSIGN,     /* = */
    TK_EQ, TK_NE, TK_LT, TK_LE, TK_GT, TK_GE,
    TK_AND, TK_OR, TK_NOT,
    TK_PLUS, TK_MINUS, TK_STAR, TK_SLASH, TK_PERCENT,
    TK_LPAREN, TK_RPAREN, TK_LBRACE, TK_RBRACE,
    TK_COMMA, TK_SEMI, TK_COLON
} q_tok_kind;

typedef struct {
    q_tok_kind kind;
    int32_t  num;      /* TK_NUM */
    char     text[QCC_MAX_STR]; /* TK_IDENT / TK_STR (раскодированный) */
    int      line;     /* строка исходника (для сообщений об ошибках) */
} q_token;

/* --- AST --- */
typedef struct q_expr q_expr;
typedef struct q_stmt q_stmt;

typedef struct {
    q_expr **items;
    int count;
} q_expr_list;

typedef struct {
    char  name[QCC_MAX_STR];
    q_type type;
} q_param;

struct q_expr {
    int kind;           /* EK_* */
    q_type type;        /* тип выражения (после разбора/проверки) */
    int32_t num;        /* EK_NUM */
    char *text;         /* EK_STR: данные литерала; EK_VAR/EK_CALL: имя */
    q_expr *a, *b;      /* операнды */
    q_expr_list *args;  /* EK_CALL */
    int line;
};

/* kind выражения */
#define EK_NUM   1
#define EK_STR   2
#define EK_VAR   3   /* глобальная/локальная переменная: num — индекс ячейки vars[] */
#define EK_CALL  4   /* вызов функции или встроенной операции (text — имя) */
#define EK_BIN   5   /* бинарная операция: код операции хранится в num */
#define EK_UN    6   /* унарная операция: код операции хранится в num */
#define EK_PARAM 7   /* параметр функции: num — индекс аргумента кадра (OP_LOADL) */
#define BOP_ADD  1
#define BOP_SUB  2
#define BOP_MUL  3
#define BOP_DIV  4
#define BOP_MOD  5
#define BOP_EQ   6
#define BOP_NE   7
#define BOP_LT   8
#define BOP_LE   9
#define BOP_GT   10
#define BOP_GE   11
#define BOP_AND  12
#define BOP_OR   13

/* унарные операции */
#define UOP_NEG  20
#define UOP_NOT  21

struct q_stmt {
    int kind;           /* SK_* */
    int line;
    /* SK_DECL / SK_ASSIGN */
    char *name;
    q_type type;        /* для SK_DECL: тип из объявления */
    int slot;           /* индекс ячейки vars[] (SK_DECL — объявляемая
                         * переменная, SK_ASSIGN — цель присваивания) */
    q_expr *init;       /* SK_DECL: инициализатор или NULL */
    q_expr *value;      /* SK_ASSIGN */
    /* SK_IF */
    q_expr *cond;
    q_stmt *then_b, *else_b;
    /* SK_WHILE */
    q_stmt *body;
    /* SK_RETURN */
    q_expr *ret;
    /* SK_PRINT */
    q_expr *out;
    /* SK_EXIT */
    q_expr *code;
    /* SK_BLOCK */
    q_stmt *next;       /* следующая инструкция в блоке */
};

/* kind инструкции */
#define SK_DECL    1
#define SK_ASSIGN  2
#define SK_IF      3
#define SK_WHILE   4
#define SK_RETURN  5
#define SK_PRINT   6
#define SK_EXIT    7
#define SK_BREAK   8
#define SK_CONTINUE 9
#define SK_BLOCK   10
#define SK_EXPR    11  /* выражение-инструкция (результат отбрасывается) */

typedef struct {
    char name[QCC_MAX_STR];   /* имя функции (main хранится в main_body) */
    q_param params[QCC_MAX_PARAMS];
    int nparams;
    q_type rettype;
    q_stmt *body;
    int line;
} q_func;

typedef struct {
    char name[QCC_MAX_STR];
    q_type type;
    q_expr *init;       /* NULL — инициализация нулём/пустой строкой */
    int is_local;       /* локал, отображённый компилятором в общую ячейку */
    int slot;           /* индекс ячейки в globals */
    int func;           /* индекс функции-владельца (-1 — глобальная) */
} q_var;

typedef struct {
    q_var vars[QCC_MAX_GLOBALS];
    int nvars;
    q_func funcs[QCC_MAX_FUNCS];
    int nfuncs;
    q_stmt *main_body;  /* тело main(), если объявлено как fn main() */
} q_program;

/* --- Таблица встроенных операций ---
 * Имя, минимальное/максимальное число аргументов, типы аргументов и результата.
 * builtin_kind — код для эмиттера. */
typedef struct {
    const char *name;
    int nargs;              /* фиксированное число аргументов */
    q_type a1, a2, a3;      /* типы аргументов (QT_VOID — не используется) */
    q_type ret;
    int builtin_kind;       /* BK_* */
} q_builtin;

#define BK_LEN     1   /* len(s) -> int */
#define BK_CHAR    2   /* char(s, i) -> int */
#define BK_SUBSTR  3   /* substr(s, start, len) -> str */
#define BK_FIND    4   /* find(hay, needle, from) -> int */
#define BK_CAT     5   /* cat(a, b) -> str */
#define BK_ITOA    6   /* itoa(v) -> str */
#define BK_LOWER   7   /* lower(s) -> str */
#define BK_CMP     8   /* cmp(a, b) -> int */
#define BK_RANDOM  9   /* random(n) -> int, только константа */
#define BK_MARK    10  /* mark() -> int */
#define BK_RELEASE 11  /* release(m) */
#define BK_READLN  12  /* readln() -> str */

/* Таблица встроенных операций и поиск по имени (определяются в parse.c,
 * используются эмиттером для разбора EK_CALL). */
extern const q_builtin q_builtins[];
extern const int q_nbuiltins;
const q_builtin *q_builtin_find(const char *name);

/* --- Прототипы модулей --- */

/* lex.c */
int  qcc_lex(const char *src, size_t srclen, q_token *toks, int maxtoks,
             const char **err);

/* parse.c */
int  qcc_parse(q_token *toks, q_program *prog, const char **err);

/* emit.c */
int  qcc_emit(q_program *prog, uint8_t *out, size_t *outlen,
              const char **err);
/* Читаемый листинг байткода в буфер (для --dump). Возвращает длину. */
int  qcc_disasm(const uint8_t *img, size_t size, char *buf, size_t buflen);

/* main.c */
int  qcc_main(int argc, char **argv);

#endif /* QCC_H */
