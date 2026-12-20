/* qstr.c — реализация строковой библиотеки для ВМ QUEST.
 *
 * Все данные лежат в статических массивах (арена + таблица строк),
 * динамическая память не используется.
 */
#include "qstr.h"
#include <string.h>

static char qstr_arena[QSTR_ARENA];
static qstr_ref qstr_table[QSTR_MAX];
static int qstr_used;     /* число строк в таблице */
static uint16_t qstr_top; /* текущий конец занятых байтов арены */

void qstr_init(void)
{
    memset(qstr_arena, 0, sizeof(qstr_arena));
    memset(qstr_table, 0, sizeof(qstr_table));
    qstr_used = 0;
    qstr_top = 0;
}

int qstr_add(const char *data, uint16_t len)
{
    if (len > (uint16_t)(QSTR_ARENA - qstr_top))
        return -1; /* не влезает в арену */
    if (qstr_used >= QSTR_MAX)
        return -1; /* переполнение таблицы */
    if (len > 0) {
        memcpy(qstr_arena + qstr_top, data, len);
    }
    qstr_table[qstr_used].off = qstr_top;
    qstr_table[qstr_used].len = len;
    qstr_top = (uint16_t)(qstr_top + len);
    qstr_used++;
    return qstr_used; /* идентификаторы с 1 */
}

int qstr_add_cstr(const char *s)
{
    return qstr_add(s, (uint16_t)strlen(s));
}

int qstr_count(void)
{
    return qstr_used;
}

static int qstr_valid(int id)
{
    return id >= 1 && id <= qstr_used;
}

const char *qstr_data(int id, uint16_t *len)
{
    if (!qstr_valid(id))
        return NULL;
    if (len != NULL)
        *len = qstr_table[id - 1].len;
    return qstr_arena + qstr_table[id - 1].off;
}

uint16_t qstr_len(int id)
{
    if (!qstr_valid(id))
        return 0;
    return qstr_table[id - 1].len;
}

int qstr_concat(int a, int b)
{
    uint16_t la = 0, lb = 0;
    const char *da = qstr_data(a, &la);
    const char *db = qstr_data(b, &lb);
    int id;
    if (da == NULL || db == NULL)
        return -1;
    /* Временный буфер не нужен: добавляем обе части по очереди
     * через одну запись, чтобы не ломать инвариант таблицы. */
    if ((uint32_t)la + (uint32_t)lb > (uint32_t)QSTR_ARENA - qstr_top)
        return -1;
    if (qstr_used >= QSTR_MAX)
        return -1;
    memcpy(qstr_arena + qstr_top, da, la);
    memcpy(qstr_arena + qstr_top + la, db, lb);
    qstr_table[qstr_used].off = qstr_top;
    qstr_table[qstr_used].len = (uint16_t)(la + lb);
    qstr_top = (uint16_t)(qstr_top + la + lb);
    qstr_used++;
    id = qstr_used;
    return id;
}

int qstr_substr(int id, int start, int len)
{
    uint16_t total = 0;
    int e;
    if (!qstr_valid(id))
        return -1;
    total = qstr_table[id - 1].len;
    if (start < 0)
        start = 0;
    if (start > (int)total)
        start = (int)total;
    if (len < 0)
        len = 0;
    e = start + len;
    if (e > (int)total)
        e = (int)total;
    return qstr_add(qstr_arena + qstr_table[id - 1].off + start,
                    (uint16_t)(e - start));
}

int qstr_find(int hay, int needle, int from)
{
    uint16_t lh = 0, ln = 0, i;
    const char *dh, *dn;
    dh = qstr_data(hay, &lh);
    dn = qstr_data(needle, &ln);
    if (dh == NULL || dn == NULL)
        return -1;
    if (ln == 0)
        return from < 0 ? 0 : (from > (int)lh ? (int)lh : from);
    if (from < 0)
        from = 0;
    if ((uint32_t)from + ln > lh)
        return -1;
    for (i = (uint16_t)from; i + ln <= lh; i++) {
        if (memcmp(dh + i, dn, ln) == 0)
            return (int)i;
    }
    return -1;
}

int qstr_char(int id, int i)
{
    if (!qstr_valid(id))
        return -1;
    if (i < 0 || i >= (int)qstr_table[id - 1].len)
        return -1;
    return (unsigned char)qstr_arena[qstr_table[id - 1].off + i];
}

int qstr_eq(int a, int b)
{
    uint16_t la = 0, lb = 0;
    const char *da = qstr_data(a, &la);
    const char *db = qstr_data(b, &lb);
    if (da == NULL || db == NULL)
        return 0;
    if (la != lb)
        return 0;
    return memcmp(da, db, la) == 0;
}

int qstr_cmp(int a, int b)
{
    uint16_t la = 0, lb = 0;
    const char *da = qstr_data(a, &la);
    const char *db = qstr_data(b, &lb);
    int n;
    if (da == NULL || db == NULL)
        return 0;
    n = (la < lb) ? -1 : (la > lb ? 1 : 0);
    if (n != 0)
        return n;
    n = memcmp(da, db, la);
    return (n < 0) ? -1 : (n > 0 ? 1 : 0);
}

int qstr_itoa(int32_t v)
{
    char buf[16];
    uint32_t u;
    int neg = 0, pos = (int)sizeof(buf);
    buf[sizeof(buf) - 1] = '\0';
    if (v < 0) {
        neg = 1;
        u = (uint32_t)(-(int64_t)v);
    } else {
        u = (uint32_t)v;
    }
    do {
        pos--;
        buf[pos] = (char)('0' + (u % 10));
        u /= 10;
    } while (u != 0);
    if (neg) {
        pos--;
        buf[pos] = '-';
    }
    return qstr_add(buf + pos, (uint16_t)((int)sizeof(buf) - 1 - pos));
}

int qstr_lower(int id)
{
    uint16_t len = 0, i;
    const char *data;
    data = qstr_data(id, &len);
    if (data == NULL)
        return -1;
    if (qstr_used >= QSTR_MAX)
        return -1;
    if (len > (uint16_t)(QSTR_ARENA - qstr_top))
        return -1;
    /* Пишем копию в конец арены: источник (off..off+len) всегда ниже
     * qstr_top, поэтому пересечения при посимвольном записи нет. */
    for (i = 0; i < len; i++) {
        char c = data[i];
        if (c >= 'A' && c <= 'Z')
            c = (char)(c + 32); /* только ASCII, как и договорились */
        qstr_arena[qstr_top + i] = c;
    }
    qstr_table[qstr_used].off = qstr_top;
    qstr_table[qstr_used].len = len;
    qstr_top = (uint16_t)(qstr_top + len);
    qstr_used++;
    return qstr_used;
}

int qstr_mark(void)
{
    /* packed: [15:0] = конец арены, [31:16] = число строк */
    return (qstr_used << 16) | (int)qstr_top;
}

void qstr_release(int mark)
{
    int used, top;
    if (mark < 0)
        return;
    used = (mark >> 16) & 0xFFFF;
    top = mark & 0xFFFF;
    if (used > QSTR_MAX || top > QSTR_ARENA)
        return; /* некорректный mark — игнорируем */
    qstr_used = used;
    qstr_top = (uint16_t)top;
}