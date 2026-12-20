/* checks/smoke_web.js — дымовой тест браузерной (WASM) сборки QUEST VM.
 *
 * Запускает web/game_web.js внутри Node.js и играет полную выигрышную
 * партию: запуск ВМ из встроенного образа -> команды игрока -> победа
 * -> exit(0). Проверяется, что ВМ не падает и проходит весь сценарий.
 *
 * Запуск (из корня проекта):
 *   toolchain\emsdk\node\24.19.0_64bit\node.exe checks\smoke_web.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const WEB = path.join(ROOT, 'web');

// host_wasm.c опрашивает window.__questInputLine через EM_ASM.
// Объект window создаётся ПОСЛЕ require (иначе эмсcripten примет
// окружение за браузерное), но ДО instantiation.
const factory = require(path.join(WEB, 'game_web.js'));
// Сборка идёт со -sSINGLE_FILE=1: бинарник .wasm встроен прямо в game_web.js,
// отдельного файла может не быть. Если он всё же есть (сборка без SINGLE_FILE),
// передаём его явно, иначе Node-рантайм попытался бы скачать образ по сети.
const wasmPath = path.join(WEB, 'game_web.wasm');
const wasmBinary = fs.existsSync(wasmPath) ? fs.readFileSync(wasmPath) : undefined;

global.window = { __questInputLine: null, __questOnWait: null };

// Выигрышная траектория (совпадает с checks\tmp_win.txt):
// n в лес (меч), e в долину (ключ), e к каньону, s к дому (лампа),
// n, n — убить дракона и в пещеру, n в тёмную комнату (сокровище),
// s, s, s, s — домой с сокровищем -> победа. 'blabla' — проверка
// реакции ВМ на неизвестную команду.
const commands = [
  'look', 'help', 'inventory', 'blabla',
  'north', 'take sword', 'east', 'take key', 'east', 'south',
  'take lamp', 'inventory', 'north', 'north', 'inventory', 'north',
  'take treasure', 'south', 'south', 'south', 'south',
];

// Фрагменты, которые обязаны появиться в выводе игры.
const expected = [
  'ADVENTURE QUEST',
  "Type 'help'",
  'You are carrying nothing.',
  "I don't understand that.",
  'An oil lamp lies here.',
  'You take the oil lamp.',
  'A small key lies here.',
  'You take the small key.',
  'A sword lies here.',
  'You take the sword.',
  'You slay the fierce dragon',
  'You unlock the chest and take the treasure!',
  'Y O U   W I N',
];

let out = '';
let errs = '';
let exitCode = null;
let verified = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fail(msg) {
  if (verified) return;
  verified = true;
  console.error('SMOKE TEST FAIL: ' + msg);
  if (errs) console.error('--- printErr ---\n' + errs);
  if (out) console.error('--- вывод (последние 1500 символов) ---\n' + out.slice(-1500));
  process.exit(1);
}

// Проверки выполняются в onExit: после exit() рантайм останавливается,
// дождаться их «после игры» уже нельзя.
function verify() {
  if (verified) return;
  verified = true;
  setTimeout(() => {
    const missing = expected.filter((s) => !out.includes(s));
    if (errs) fail('ВМ напечатала в stderr: ' + errs);
    if (missing.length) fail('не найдено в выводе: ' + JSON.stringify(missing, null, 1));
    if (exitCode !== 0) fail('код выхода ' + exitCode + ', ожидался 0');
    console.log('SMOKE TEST OK');
    console.log('  - WASM-модуль загрузился и запустил встроенный образ game.qbc');
    console.log('  - обработано команд: ' + commands.length);
    console.log('  - игра доиграна до победы, exit(0)');
    console.log('--- первые строки вывода ---');
    console.log(out.split('\n').slice(0, 12).join('\n'));
    process.exit(0);
  }, 150);
}

(async () => {
  const created = factory({
    wasmBinary,
    print: (t) => { out += t; },
    printErr: (t) => { errs += t; },
    onAbort: () => fail('аварийное завершение рантайма (onAbort)'),
    onExit: (code) => { exitCode = code; verify(); },
  });
  const mod = (created && typeof created.then === 'function') ? await created : created;
  if (!mod) fail('фабрика не вернула модуль');

  // Ждём появления заставки — значит ВМ запустила образ и начала игру.
  const t0 = Date.now();
  while (!out.includes('ADVENTURE QUEST')) {
    if (exitCode !== null) fail('ВМ завершилась до запуска игры, код ' + exitCode);
    if (Date.now() - t0 > 10000) fail('ВМ не запустилась: нет заставки за 10 с');
    await sleep(20);
  }

  // Кормим ВМ командами: каждая — когда предыдущая усвоена (буфер очищен).
  for (const cmd of commands) {
    if (exitCode !== null) fail('ВМ завершилась на команде "' + cmd + '"');
    window.__questInputLine = cmd;
    const t1 = Date.now();
    while (window.__questInputLine !== null) {
      if (exitCode !== null) break;
      if (Date.now() - t1 > 5000) fail('команда "' + cmd + '" не усвоена за 5 с');
      await sleep(10);
    }
    await sleep(30); // дать ВМ обработать и напечатать ответ
  }

  if (exitCode === null) fail('игра не завершилась: нет ни победы, ни exit');
})().catch((e) => fail('исключение: ' + (e && e.stack ? e.stack : String(e))));