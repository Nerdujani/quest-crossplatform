import struct, sys

path = sys.argv[1] if len(sys.argv) > 1 else r'C:\Users\Maxim\Desktop\кросплт\game.qbc'
data = open(path, 'rb').read()

print('file:', path)
print('total size:', len(data))
print('magic:', data[:4])

# Header: 'QBC\x01' + nvars(u16) + ncode(u16) + nstr(u16)  => 10 bytes
assert data[:4] == b'QBC\x01', 'bad magic'
nvars = struct.unpack('>H', data[4:6])[0]
ncode = struct.unpack('>H', data[6:8])[0]
nstr  = struct.unpack('>H', data[8:10])[0]
print('nvars:', nvars)
print('ncode:', ncode)
print('nstr :', nstr)

QBC_HEADER = 10
# variable table: nvars * QBC_VARW. Need QBC_VARW. Assume 2 bytes per var? check qbc.h
# Let's find string pool by scanning. Try QBC_VARW = 2.
pos = QBC_HEADER + nvars * 2  # guess VARW=2
total = 0
maxlen = 0
longest = ''
strings = []
for i in range(nstr):
    ln = struct.unpack('>H', data[pos:pos+2])[0]
    pos += 2
    s = data[pos:pos+ln]
    pos += ln
    total += ln
    if ln > maxlen:
        maxlen = ln
        longest = s.decode('latin-1')
    strings.append(s.decode('latin-1'))

print('--- guessed QBC_VARW=2 ---')
print('string pool total bytes:', total)
print('max single string len  :', maxlen)
print('longest string:', repr(longest[:60]))
print('code starts at:', pos, ' (ncode=%d, file=%d, remainder=%d)' % (ncode, len(data), len(data)-pos))
print('arena=4096, used by static pool:', total, 'headroom:', 4096-total)
print('nstr vs QSTR_MAX=128:', nstr, '(overflow if >128)')