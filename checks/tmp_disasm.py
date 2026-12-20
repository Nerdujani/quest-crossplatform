import struct, sys

path = sys.argv[1] if len(sys.argv) > 1 else r'C:\Users\Maxim\Desktop\кросплт\game.qbc'
data = open(path, 'rb').read()
assert data[:4] == b'QBC\x01', 'bad magic'
nvars = struct.unpack('>H', data[4:6])[0]
ncode = struct.unpack('>H', data[6:8])[0]
nstr  = struct.unpack('>H', data[8:10])[0]

pos = 10 + nvars * 2
strings = []
for i in range(nstr):
    ln = struct.unpack('>H', data[pos:pos+2])[0]
    pos += 2
    strings.append(data[pos:pos+ln].decode('latin-1'))
    pos += ln
code_start = pos
code = data[pos:pos+ncode]
assert len(code) == ncode, 'code section truncated'

NAMES = {
    0x00:('HALT',0), 0x01:('EXIT',1), 0x02:('NOP',0),
    0x10:('LOADI',2), 0x11:('LOADG',1), 0x12:('STOREG',1), 0x13:('LOADL',1),
    0x20:('LOADS',2), 0x21:('CONCAT',0), 0x22:('EQS',0), 0x23:('CMPS',0),
    0x24:('FIND',0), 0x25:('SUBSTR',0), 0x26:('CHAR',0), 0x27:('ITOA',0),
    0x28:('LOWER',0), 0x29:('STRLEN',0), 0x2A:('MARK',0), 0x2B:('RELEASE',0),
    0x30:('ADD',0), 0x31:('SUB',0), 0x32:('MUL',0), 0x33:('DIV',0),
    0x34:('MOD',0), 0x35:('NEG',0), 0x36:('NOT',0),
    0x40:('EQ',0), 0x41:('NE',0), 0x42:('LT',0), 0x43:('LE',0),
    0x44:('GT',0), 0x45:('GE',0),
    0x50:('JMP',2), 0x51:('JZ',2), 0x52:('JNZ',2),
    0x53:('PUSH0',0), 0x54:('POP',0), 0x55:('DUP',0), 0x56:('SWAP',0),
    0x57:('CALL',3), 0x58:('RET',0), 0x59:('RETV',0),
    0x60:('PRINTS',2), 0x61:('PRINTI',0), 0x62:('PRINTST',0),
    0x63:('READLINE',0), 0x64:('RANDOM',2),
}

bad = []
pc = 0
out = []
while pc < ncode:
    b = code[pc]
    if b not in NAMES:
        bad.append((pc, 'UNKNOWN OPCODE 0x%02x' % b))
        pc += 1
        continue
    name, opsz = NAMES[b]
    if pc + 1 + opsz > ncode:
        bad.append((pc, 'TRUNCATED %s' % name))
        break
    ops = code[pc+1:pc+1+opsz]
    arg = ''
    if name == 'LOADS':
        idx = struct.unpack('>H', ops)[0]
        arg = 'idx=%d%s' % (idx, '  <-- OUT OF RANGE!' if idx >= nstr else '  ("%s")' % strings[idx][:40])
        if idx >= nstr:
            bad.append((pc, 'LOADS idx %d >= nstr %d' % (idx, nstr)))
    elif name == 'PRINTS':
        idx = struct.unpack('>H', ops)[0]
        arg = 'idx=%d%s' % (idx, '  <-- OUT OF RANGE!' if idx >= nstr else '  ("%s")' % strings[idx][:40])
        if idx >= nstr:
            bad.append((pc, 'PRINTS idx %d >= nstr %d' % (idx, nstr)))
    elif name in ('JMP','JZ','JNZ'):
        arg = '-> %d' % struct.unpack('>H', ops)[0]
    elif name == 'CALL':
        arg = '-> %d nargs=%d' % (struct.unpack('>H', ops[:2])[0], ops[2])
    elif name == 'LOADI':
        v = struct.unpack('>H', ops)[0]
        arg = '%d' % (v - 65536 if v >= 32768 else v)
    out.append('%5d: %-8s %s' % (pc, name, arg))
    pc += 1 + opsz

print('nvars=%d ncode=%d nstr=%d' % (nvars, ncode, nstr))
print('bad items:', bad if bad else 'NONE')
print()
if len(sys.argv) > 2 and sys.argv[2] == '--tail':
    # print only last N instructions (main loop area)
    for line in out[-int(sys.argv[3]) if len(sys.argv) > 3 else 200:]:
        print(line)
else:
    for line in out:
        print(line)