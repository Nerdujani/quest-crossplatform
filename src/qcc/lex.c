/* lex.c — лексер (токенизатор) языка QUEST.
 *
 * Разбирает исходный текст на массив q_token. Поддерживает:
 *   - целочисленные литералы (без знака; унарный минус — на уровне парсера);
 *   - строковые литералы в двойных кавычках с экранированиями
 *     \n \t \r \\ \" ;
 *   - идентификаторы и ключевые слова;
 *   - операторы и пунктуацию (включая двухсимвольные ==, !=, <=, >=, &&, ||);
 *   - комментарии: // до конца строки и блочные (открыть-закрыть звёздочкой).
 *
 * Динамическая память не используется: текст токенов лежит внутри q_token.
 */
#include <stdio.h>
#include <string.h>

#include "qcc.h"

/* Буфер сообщения об ошибке (статический, на время одного вызова). */
static char lex_errbuf[QCC_MAX_STR + 64];

static void lex_fail(const char **err, int line, const char *msg)
{
    snprintf(lex_errbuf, sizeof lex_errbuf, "строка %d: %s", line, msg);
    *err = lex_errbuf;
}

static int is_ident_start(int c)
{
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_';
}

static int is_ident_char(int c)
{
    return is_ident_start(c) || (c >= '0' && c <= '9');
}

static int is_digit(int c)
{
    return c >= '0' && c <= '9';
}

/* Таблица ключевых слов. */
static const struct {
    const char *word;
    q_tok_kind  kind;
} q_keywords[] = {
    { "int",      TK_INT      },
    { "str",      TK_STR_KW   },
    { "fn",       TK_FN       },
    { "if",       TK_IF       },
    { "else",     TK_ELSE     },
    { "while",    TK_WHILE    },
    { "return",   TK_RETURN   },
    { "print",    TK_PRINT    },
    { "break",    TK_BREAK    },
    { "continue", TK_CONTINUE },
    { "exit",     TK_EXIT     },
    { "true",     TK_TRUE     },
    { "false",    TK_FALSE    },
    { NULL,       TK_EOF      }
};

int qcc_lex(const char *src, size_t srclen, q_token *toks, int maxtoks,
            const char **err)
{
    size_t pos = 0;
    int line = 1;
    int n = 0;
    int i;

    *err = NULL;

    while (pos < srclen) {
        unsigned char c = (unsigned char)src[pos];
        q_token *t;

        /* Пробелы и переводы строк. */
        if (c == '\n') { line++; pos++; continue; }
        if (c == ' ' || c == '\t' || c == '\r') { pos++; continue; }

        /* Комментарии. */
        if (c == '/' && pos + 1 < srclen) {
            if (src[pos + 1] == '/') {
                pos += 2;
                while (pos < srclen && src[pos] != '\n') pos++;
                continue;
            }
            if (src[pos + 1] == '*') {
                int closed = 0;
                pos += 2;
                while (pos < srclen) {
                    if (src[pos] == '\n') line++;
                    if (src[pos] == '*' && pos + 1 < srclen && src[pos + 1] == '/') {
                        pos += 2;
                        closed = 1;
                        break;
                    }
                    pos++;
                }
                if (!closed) {
                    lex_fail(err, line, "незакрытый блочный комментарий");
                    return -1;
                }
                continue;
            }
        }

        if (n >= maxtoks) {
            lex_fail(err, line, "слишком много токенов");
            return -1;
        }
        t = &toks[n++];
        memset(t, 0, sizeof *t);
        t->line = line;

        /* Числовой литерал. */
        if (is_digit(c)) {
            int64_t v = 0;
            while (pos < srclen && is_digit((unsigned char)src[pos])) {
                v = v * 10 + (src[pos] - '0');
                if (v > 2147483647LL) {
                    lex_fail(err, line, "слишком большое число");
                    return -1;
                }
                pos++;
            }
            t->kind = TK_NUM;
            t->num = (int32_t)v;
            continue;
        }

        /* Идентификатор или ключевое слово. */
        if (is_ident_start(c)) {
            size_t start = pos;
            size_t len;
            while (pos < srclen && is_ident_char((unsigned char)src[pos])) pos++;
            len = pos - start;
            if (len >= QCC_MAX_STR) {
                lex_fail(err, line, "слишком длинный идентификатор");
                return -1;
            }
            memcpy(t->text, src + start, len);
            t->text[len] = '\0';
            t->kind = TK_IDENT;
            for (i = 0; q_keywords[i].word != NULL; i++) {
                if (strcmp(t->text, q_keywords[i].word) == 0) {
                    t->kind = q_keywords[i].kind;
                    break;
                }
            }
            continue;
        }

        /* Строковый литерал. */
        if (c == '"') {
            size_t len = 0;
            int closed = 0;
            pos++;
            while (pos < srclen) {
                unsigned char ch = (unsigned char)src[pos];
                char out;
                if (ch == '"') { pos++; closed = 1; break; }
                if (ch == '\n') break; /* строка не закрыта */
                if (ch == '\\') {
                    unsigned char e;
                    pos++;
                    if (pos >= srclen) break;
                    e = (unsigned char)src[pos];
                    switch (e) {
                        case 'n':  out = '\n'; break;
                        case 't':  out = '\t'; break;
                        case 'r':  out = '\r'; break;
                        case '\\': out = '\\'; break;
                        case '"':  out = '"';  break;
                        default:
                            lex_fail(err, line, "неизвестная escape-последовательность");
                            return -1;
                    }
                    pos++;
                } else {
                    out = (char)ch;
                    pos++;
                }
                if (len >= QCC_MAX_STR - 1) {
                    lex_fail(err, line, "слишком длинная строка");
                    return -1;
                }
                t->text[len++] = out;
            }
            if (!closed) {
                lex_fail(err, line, "незакрытая строковая константа");
                return -1;
            }
            t->text[len] = '\0';
            t->kind = TK_STR;
            continue;
        }

        /* Двухсимвольные операторы. */
        if (pos + 1 < srclen) {
            char b = src[pos + 1];
            if (c == '=' && b == '=') { t->kind = TK_EQ;  pos += 2; continue; }
            if (c == '!' && b == '=') { t->kind = TK_NE;  pos += 2; continue; }
            if (c == '<' && b == '=') { t->kind = TK_LE;  pos += 2; continue; }
            if (c == '>' && b == '=') { t->kind = TK_GE;  pos += 2; continue; }
            if (c == '&' && b == '&') { t->kind = TK_AND; pos += 2; continue; }
            if (c == '|' && b == '|') { t->kind = TK_OR;  pos += 2; continue; }
        }

        /* Односимвольные операторы и пунктуация. */
        switch (c) {
            case '=':  t->kind = TK_ASSIGN;  pos++; continue;
            case '<':  t->kind = TK_LT;      pos++; continue;
            case '>':  t->kind = TK_GT;      pos++; continue;
            case '!':  t->kind = TK_NOT;     pos++; continue;
            case '+':  t->kind = TK_PLUS;    pos++; continue;
            case '-':  t->kind = TK_MINUS;   pos++; continue;
            case '*':  t->kind = TK_STAR;    pos++; continue;
            case '/':  t->kind = TK_SLASH;   pos++; continue;
            case '%':  t->kind = TK_PERCENT; pos++; continue;
            case '(':  t->kind = TK_LPAREN;  pos++; continue;
            case ')':  t->kind = TK_RPAREN;  pos++; continue;
            case '{':  t->kind = TK_LBRACE;  pos++; continue;
            case '}':  t->kind = TK_RBRACE;  pos++; continue;
            case ',':  t->kind = TK_COMMA;   pos++; continue;
            case ';':  t->kind = TK_SEMI;    pos++; continue;
            case ':':  t->kind = TK_COLON;   pos++; continue;
            default:   break;
        }

        {
            char buf[64];
            snprintf(buf, sizeof buf, "строка %d: unexpected character '%c'",
                     line, (c >= 32 && c < 127) ? (char)c : '?');
            lex_fail(err, line, buf);
        }
        return -1;
    }

    if (n >= maxtoks) {
        lex_fail(err, line, "слишком много токенов");
        return -1;
    }
    toks[n].kind = TK_EOF;
    toks[n].line = line;
    return n + 1; /* количество токенов вместе с TK_EOF */
}