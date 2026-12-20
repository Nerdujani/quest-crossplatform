# -*- coding: utf-8 -*-
"""Одноразовый анализ: обход пула строк в образе .qbc."""
import struct, sys

path = sys.argv[1] if len(sys.argv) > 1 else r'C:\Users\Maxim\Desktop\кросплт\game.qbc'
data = open(path, 'rb').read()
print('file:', path)
print('size:', len(data))
print('magic:', data[:4])
nvars, ncode, nstr = struct.unpack('>HHH', data[4:10])
print('nvars=%d ncode=%d nstr=%d' % (nvars, ncode, nstr))

pos = 10 + nvars * 2
print('vars table ends at', pos)
print('--- pool walk ---')
for i in range(nstr):
    if pos + 2 > len(data):
        print('!! out of data at entry', i, 'pos', pos)
        break
    ln = struct.unpack('>H', data[pos:pos+2])[0]
    if pos + 2 + ln > len(data):
        print('!! entry %d overruns file: off=%d len=%d' % (i, pos, ln))
        break
    s = data[pos+2:pos+2+ln]
    printable = all(32 <= b < 127 or b in (9, 10, 13) for b in s)
    mark = '' if printable else '  <-- NON-PRINTABLE'
    print('#%-3d off=%-5d len=%-4d %r%s' % (i, pos, ln, s[:60], mark))
    pos += 2 + ln

print('walk ended at', pos)
expected = len(data) - ncode
print('expected code start (size-ncode) =', expected)
print('delta =', expected - pos)
print('bytes at walk end   :', data[pos:pos+10].hex(' '))
print('bytes at exp. start :', data[expected:expected+10].hex(' '))