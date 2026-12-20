/* parse.c — парсер языка QUEST: токены -> AST (q_program).
 *
 * Рекурсивный спуск без динамической памяти: узлы AST выделяются из
 * статических пулов (bump-аллокатор). Имена и строковые литералов ссылаются
 * прямо на буферы токенов лексера (q_token.text), которые живут всё время
 * компиляции.
 *
 * Ограничения языка (осознанные, для ретро-ВМ):
 *   - параметры функции читаются из кадра вызова (OP_LOADL), присваивание
 *     параметру запрещено;
 *   - локальные переменные отображаются в общие ячейки vars[], поэтому
 *     рекурсия с локальными переменными не поддерживается;
 *   - аргумент exit и параметр random() должны быть константами.
 */
#include <stdio.h>
#include <string.h>

#include "qcc.h"

/* --- Пулы AST (bump-аллокаторы) --- */
#define QP_EXPRS  8192
#define QP_STMTS  4096
#define QP_LISTS  1024
#define QP_ITEMS  8192
#define QP_SCOPE  600

static q_expr      expr_pool[QP_EXPRS];
static int          expr_top;
static q_stmt       stmt_pool[QP_STMTS];
static int          stmt_top;
static q_expr_list  list_pool[QP_LISTS];
static int          list_top;
static q_expr      *item_pool[QP_ITEMS];
static int          item_top;

/* Запись стека видимости: параметр или переменная текущей области. */
typedef struct {
    char    name[QCC_MAX_STR];
    q_type  type;
    int     is_param; /* 1 — параметр функции (кадр вызова) */
    int     pidx;     /* индекс аргумента кадра */
    int     slot;     /* индекс ячейки vars[] (для переменных) */
} scope_ent;

/* Состояние парсера на время одного вызова qcc_parse(). */
static struct {
    q_token *toks;
    int  pos;
    q_program *prog;
    const char **err;
    int  failed;
    char errbuf[QCC_MAX_STR + 64];
    int  cur_func;   /* индекс текущей функции в prog->funcs, -1 — нет */
    int  loop_depth; /* глубина циклов (для break/continue) */
    int  scope_top;  /* вершина scope_stack */
    scope_ent scope[QP_SCOPE];
} P;

static char pfail_buf[QCC_MAX_STR + 64];

static void pfail(int line, const char *msg)
{
    if (P.failed)
        return; /* сообщаем первую ошибку */
    snprintf(pfail_buf, sizeof pfail_buf, "строка %d: %s", line, msg);
    P.failed = 1;
    *P.err = pfail_buf;
}

/* --- Хелперы токенов --- */
static q_token *cur(void)  { return &P.toks[P.pos]; }
static q_tok_kind peek(int k)
{
    int i = P.pos + k;
    return (i < QCC_MAX_TOK) ? P.toks[i].kind : TK_EOF;
}
static q_token *advance(void)
{
    q_token *t = &P.toks[P.pos];
    if (t->kind != TK_EOF && P.pos + 1 < QCC_MAX_TOK)
        P.pos++;
    return t;
}
static int accept(q_tok_kind k)
{
    if (cur()->kind == k) { advance(); return 1; }
    return 0;
}
static int expect(q_tok_kind k, const char *what)
{
    if (cur()->kind != k) {
        pfail(cur()->line, what);
        return 0;
    }
    advance();
    return 1;
}

/* Ожидаемый идентификатор; его текст возвращается через *name. */
static int expect_ident(char **name)
{
    q_token *t = cur();
    if (t->kind != TK_IDENT) {
        pfail(t->line, "ожидался идентификатор");
        return 0;
    }
    *name = t->text;
    advance();
    return 1;
}

/* --- Выделенные узлы AST --- */
static q_expr *new_expr(int kind, int line)
{
    q_expr *e;
    if (expr_top >= QP_EXPRS) { pfail(line, "слишком сложная программа"); return NULL; }
    e = &expr_pool[expr_top++];
    memset(e, 0, sizeof *e);
    e->kind = kind;
    e->line = line;
    return e;
}

static q_stmt *new_stmt(int kind, int line)
{
    q_stmt *s;
    if (stmt_top >= QP_STMTS) { pfail(line, "слишком много инструкций"); return NULL; }
    s = &stmt_pool[stmt_top++];
    memset(s, 0, sizeof *s);
    s->kind = kind;
    s->line = line;
    return s;
}

static q_expr_list *new_list(int line)
{
    q_expr_list *l;
    if (list_top >= QP_LISTS) { pfail(line, "слишком много списков выражений"); return NULL; }
    l = &list_pool[list_top++];
    memset(l, 0, sizeof *l);
    return l;
}

/* Добавить выражение в список аргументов.
 * Списки используются только для аргументов вызова (<= QCC_MAX_ARGS),
 * поэтому при первом добавлении выделяем блок фиксированной ёмкости
 * и переиспользуем его; указатель l->items не переназначается. */
#define LIST_CAP QCC_MAX_ARGS

static void list_add(q_expr_list *l, q_expr *e, int line)
{
    if (l == NULL)
        return;
    if (l->count == 0) {
        if (item_top + LIST_CAP > QP_ITEMS) {
            pfail(line, "слишком много аргументов");
            return;
        }
        l->items = (q_expr **)&item_pool[item_top];
        item_top += LIST_CAP;
    } else if (l->count >= LIST_CAP) {
        pfail(line, "слишком много аргументов");
        return;
    }
    l->items[l->count++] = e;
}

/* --- Стек видимости --- */
static scope_ent *scope_push(const char *name, q_type type, int is_param,
                             int pidx, int slot)
{
    scope_ent *se;
    if (P.scope_top >= QP_SCOPE) { pfail(cur()->line, "слишком много переменных"); return NULL; }
    se = &P.scope[P.scope_top++];
    memset(se, 0, sizeof *se);
    strncpy(se->name, name, QCC_MAX_STR - 1);
    se->type = type;
    se->is_param = is_param;
    se->pidx = pidx;
    se->slot = slot;
    return se;
}

static void scope_pop_to(int mark) { P.scope_top = mark; }

/* Поиск в видимости: сначала параметры, потом переменные (сверху вниз). */
static scope_ent *scope_find(const char *name)
{
    int i;
    for (i = P.scope_top - 1; i >= 0; i--) {
        if (strcmp(P.scope[i].name, name) == 0)
            return &P.scope[i];
    }
    return NULL;
}

/* --- Таблица встроенных операций --- */
const q_builtin q_builtins[] = {
    { "len",     1, QT_STR,  QT_VOID, QT_VOID, QT_INT,  BK_LEN     },
    { "char",    2, QT_STR,  QT_INT,  QT_VOID, QT_INT,  BK_CHAR    },
    { "substr",  3, QT_STR,  QT_INT,  QT_INT,  QT_STR,  BK_SUBSTR  },
    { "find",    3, QT_STR,  QT_STR,  QT_INT,  QT_INT,  BK_FIND    },
    { "cat",     2, QT_STR,  QT_STR,  QT_VOID, QT_STR,  BK_CAT     },
    { "itoa",    1, QT_INT,  QT_VOID, QT_VOID, QT_STR,  BK_ITOA    },
    { "lower",   1, QT_STR,  QT_VOID, QT_VOID, QT_STR,  BK_LOWER   },
    { "cmp",     2, QT_STR,  QT_STR,  QT_VOID, QT_INT,  BK_CMP     },
    { "random",  1, QT_INT,  QT_VOID, QT_VOID, QT_INT,  BK_RANDOM  },
    { "mark",    0, QT_VOID, QT_VOID, QT_VOID, QT_INT,  BK_MARK    },
    { "release", 1, QT_INT,  QT_VOID, QT_VOID, QT_VOID, BK_RELEASE },
    { "readln",  0, QT_VOID, QT_VOID, QT_VOID, QT_STR,  BK_READLN  }
};

const int q_nbuiltins = (int)(sizeof q_builtins / sizeof q_builtins[0]);

const q_builtin *q_builtin_find(const char *name)
{
    int i;
    for (i = 0; i < q_nbuiltins; i++)
        if (strcmp(q_builtins[i].name, name) == 0)
            return &q_builtins[i];
    return NULL;
}

/* Ошибка с именем проблемного идентификатора в тексте сообщения. */
static void pfail_named(int line, const char *name, const char *what)
{
    if (P.failed)
        return;
    snprintf(pfail_buf, sizeof pfail_buf, "строка %d: %s '%s'", line, what, name);
    P.failed = 1;
    *P.err = pfail_buf;
}

/* Глобальная переменная по имени (is_local == 0), NULL если не найдена. */
static q_var *global_find(const char *name)
{
    int i;
    for (i = 0; i < P.prog->nvars; i++) {
        q_var *v = &P.prog->vars[i];
        if (v->is_local == 0 && strcmp(v->name, name) == 0)
            return v;
    }
    return NULL;
}

/* Индекс функции по имени в prog->funcs, -1 если не найдена. */
static int func_find(const char *name)
{
    int i;
    for (i = 0; i < P.prog->nfuncs; i++)
        if (strcmp(P.prog->funcs[i].name, name) == 0)
            return i;
    return -1;
}

/* Выделить следующую свободную ячейку vars[].
 * Возвращает индекс ячейки или -1 при переполнении. */
static int alloc_slot(int is_local, int func, q_type type,
                      const char *name, int line)
{
    q_program *prog = P.prog;
    q_var *v;
    if (prog->nvars >= QCC_MAX_GLOBALS) {
        pfail_named(line, name, "слишком много переменных");
        return -1;
    }
    v = &prog->vars[prog->nvars];
    memset(v, 0, sizeof *v);
    strncpy(v->name, name, QCC_MAX_STR - 1);
    v->name[QCC_MAX_STR - 1] = '\0';
    v->type = type;
    v->is_local = is_local;
    v->slot = prog->nvars;
    v->func = func;
    prog->nvars++;
    return v->slot;
}

/* Прочитать ключевое слово типа: int, str или идентификатор "void".
 * Продвигает *i; при ошибке не продвигает и возвращает QT_VOID. */
static q_type scan_type(int *i, const char *ctx)
{
    const q_token *t = &P.toks[*i];
    q_type ty;
    if (t->kind == TK_INT)
        ty = QT_INT;
    else if (t->kind == TK_STR_KW)
        ty = QT_STR;
    else if (t->kind == TK_IDENT && strcmp(t->text, "void") == 0)
        ty = QT_VOID;
    else {
        pfail(t->line, ctx);
        return QT_VOID;
    }
    (*i)++;
    return ty;
}

/* --- Pass 1: предварительное сканирование сигнатур и глобалов ---
 * Обходит токеновый поток и регистрирует в prog:
 *   - сигнатуры всех функций (имя, параметры, тип возврата);
 *   - глобальные переменные (имя, тип, слот vars[]).
 * Тела функций пропускаются с подсчётом баланса фигурных скобок,
 * инициализаторы глобалов — до ';' с учётом баланса круглых скобок.
 * Это позволяет pass 2 разрешать любые прямые ссылки (функции и
 * переменные объявлены в любом порядке). */
static void prescan(q_program *prog)
{
    int i = 0;
    while (P.toks[i].kind != TK_EOF) {
        const q_token *t = &P.toks[i];
        int j;

        if (t->kind == TK_FN) {
            char name[QCC_MAX_STR];
            char pnames[QCC_MAX_PARAMS][QCC_MAX_STR];
            q_type ptypes[QCC_MAX_PARAMS];
            int nparams = 0;
            q_type rettype = QT_VOID;
            int k;

            j = i + 1;
            if (P.toks[j].kind != TK_IDENT) {
                pfail(P.toks[j].line, "ожидалось имя функции после 'fn'");
                return;
            }
            strncpy(name, P.toks[j].text, QCC_MAX_STR - 1);
            name[QCC_MAX_STR - 1] = '\0';
            j++;

            if (P.toks[j].kind != TK_LPAREN) {
                pfail(P.toks[j].line, "ожидалась '(' после имени функции");
                return;
            }
            j++;
            if (P.toks[j].kind != TK_RPAREN) {
                for (;;) {
                    if (nparams >= QCC_MAX_PARAMS) {
                        pfail(P.toks[j].line, "слишком много параметров");
                        return;
                    }
                    if (P.toks[j].kind != TK_IDENT) {
                        pfail(P.toks[j].line, "ожидалось имя параметра");
                        return;
                    }
                    strncpy(pnames[nparams], P.toks[j].text, QCC_MAX_STR - 1);
                    pnames[nparams][QCC_MAX_STR - 1] = '\0';
                    j++;
                    if (P.toks[j].kind != TK_COLON) {
                        pfail(P.toks[j].line, "ожидался ':' после имени параметра");
                        return;
                    }
                    j++;
                    ptypes[nparams] = scan_type(&j, "ожидался тип параметра");
                    if (P.failed)
                        return;
                    nparams++;
                    if (P.toks[j].kind == TK_COMMA) {
                        j++;
                    } else if (P.toks[j].kind == TK_RPAREN) {
                        j++;
                        break;
                    } else {
                        pfail(P.toks[j].line,
                              "ожидалась ',' или ')' в списке параметров");
                        return;
                    }
                }
            } else {
                j++;
            }

            /* Необязательный тип возврата: ': type'. */
            if (P.toks[j].kind == TK_COLON) {
                j++;
                rettype = scan_type(&j, "ожидался тип возврата");
                if (P.failed)
                    return;
            }

            if (strcmp(name, "main") == 0) {
                /* main() — точка входа: без параметров и без возврата.
                 * В funcs[] не попадает; тело разбирается в pass 2. */
                if (nparams != 0) {
                    pfail(t->line, "main() не должен иметь параметров");
                    return;
                }
                if (rettype != QT_VOID) {
                    pfail(t->line, "main() не должен возвращать значение");
                    return;
                }
            } else {
                int fi;
                if (func_find(name) != -1) {
                    pfail_named(t->line, name, "функция уже объявлена");
                    return;
                }
                if (prog->nfuncs >= QCC_MAX_FUNCS) {
                    pfail_named(t->line, name, "слишком много функций");
                    return;
                }
                fi = prog->nfuncs++;
                memset(&prog->funcs[fi], 0, sizeof(q_func));
                strncpy(prog->funcs[fi].name, name, QCC_MAX_STR - 1);
                prog->funcs[fi].name[QCC_MAX_STR - 1] = '\0';
                prog->funcs[fi].nparams = nparams;
                prog->funcs[fi].rettype = rettype;
                prog->funcs[fi].line = t->line;
                for (k = 0; k < nparams; k++) {
                    strncpy(prog->funcs[fi].params[k].name,
                            pnames[k], QCC_MAX_STR - 1);
                    prog->funcs[fi].params[k].type = ptypes[k];
                }
            }

            /* Пропуск тела: от '{' до парной '}'. */
            if (P.toks[j].kind != TK_LBRACE) {
                pfail(P.toks[j].line, "ожидалась '{' перед телом функции");
                return;
            }
            {
                int depth = 1;
                j++;
                while (depth > 0) {
                    if (P.toks[j].kind == TK_EOF) {
                        pfail(t->line, "незакрытая фигурная скобка в теле функции");
                        return;
                    }
                    if (P.toks[j].kind == TK_LBRACE)
                        depth++;
                    else if (P.toks[j].kind == TK_RBRACE)
                        depth--;
                    j++;
                }
            }
            i = j;
            continue;
        }

        if (t->kind == TK_INT || t->kind == TK_STR_KW) {
            /* Глобальное объявление: type name [= init]; */
            q_type type = (t->kind == TK_INT) ? QT_INT : QT_STR;
            char name[QCC_MAX_STR];

            j = i + 1;
            if (P.toks[j].kind != TK_IDENT) {
                pfail(P.toks[j].line, "ожидалось имя переменной");
                return;
            }
            strncpy(name, P.toks[j].text, QCC_MAX_STR - 1);
            name[QCC_MAX_STR - 1] = '\0';
            j++;

            if (global_find(name) != NULL) {
                pfail_named(t->line, name, "переменная уже объявлена");
                return;
            }
            if (alloc_slot(0, -1, type, name, t->line) < 0)
                return;

            /* Пропуск инициализатора: до ';' при нулевом балансе скобок.
             *AST инициализатора разбирает pass 2. */
            if (P.toks[j].kind == TK_ASSIGN) {
                int depth = 0;
                j++;
                while (P.toks[j].kind != TK_EOF) {
                    if (P.toks[j].kind == TK_LPAREN)
                        depth++;
                    else if (P.toks[j].kind == TK_RPAREN)
                        depth--;
                    else if (P.toks[j].kind == TK_SEMI && depth == 0)
                        break;
                    j++;
                }
                if (P.toks[j].kind != TK_SEMI) {
                    pfail(t->line, "незавершённое объявление переменной");
                    return;
                }
            }
            if (P.toks[j].kind != TK_SEMI) {
                pfail(P.toks[j].line, "ожидалась ';' после объявления");
                return;
            }
            j++;
            i = j;
            continue;
        }

        /* Прочие токены верхнего уровня игнорируются здесь;
         * строгая проверка — в pass 2. */
        i++;
    }
}

/* --- Pass 2: разбор выражений ---
 * Приоритет операций (снизу вверх):
 *   ||  ->  &&  ->  == !=  ->  < <= > >=  ->  + -  ->  * / %  ->  унарные
 *     ->  атомарное выражение.
 * Узел EK_BIN хранит код операции в num, левый операнд в a, правый в b;
 * тип результата вычисляется при разборе и попадает в type. */

static q_expr *parse_expr(void); /* рекурсивный вызов из скобок */
static int is_const(q_expr *e);  /* проверка константности (определена ниже) */

/* Имена операций для сообщений об ошибках. */
static const char *bop_name(int op)
{
    switch (op) {
        case BOP_ADD: return "+";
        case BOP_SUB: return "-";
        case BOP_MUL: return "*";
        case BOP_DIV: return "/";
        case BOP_MOD: return "%";
        case BOP_EQ:  return "==";
        case BOP_NE:  return "!=";
        case BOP_LT:  return "<";
        case BOP_LE:  return "<=";
        case BOP_GT:  return ">";
        case BOP_GE:  return ">=";
        case BOP_AND: return "&&";
        case BOP_OR:  return "||";
        default:      return "?";
    }
}

static const char *type_name(q_type ty)
{
    switch (ty) {
        case QT_INT:  return "int";
        case QT_STR:  return "str";
        case QT_VOID: return "void";
        default:      return "?";
    }
}

/* Тип результата бинарной операции; при несовместимых типах сообщает
 * об ошибке и возвращает QT_VOID. Деление/остаток от константного нуля
 * запрещены на этапе компиляции. */
static q_type bin_type(int op, q_expr *a, q_expr *b, int line)
{
    if (!a || !b)
        return QT_VOID; /* ошибку уже сообщил аллокатор */
    switch (op) {
        case BOP_ADD:
            if (a->type == QT_INT && b->type == QT_INT)
                return QT_INT;
            if (a->type == QT_STR && b->type == QT_STR)
                return QT_STR; /* '+' перегружен: конкатенация строк */
            break;
        case BOP_SUB:
        case BOP_MUL:
        case BOP_DIV:
        case BOP_MOD:
            if (a->type == QT_INT && b->type == QT_INT) {
                if ((op == BOP_DIV || op == BOP_MOD) &&
                    b->kind == EK_NUM && b->num == 0) {
                    pfail(line, "деление на ноль в константном выражении");
                    return QT_VOID;
                }
                return QT_INT;
            }
            break;
        case BOP_EQ:
        case BOP_NE:
        case BOP_LT:
        case BOP_LE:
        case BOP_GT:
        case BOP_GE:
            if (a->type == b->type &&
                (a->type == QT_INT || a->type == QT_STR))
                return QT_INT;
            break;
        case BOP_AND:
        case BOP_OR:
            if (a->type == QT_INT && b->type == QT_INT)
                return QT_INT;
            break;
        default:
            break;
    }
    {
        char msg[160];
        snprintf(msg, sizeof msg,
                 "операция '%s': несовместимые типы '%s' и '%s'",
                 bop_name(op), type_name(a->type), type_name(b->type));
        pfail(line, msg);
    }
    return QT_VOID;
}

/* Собрать узел бинарной операции: проверить типы, создать EK_BIN. */
static q_expr *bin_node(int op, q_expr *lhs, q_expr *rhs, int line)
{
    q_expr *e;
    q_type ty;
    if (!lhs || !rhs || P.failed)
        return NULL;
    ty = bin_type(op, lhs, rhs, line);
    if (ty == QT_VOID)
        return NULL;
    e = new_expr(EK_BIN, line);
    if (!e)
        return NULL;
    e->num = op;
    e->type = ty;
    e->a = lhs;
    e->b = rhs;
    return e;
}

/* Разбор списка аргументов вызова в круглых скобках: expr {, expr}.
 * Возвращает список или NULL при ошибке/нехватке ')'. */
static q_expr_list *parse_args(int line)
{
    q_expr_list *l = new_list(line);
    int ok = 1;
    if (!l)
        return NULL;
    if (!expect(TK_LPAREN, "ожидалась '(' в списке аргументов"))
        return NULL;
    if (cur()->kind != TK_RPAREN) {
        for (;;) {
            q_expr *e = parse_expr();
            if (!e || P.failed) {
                ok = 0;
                break;
            }
            list_add(l, e, line);
            if (l->count >= QCC_MAX_ARGS) {
                pfail(line, "слишком много аргументов вызова");
                ok = 0;
                break;
            }
            if (cur()->kind == TK_COMMA) {
                advance();
                continue;
            }
            break;
        }
    }
    if (ok && !expect(TK_RPAREN, "ожидалась ')' в списке аргументов"))
        ok = 0;
    return ok ? l : NULL;
}

/* Узел вызова встроенной операции: проверка числа и типов аргументов.
 * bi->a1/a2/a3 описывают аргументы (QT_VOID — аргумент не ожидается);
 * li->items — разобранные выражения, li->count — их число. */
static q_expr *parse_call_builtin(const q_builtin *bi, q_token *id)
{
    q_expr_list *l = parse_args(id->line);
    q_expr *e;
    int i;
    if (!l)
        return NULL;
    if (l->count != bi->nargs) {
        char msg[96];
        snprintf(msg, sizeof msg,
                 "у операции '%s' должно быть %d аргумент(ов), найдено %d",
                 bi->name, bi->nargs, l->count);
        pfail(id->line, msg);
        return NULL;
    }
    for (i = 0; i < l->count; i++) {
        q_type want;
        switch (i) {
            case 0:  want = bi->a1; break;
            case 1:  want = bi->a2; break;
            default: want = bi->a3; break;
        }
        if (want == QT_VOID) {
            /* лишний аргумент: nargs заведомо не совпал бы, но проверим */
            continue;
        }
        if (l->items[i]->type != want) {
            char msg[96];
            snprintf(msg, sizeof msg,
                     "аргумент %d функции '%s': ожидался '%s', получен '%s'",
                     i + 1, bi->name, type_name(want),
                     type_name(l->items[i]->type));
            pfail(id->line, msg);
            return NULL;
        }
    }
    if (bi->builtin_kind == BK_RANDOM && l->count > 0 &&
        !is_const(l->items[0])) {
        pfail(id->line, "аргумент random() должен быть константой");
        return NULL;
    }
    e = new_expr(EK_CALL, id->line);
    if (!e)
        return NULL;
    e->num = bi->builtin_kind;
    e->text = id->text;
    e->args = l;
    e->type = bi->ret;
    return e;
}

/* Узел вызова пользовательской функции: число аргументов и типы
 * совпадают с сигнатурой из pass 1 (проверяются жёстко). */
static q_expr *parse_call_func(int fi, q_token *id)
{
    q_func *f = &P.prog->funcs[fi];
    q_expr_list *l = parse_args(id->line);
    q_expr *e;
    int i;
    if (!l)
        return NULL;
    if (l->count != f->nparams) {
        char msg[96];
        snprintf(msg, sizeof msg,
                 "функция '%s' ожидает %d аргумент(ов), найдено %d",
                 f->name, f->nparams, l->count);
        pfail(id->line, msg);
        return NULL;
    }
    for (i = 0; i < l->count; i++) {
        if (l->items[i]->type != f->params[i].type) {
            char msg[112];
            snprintf(msg, sizeof msg,
                     "аргумент %d функции '%s': ожидался '%s', получен '%s'",
                     i + 1, f->name, type_name(f->params[i].type),
                     type_name(l->items[i]->type));
            pfail(id->line, msg);
            return NULL;
        }
    }
    e = new_expr(EK_CALL, id->line);
    if (!e)
        return NULL;
    e->num = fi;
    e->text = id->text;
    e->args = l;
    e->type = f->rettype;
    return e;
}

/* Атомарное выражение: число, строковый литерал, true/false,
 * выражение в скобках или идентификатор (вызов/переменная/параметр). */
static q_expr *parse_primary(void)
{
    q_token *t = cur();
    q_expr *e;

    switch (t->kind) {
        case TK_NUM:
            e = new_expr(EK_NUM, t->line);
            if (!e)
                return NULL;
            e->num = t->num;
            e->type = QT_INT;
            advance();
            return e;

        case TK_STR:
            e = new_expr(EK_STR, t->line);
            if (!e)
                return NULL;
            e->text = t->text; /* буфер токена жив до конца компиляции */
            e->type = QT_STR;
            advance();
            return e;

        case TK_TRUE:
        case TK_FALSE:
            e = new_expr(EK_NUM, t->line);
            if (!e)
                return NULL;
            e->num = (t->kind == TK_TRUE) ? 1 : 0;
            e->type = QT_INT;
            advance();
            return e;

        case TK_LPAREN: {
            q_expr *inner;
            advance();
            inner = parse_expr();
            if (!inner || P.failed)
                return NULL;
            if (!expect(TK_RPAREN, "ожидалась ')'"))
                return NULL;
            return inner;
        }

        case TK_IDENT: {
            q_token *id = t;
            const q_builtin *bi;
            scope_ent *se;
            q_var *v;
            int fi;

            advance();
            if (cur()->kind == TK_LPAREN) {
                /* вызов: сначала встроенные операции, потом функции */
                bi = q_builtin_find(id->text);
                if (bi)
                    return parse_call_builtin(bi, id);
                fi = func_find(id->text);
                if (fi >= 0)
                    return parse_call_func(fi, id);
                pfail_named(id->line, id->text,
                            "вызов неизвестной функции или операции");
                return NULL;
            }
            se = scope_find(id->text);
            if (se) {
                e = new_expr(se->is_param ? EK_PARAM : EK_VAR, id->line);
                if (!e)
                    return NULL;
                e->num = se->is_param ? se->pidx : se->slot;
                e->type = se->type;
                e->text = id->text; /* имя нужно парсеру присваивания */
                return e;
            }
            v = global_find(id->text);
            if (v) {
                e = new_expr(EK_VAR, id->line);
                if (!e)
                    return NULL;
                e->num = v->slot;
                e->type = v->type;
                e->text = v->name;
                return e;
            }
            pfail_named(id->line, id->text, "неизвестный идентификатор");
            return NULL;
        }

        default:
            pfail(t->line, "ожидалось выражение");
            return NULL;
    }
}

/* Унарные операции: '-' и '!' (только для int). */
static q_expr *parse_unary(void)
{
    const q_token *t = cur();
    q_expr *a, *e;
    int uop;

    if (t->kind == TK_MINUS)
        uop = UOP_NEG;
    else if (t->kind == TK_NOT)
        uop = UOP_NOT;
    else
        return parse_primary();

    advance();
    a = parse_unary();
    if (!a || P.failed)
        return NULL;
    if (a->type != QT_INT) {
        pfail(t->line, uop == UOP_NEG
                      ? "оператор '-' применим только к типу 'int'"
                      : "оператор '!' применим только к типу 'int'");
        return NULL;
    }
    e = new_expr(EK_UN, t->line);
    if (!e)
        return NULL;
    e->num = uop;
    e->a = a;
    e->type = QT_INT;
    return e;
}

/* Уровни приоритета (снизу вверх): Mul/Div/Mod → Add/Sub →
 * сравнения → ==/!= → && → ||. Каждый уровень собирает левостороннюю
 * цепочку узлов одного приоритета. */
static q_expr *parse_mul(void)
{
    q_expr *lhs = parse_unary();
    int line;
    while (lhs && !P.failed) {
        int op;
        switch (cur()->kind) {
            case TK_STAR:    op = BOP_MUL; break;
            case TK_SLASH:   op = BOP_DIV; break;
            case TK_PERCENT: op = BOP_MOD; break;
            default:         return lhs;
        }
        line = cur()->line;
        advance();
        lhs = bin_node(op, lhs, parse_unary(), line);
        if (!lhs)
            return NULL;
    }
    return lhs;
}

static q_expr *parse_add(void)
{
    q_expr *lhs = parse_mul();
    int line;
    while (lhs && !P.failed) {
        int op;
        switch (cur()->kind) {
            case TK_PLUS:  op = BOP_ADD; break;
            case TK_MINUS: op = BOP_SUB; break;
            default:       return lhs;
        }
        line = cur()->line;
        advance();
        lhs = bin_node(op, lhs, parse_mul(), line);
        if (!lhs)
            return NULL;
    }
    return lhs;
}

static q_expr *parse_rel(void)
{
    q_expr *lhs = parse_add();
    int line;
    while (lhs && !P.failed) {
        int op;
        switch (cur()->kind) {
            case TK_LT: op = BOP_LT; break;
            case TK_LE: op = BOP_LE; break;
            case TK_GT: op = BOP_GT; break;
            case TK_GE: op = BOP_GE; break;
            default:    return lhs;
        }
        line = cur()->line;
        advance();
        lhs = bin_node(op, lhs, parse_add(), line);
        if (!lhs)
            return NULL;
    }
    return lhs;
}

static q_expr *parse_eq(void)
{
    q_expr *lhs = parse_rel();
    int line;
    while (lhs && !P.failed) {
        int op;
        switch (cur()->kind) {
            case TK_EQ: op = BOP_EQ; break;
            case TK_NE: op = BOP_NE; break;
            default:    return lhs;
        }
        line = cur()->line;
        advance();
        lhs = bin_node(op, lhs, parse_rel(), line);
        if (!lhs)
            return NULL;
    }
    return lhs;
}

static q_expr *parse_and(void)
{
    q_expr *lhs = parse_eq();
    int line;
    while (lhs && !P.failed) {
        if (cur()->kind != TK_AND)
            return lhs;
        line = cur()->line;
        advance();
        lhs = bin_node(BOP_AND, lhs, parse_eq(), line);
        if (!lhs)
            return NULL;
    }
    return lhs;
}

static q_expr *parse_or(void)
{
    q_expr *lhs = parse_and();
    int line;
    while (lhs && !P.failed) {
        if (cur()->kind != TK_OR)
            return lhs;
        line = cur()->line;
        advance();
        lhs = bin_node(BOP_OR, lhs, parse_and(), line);
        if (!lhs)
            return NULL;
    }
    return lhs;
}

/* Точка входа разбора выражения (совпадает с forward-объявлением). */
static q_expr *parse_expr(void)
{
    return parse_or();
}

/* --- Pass 2: инструкции --- */

static q_stmt *parse_stmt(void);
static q_stmt *parse_block(void);

/* Проверка «выражение — константа» (для аргумента exit и random()). */
static int is_const(q_expr *e)
{
    return e != NULL && e->kind == EK_NUM;
}

/* Объявление внутри тела функции: type name [= init];
 * Переменная получает ячейку vars[] (общую — см. ограничения в шапке). */
static q_stmt *parse_decl(void)
{
    q_token *t = cur();
    int i = P.pos;
    q_type type;
    q_stmt *s;
    char *name;
    int slot;

    type = scan_type(&i, "ожидался тип в объявлении");
    P.pos = i;
    if (P.failed)
        return NULL;
    if (!expect_ident(&name))
        return NULL;

    if (scope_find(name) != NULL) {
        pfail_named(t->line, name, "переменная уже объявлена");
        return NULL;
    }
    slot = alloc_slot(1, P.cur_func, type, name, t->line);
    if (slot < 0)
        return NULL;
    if (scope_push(name, type, 0, -1, slot) == NULL)
        return NULL;

    s = new_stmt(SK_DECL, t->line);
    if (!s)
        return NULL;
    s->name = name;
    s->type = type;
    s->slot = slot;

    if (accept(TK_ASSIGN)) {
        s->init = parse_expr();
        if (!s->init || P.failed)
            return NULL;
        if (s->init->type != type) {
            char msg[112];
            snprintf(msg, sizeof msg,
                     "инициализатор '%s': ожидался '%s', получен '%s'",
                     name, type_name(type), type_name(s->init->type));
            pfail(t->line, msg);
            return NULL;
        }
    }
    if (!expect(TK_SEMI, "ожидалась ';' после объявления"))
        return NULL;
    return s;
}

/* Присваивание (ident = expr;) либо выражение-инструкция.
 * Цель ищется в стеке видимости, затем среди глобалов; параметру
 * присваивать запрещено (ограничение языка). */
static q_stmt *parse_assign_or_expr(void)
{
    q_token *t = cur();
    q_stmt *s;

    if (t->kind == TK_IDENT && peek(1) == TK_ASSIGN) {
        const char *name = t->text;
        scope_ent *se;
        q_var *v;
        q_type aty;
        int slot;

        se = scope_find(name);
        if (se) {
            if (se->is_param) {
                pfail_named(t->line, name,
                            "нельзя присваивать параметру функции");
                return NULL;
            }
            slot = se->slot;
            aty = se->type;
        } else if ((v = global_find(name)) != NULL) {
            slot = v->slot;
            aty = v->type;
        } else {
            pfail_named(t->line, name, "неизвестная переменная");
            return NULL;
        }
        advance(); /* идентификатор */
        advance(); /* '=' */
        s = new_stmt(SK_ASSIGN, t->line);
        if (!s)
            return NULL;
        s->name = (char *)name;
        s->slot = slot;
        s->value = parse_expr();
        if (!s->value || P.failed)
            return NULL;
        if (s->value->type != aty) {
            char msg[112];
            snprintf(msg, sizeof msg,
                     "присваивание '%s': ожидался '%s', получен '%s'",
                     name, type_name(aty), type_name(s->value->type));
            pfail(t->line, msg);
            return NULL;
        }
        if (!expect(TK_SEMI, "ожидалась ';' после присваивания"))
            return NULL;
        return s;
    }

    /* Выражение-инструкция: результат отбрасывается (например, вызов).
     * Выражение храним в поле value. */
    s = new_stmt(SK_EXPR, t->line);
    if (!s)
        return NULL;
    s->value = parse_expr();
    if (!s->value || P.failed)
        return NULL;
    if (!expect(TK_SEMI, "ожидалась ';'"))
        return NULL;
    return s;
}

static q_stmt *parse_stmt(void)
{
    q_token *t = cur();
    q_stmt *s;

    switch (t->kind) {
        case TK_LBRACE:
            return parse_block();

        case TK_INT:
        case TK_STR_KW:
            return parse_decl();

        case TK_IF:
            s = new_stmt(SK_IF, t->line);
            if (!s)
                return NULL;
            advance();
            if (!expect(TK_LPAREN, "ожидалась '(' после 'if'"))
                return NULL;
            s->cond = parse_expr();
            if (!s->cond || P.failed)
                return NULL;
            if (s->cond->type != QT_INT) {
                pfail(t->line, "условие должно быть типа 'int'");
                return NULL;
            }
            if (!expect(TK_RPAREN, "ожидалась ')'"))
                return NULL;
            s->then_b = parse_stmt();
            if (!s->then_b || P.failed)
                return NULL;
            if (accept(TK_ELSE)) {
                s->else_b = parse_stmt();
                if (!s->else_b || P.failed)
                    return NULL;
            }
            return s;

        case TK_WHILE: {
            int mark;
            s = new_stmt(SK_WHILE, t->line);
            if (!s)
                return NULL;
            advance();
            if (!expect(TK_LPAREN, "ожидалась '(' после 'while'"))
                return NULL;
            s->cond = parse_expr();
            if (!s->cond || P.failed)
                return NULL;
            if (s->cond->type != QT_INT) {
                pfail(t->line, "условие цикла должно быть типа 'int'");
                return NULL;
            }
            if (!expect(TK_RPAREN, "ожидалась ')'"))
                return NULL;
            mark = P.loop_depth;
            P.loop_depth++;
            s->body = parse_stmt();
            P.loop_depth = mark;
            if (!s->body || P.failed)
                return NULL;
            return s;
        }

        case TK_RETURN: {
            q_type want;
            s = new_stmt(SK_RETURN, t->line);
            if (!s)
                return NULL;
            advance();
            want = (P.cur_func >= 0)
                       ? P.prog->funcs[P.cur_func].rettype
                       : QT_VOID; /* main() */
            if (cur()->kind != TK_SEMI) {
                s->ret = parse_expr();
                if (!s->ret || P.failed)
                    return NULL;
                if (want == QT_VOID) {
                    pfail(t->line,
                          P.cur_func >= 0
                              ? "функция не должна возвращать значение"
                              : "main() не должен возвращать значение");
                    return NULL;
                }
                if (s->ret->type != want) {
                    char msg[112];
                    snprintf(msg, sizeof msg,
                             "return: ожидался '%s', получен '%s'",
                             type_name(want), type_name(s->ret->type));
                    pfail(t->line, msg);
                    return NULL;
                }
            } else if (want != QT_VOID) {
                pfail(t->line, "функция должна вернуть значение");
                return NULL;
            }
            if (!expect(TK_SEMI, "ожидалась ';' после 'return'"))
                return NULL;
            return s;
        }

        case TK_PRINT:
            s = new_stmt(SK_PRINT, t->line);
            if (!s)
                return NULL;
            advance();
            s->out = parse_expr();
            if (!s->out || P.failed)
                return NULL;
            if (s->out->type != QT_STR) {
                pfail(t->line, "print() принимает значение типа 'str'");
                return NULL;
            }
            if (!expect(TK_SEMI, "ожидалась ';' после print"))
                return NULL;
            return s;

        case TK_EXIT:
            s = new_stmt(SK_EXIT, t->line);
            if (!s)
                return NULL;
            advance();
            if (cur()->kind != TK_SEMI) {
                s->code = parse_expr();
                if (!s->code || P.failed)
                    return NULL;
                if (s->code->type != QT_INT) {
                    pfail(t->line,
                          "аргумент exit() должен быть типа 'int'");
                    return NULL;
                }
                if (!is_const(s->code)) {
                    pfail(t->line,
                          "аргумент exit() должен быть константой");
                    return NULL;
                }
            }
            if (!expect(TK_SEMI, "ожидалась ';' после exit"))
                return NULL;
            return s;

        case TK_BREAK:
        case TK_CONTINUE:
            if (P.loop_depth == 0) {
                pfail(t->line,
                      t->kind == TK_BREAK
                          ? "'break' вне цикла"
                          : "'continue' вне цикла");
                return NULL;
            }
            s = new_stmt(t->kind == TK_BREAK ? SK_BREAK : SK_CONTINUE,
                         t->line);
            if (!s)
                return NULL;
            advance();
            if (!expect(TK_SEMI, "ожидалась ';'"))
                return NULL;
            return s;

        default:
            return parse_assign_or_expr();
    }
}

/* Блок '{ stmt... }': всегда возвращает SK_BLOCK (даже пустой),
 * дети связаны полем next; область видимости закрывается после '}'. */
static q_stmt *parse_block(void)
{
    int line = cur()->line;
    int mark = P.scope_top;
    q_stmt *blk, *tail = NULL;

    if (!expect(TK_LBRACE, "ожидалась '{'"))
        return NULL;
    blk = new_stmt(SK_BLOCK, line);
    if (!blk)
        return NULL;

    while (cur()->kind != TK_RBRACE && !P.failed) {
        q_stmt *st = parse_stmt();
        if (!st) {
            scope_pop_to(mark);
            return NULL;
        }
        if (tail)
            tail->next = st;
        else
            blk->next = st;
        tail = st;
    }
    if (!expect(TK_RBRACE, "ожидалась '}'")) {
        scope_pop_to(mark);
        return NULL;
    }
    scope_pop_to(mark);
    return blk;
}

/* --- Pass 2: тела функций и глобальные объявления --- */

/* Пропустить остаток сигнатуры (список параметров, тип возврата)
 * до '{'. Синтаксис сигнатуры уже проверен prescan-ом, поэтому
 * первый встреченный '{' — начало тела функции. */
static int skip_sig_to_lbrace(int line)
{
    while (cur()->kind != TK_LBRACE && cur()->kind != TK_EOF && !P.failed)
        advance();
    if (cur()->kind != TK_LBRACE) {
        pfail(line, "ожидалась '{' перед телом функции");
        return 0;
    }
    return 1;
}

/* Разобрать определение функции (вызывается при cur() == TK_FN).
 * Тело присваивается funcs[fi].body; для main() — prog->main_body.
 * Перед телом обнуляются стек видимости, loop_depth и cur_func;
 * параметры функции кладутся в стек видимости как is_param=1. */
static int parse_func_def(void)
{
    int line = cur()->line;
    char *name;
    q_stmt *blk;

    advance(); /* 'fn' */
    if (!expect_ident(&name))
        return 0;

    if (strcmp(name, "main") == 0) {
        if (P.prog->main_body != NULL) {
            pfail_named(line, name, "main() уже определён");
            return 0;
        }
        if (!skip_sig_to_lbrace(line))
            return 0;
        P.scope_top = 0;
        P.loop_depth = 0;
        P.cur_func = -1;
        blk = parse_block();
        P.cur_func = -1;
        if (!blk)
            return 0;
        P.prog->main_body = blk;
        return 1;
    }

    {
        int fi = func_find(name);
        int i;
        if (fi < 0) {
            pfail_named(line, name, "функция не зарегистрирована");
            return 0;
        }
        if (P.prog->funcs[fi].body != NULL) {
            pfail_named(line, name, "функция уже определена");
            return 0;
        }
        if (!skip_sig_to_lbrace(line))
            return 0;
        P.scope_top = 0;
        for (i = 0; i < P.prog->funcs[fi].nparams; i++) {
            if (scope_push(P.prog->funcs[fi].params[i].name,
                           P.prog->funcs[fi].params[i].type,
                           1, i, -1) == NULL)
                return 0;
        }
        P.loop_depth = 0;
        P.cur_func = fi;
        blk = parse_block();
        P.cur_func = -1;
        if (!blk)
            return 0;
        P.prog->funcs[fi].body = blk;
        return 1;
    }
}

/* Глобальное объявление в pass 2: type name [= init];
 * Слот vars[] уже выделен prescan-ом; здесь разбирается
 * инициализатор (пропущенный prescan-ом) и проставляется v->init. */
static int parse_global_decl(void)
{
    q_token *t = cur();
    int i = P.pos;
    q_type type;
    char *name;
    q_var *v;

    type = scan_type(&i, "ожидался тип в объявлении");
    if (P.failed)
        return 0;
    P.pos = i;
    if (!expect_ident(&name))
        return 0;

    v = global_find(name);
    if (v == NULL) {
        pfail_named(t->line, name, "переменная не зарегистрирована");
        return 0;
    }
    if (type != v->type) {
        char msg[112];
        snprintf(msg, sizeof msg,
                 "объявление '%s': ожидался тип '%s', получен '%s'",
                 name, type_name(v->type), type_name(type));
        pfail(t->line, msg);
        return 0;
    }

    if (accept(TK_ASSIGN)) {
        q_expr *e = parse_expr();
        if (!e || P.failed)
            return 0;
        if (e->type != v->type) {
            char msg[112];
            snprintf(msg, sizeof msg,
                     "инициализатор '%s': ожидался '%s', получен '%s'",
                     name, type_name(v->type), type_name(e->type));
            pfail(t->line, msg);
            return 0;
        }
        v->init = e;
    }
    if (!expect(TK_SEMI, "ожидалась ';' после объявления"))
        return 0;
    return 1;
}

/* --- Точка входа: два прохода по потоку токенов --- */

/* Разобрать весь поток токенов в AST программы.
 * Pass 1 (prescan) регистрирует сигнатуры функций и слоты глобальных
 * переменных; pass 2 разбирает тела функций и глобальные объявления
 * с инициализаторами. Возвращает 0 при успехе, -1 при ошибке
 * (первая ошибка записывается в *err). */
int qcc_parse(q_token *toks, q_program *prog, const char **err)
{
    const char *err_sink;
    int i;

    /* Сброс состояния парсера и пулов AST. */
    err_sink = NULL;
    P.toks = toks;
    P.pos = 0;
    P.prog = prog;
    P.err = err ? err : &err_sink;
    P.failed = 0;
    P.cur_func = -1;
    P.loop_depth = 0;
    P.scope_top = 0;
    expr_top = stmt_top = list_top = item_top = 0;

    memset(prog, 0, sizeof *prog);

    prescan(prog);
    if (P.failed)
        return -1;

    /* Pass 2: определения функций и глобальные объявления. */
    while (!P.failed && cur()->kind != TK_EOF) {
        q_tok_kind k = cur()->kind;
        if (k == TK_FN) {
            if (!parse_func_def())
                break;
        } else if (k == TK_INT || k == TK_STR_KW) {
            if (!parse_global_decl())
                break;
        } else {
            pfail(cur()->line,
                  "ожидалось определение функции или объявление "
                  "на верхнем уровне");
            break;
        }
    }
    if (P.failed)
        return -1;

    /* Проверки завершённости: main должен быть определён, каждая
     * зарегистрированная функция — иметь тело (иначе вызов повиснет). */
    if (prog->main_body == NULL) {
        snprintf(pfail_buf, sizeof pfail_buf,
                 "функция main() не определена");
        *P.err = pfail_buf;
        return -1;
    }
    for (i = 0; i < prog->nfuncs; i++) {
        if (prog->funcs[i].body == NULL) {
            snprintf(pfail_buf, sizeof pfail_buf,
                     "функция '%s' объявлена, но не определена",
                     prog->funcs[i].name);
            *P.err = pfail_buf;
            return -1;
        }
    }
    return 0;
}