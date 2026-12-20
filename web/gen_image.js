/* gen_image.js — встраивание образа игры в WASM-сборку.
 *
 * Читает game.qbc (байт-код, тот же файл, что запускает консольная qvm)
 * и создаёт C-заголовок src/vm/game_image.h со статическим массивом
 * тех же самых байт. runner_wasm.c передаёт его в vm_run() —
 * поэтому в браузере запускается ровно тот же образ, что и в консоли.
 *
 * Запуск:  node web\gen_image.js [путь_к.qbc] [путь_к.h]
 * По умолчанию: <корень проекта>\game.qbc -> <корень проекта>\src\vm\game_image.h
 */
'use strict';

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const qbcPath = process.argv[2]
    ? path.resolve(process.cwd(), process.argv[2])
    : path.join(root, 'game.qbc');
const outPath = process.argv[3]
    ? path.resolve(process.cwd(), process.argv[3])
    : path.join(root, 'src', 'vm', 'game_image.h');

if (!fs.existsSync(qbcPath)) {
    console.error('gen_image: образ не найден: ' + qbcPath);
    process.exit(1);
}

const image = fs.readFileSync(qbcPath);

/* Раскладываем байты по 12 на строку — заголовок получается
 * компактным и при этом читаемым. */
const lines = [];
for (let i = 0; i < image.length; i += 12) {
    const row = [];
    for (let j = i; j < Math.min(i + 12, image.length); j++) {
        row.push('0x' + image[j].toString(16).padStart(2, '0'));
    }
    lines.push('    ' + row.join(', ') + ',');
}

const header =
    '/* game_image.h — встроенный образ игры. НЕ редактировать вручную.\n' +
    ' * Сгенерировано скриптом web\\gen_image.js из ' +
    path.relative(root, qbcPath).replace(/\\/g, '/') + '\n' +
    ' * (' + image.length + ' байт). Те же байты, что и в .qbc-образе\n' +
    ' * консольной версии. */\n' +
    '#ifndef GAME_IMAGE_H\n' +
    '#define GAME_IMAGE_H\n' +
    '\n' +
    '#include <stdint.h>\n' +
    '\n' +
    '#define GAME_IMAGE_SIZE ' + image.length + '\n' +
    '\n' +
    'static const uint8_t game_image[GAME_IMAGE_SIZE] = {\n' +
    lines.join('\n') + '\n' +
    '};\n' +
    '\n' +
    '#endif /* GAME_IMAGE_H */\n';

fs.writeFileSync(outPath, header, 'utf8');
console.log('gen_image: ' + path.relative(root, qbcPath) + ' (' + image.length +
    ' байт) -> ' + path.relative(root, outPath));