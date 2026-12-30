# coding: utf-8
"""Disc 1 import, read-only InstallShield cabinet, local CD-DA sources."""
from __future__ import unicode_literals, print_function
import sys, os, re, json, struct, hashlib, zlib
from collections import defaultdict
from io import open

ROOT = os.path.dirname(os.path.abspath(__file__))
def pathstr(s):
    if isinstance(s, bytes):
        return s.decode(sys.getfilesystemencoding() or 'utf-8')
    return s
ROOT = pathstr(ROOT)
DATA = os.path.join(ROOT, 'data')
CAB = os.path.join(DATA, 'DATA1.CAB')
AUDIO = os.path.join(ROOT, 'CD-DA')
LENGTH = 194793512
DIGEST = 'ee52a59b7c7c3136bc720741e04f85d26ba6facf6690109cd9725b0ecf7a8c3f'

def word(buf, i):
    return struct.unpack_from(b'<I', buf, i)[0]

def checked(cond, msg):
    if not cond:
        raise ValueError(msg)

def local_name(folder, name):
    for n in os.listdir(folder):
        if name.lower() == n.lower():
            return os.path.join(folder, n)
    raise ValueError('Cannot find ' + name)

def iso_extent(f):
    # ISO 9660 primary volume descriptor and root directory, MODE1/2048.
    f.seek(16*2048)
    for i in range(32):
        d = f.read(2048)
        checked(d[1:6] == b'CD001', 'Expected a 2048-byte sector ISO 9660 Disc 1')
        if d[:1] == b'\x01':
            break
    checked(d[:1] == b'\x01' and word(d,166) < 8*1024*1024, 'Invalid ISO root')
    f.seek(word(d,158)*2048)
    directory = f.read(word(d,166))
    i = 0
    while i < len(directory):
        n = ord(directory[i:i+1])
        if not n:
            i = (i//2048+1)*2048
            continue
        r = directory[i:i+n]
        checked(len(r) == n and n >= 34, 'Damaged ISO directory')
        name = r[33:33+ord(r[32:33])].split(b';')[0].upper()
        if name == b'DATA1.CAB':
            return word(r,2)*2048, word(r,10)
        i += n
    raise ValueError('No DATA1.CAB on this disc')

def transfer(f, start, size, output=None):
    checked(size == LENGTH, 'Unsupported XGame Disc 1 size')
    h = hashlib.sha256()
    f.seek(start)
    while size:
        b = f.read(min(size, 1024*1024))
        checked(len(b), 'Short read on Disc 1')
        h.update(b)
        if output is not None:
            output.write(b)
        size -= len(b)
    checked(h.hexdigest() == DIGEST, 'Unsupported XGame Disc 1 SHA-256')

def archive_extent(f):
    if f.name.lower().endswith('.iso'):
        return iso_extent(f)
    return 0, os.fstat(f.fileno()).st_size

def import_disc(source, target=CAB):
    source = os.path.abspath(pathstr(source))
    if os.path.isdir(source):
        source = local_name(source, 'DATA1.CAB')
    with open(source, 'rb') as f:
        start, size = archive_extent(f)
        transfer(f, start, size)
        if not os.path.exists(target):
            # Only the complete, still packed CAB is copied. No member ever touches disk.
            fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os,'O_BINARY',0), 0o600)
            try:
                with os.fdopen(fd, 'wb') as out:
                    transfer(f, start, size, out)
            except BaseException:
                os.unlink(target)
                raise
    return target

def logical(name):
    name = name.lower().replace('\\','/')
    if name.startswith('00000/'):
        return name.split('/',1)[1][:-1]+'x'
    if name.startswith('00001/'):
        path, _, leaf = name[6:].rpartition('/')
        a = 'abcdefghijklmnopqrstuvwxyz0123456789'
        b = 'nopqrstuvwxyzabcdefghijklm5678901234'
        leaf = ''.join(b[a.index(c)] if c in a else c for c in leaf)
        return (path+'/' if path else '') + leaf[:-1] + 'p'
    return name

def native_save_names(runtime):
    """Follow the filename operands in the verified XGame image, without running it."""
    # This build maps the code and data used here at their file offsets.
    # Each PUSH imm32 points to an ASCII string in the image.
    def operand(at):
        checked(runtime[at:at+1] == b'\x68', 'Unexpected XGame save instruction')
        start = word(runtime,at+1) - 0x400000
        checked(0 <= start < len(runtime), 'Invalid XGame filename address')
        end = runtime.find(b'\0',start,start+64)
        checked(end > start, 'Invalid XGame filename string')
        return runtime[start:end].decode('ascii')

    def parts(base):
        # CString::Format, prefix + decimal slot, then append the extension.
        return operand(base+0x52), operand(base+0x33), operand(base+0x5d)

    prefix, fmt, ext = parts(0x44d0)
    system = operand(0x12278)
    checked(parts(0x11b90) == (prefix,fmt,ext) and
            system == operand(0x12379) == operand(0x134f6) and
            re.match(r'^[a-zA-Z0-9_]+\Z',prefix) and fmt == '%d' and
            ext.lower() == '.sav' and system.lower() == (prefix+'sys'+ext).lower(),
            'Inconsistent XGame save names')
    # The enumeration loop starts at zero and stops before the CMP limit.
    checked(runtime[0x3fec:0x3fee] == b'\x33\xed' and
            runtime[0x41f8:0x41fb] == b'\x83\xfd\x0a', 'Unexpected XGame slot count')
    count = struct.unpack_from('B',runtime,0x41fa)[0]
    return {'slots':[prefix+(fmt % n)+ext for n in range(count)], 'system':system}

class Cabinet(object):
    def __init__(self, path):
        self.path = path
        self.items = {}
        with open(path, 'rb') as f:
            # Keep offsets relative to the CAB even when it lives inside a read-only ISO.
            self.start, size = archive_extent(f)
            transfer(f, self.start, size)
            f.seek(self.start)
            buf = f.read(0x1b9c3)
        base = 512 + word(buf,524)
        nd, nf = word(buf,540), word(buf,552)
        checked((base,nd,nf) == (0x10a2,23,1931), 'Bad cabinet directory')
        def ref(i):
            return base + word(buf,base+4*i)
        def string(i):
            return buf[i:buf.index(b'\0',i)].decode('cp932')
        dirs = [string(ref(i)) for i in range(nd)]
        for i in range(nf):
            p = ref(nd+i)
            leaf, di, flags, size, packed = struct.unpack_from(b'<IIHII',buf,p)
            offset = word(buf,p+38)
            name = logical('/'.join(filter(None,[dirs[di],string(base+leaf)])))
            if name=='xgame.exe':
                # Read only the filename convention from the verified runtime.
                # The runtime stays out of the HTTP resource index.
                self.runtime_entry = (offset,packed,size,flags)
                self.save_names = native_save_names(self._member(self.runtime_entry))
            if name.endswith(('.evx','.bmp','.wav')):
                self.items[name] = (offset,packed,size,flags)
        checked(len(self.items)==1929 and hasattr(self,'save_names'), 'Bad cabinet directory')

    def read(self, name):
        return self._member(self.items[name.lower().replace('\\','/')])

    def _member(self,entry):
        offset,packed,size,flags = entry
        with open(self.path,'rb') as f:
            f.seek(self.start + offset)
            buf = f.read(packed)
        if flags == 4:
            pieces = []
            pos = 0
            while pos < packed:
                n = struct.unpack_from(b'<H',buf,pos)[0]
                pos += 2
                pieces.append(zlib.decompress(buf[pos:pos+n],-15))
                pos += n
            checked(pos == packed, 'Bad deflate block')
            buf = b''.join(pieces)
        checked(len(buf) == size, 'Truncated cabinet member at offset %d' % offset)
        return buf

MIMES = {'wav':'audio/wav','wave':'audio/wav','flac':'audio/flac','m4a':'audio/mp4',
         'mp3':'audio/mpeg','ogg':'audio/ogg','oga':'audio/ogg','opus':'audio/ogg',
         'aac':'audio/aac','mp4':'audio/mp4','webm':'audio/webm','aiff':'audio/aiff'}
FORMATS = 'wav wave flac m4a mp3 ogg oga opus aac mp4 webm aiff'.split()

class Track(object):
    def __init__(self, path, start=0, end=None):
        self.path, self.start = path,start
        self.header = b''
        if end is not None:
            n = end-start
            checked(0 < n <= 0x7fffffff, 'Invalid CD-DA extent')
            self.header = struct.pack(b'<4sI4s4sIHHIIHH4sI',b'RIFF',36+n,b'WAVE',b'fmt ',16,
                                      1,2,44100,176400,4,16,b'data',n)
            self.ext = 'bin'
        else:
            n = os.path.getsize(path)
            self.ext = os.path.splitext(path)[1][1:].lower()
        self.size = n+len(self.header)
        self.mime = MIMES['wav' if self.header else self.ext]

    def blocks(self, a, stop):
        if a < len(self.header):
            yield self.header[a:stop]
            a = len(self.header)
        if a < stop:
            with open(self.path,'rb') as f:
                f.seek(self.start + a - len(self.header))
                while a < stop:
                    b = f.read(min(128*1024, stop-a))
                    if not b:
                        break
                    yield b
                    a += len(b)

def cue_tracks(path):
    """Single-BIN mixed-mode CUE, sector offsets are relative to the BIN."""
    path = os.path.realpath(path)
    with open(path,'rb') as f:
        raw = f.read(1024*1024)
    try:
        cue = raw.decode('utf-8-sig')
    except UnicodeDecodeError:
        cue = raw.decode('cp932')
    names = re.findall(r'(?im)^\s*FILE\s+"?([^"\r\n]+?)"?\s+BINARY\s*$', cue)
    checked(len(names)==1 and names[0].lower().endswith('.bin'), 'Need a single BIN CUE')
    binary = local_name(os.path.dirname(os.path.abspath(path)),os.path.basename(names[0].replace('\\','/')))
    size = os.path.getsize(binary)
    audio, starts = {}, {}
    for line in cue.splitlines():
        fields = line.upper().split()
        if fields[:1]==['TRACK']:
            num = int(fields[1])
            audio[num] = fields[2]=='AUDIO'
        elif fields[:2]==['INDEX','01']:
            m,s,p = map(int,fields[2].split(':'))
            starts[num] = (m*4500+s*75+p)*2352
    tracks = {}
    nums = sorted(starts)
    for i,num in enumerate(nums):
        if audio[num]:
            end = starts[nums[i+1]] if i+1 < len(nums) else size
            checked(0 <= starts[num] < end <= size, 'CUE outside BIN')
            tracks[num] = Track(binary,starts[num],end)
    return tracks


def tag_number(data, ext):
    # Only simple track tags are used. Metadata is optional and never executed.
    if ext in ('ogg','oga','opus','flac'):
        m = re.search(br'(?i)(?:TRACKNUMBER|TRACK)=(\d{1,3})(?!\d)',data)
        if m:
            return int(m.group(1))
    elif ext in ('m4a','mp4'):
        i = data.find(b'trkn')
        if i>=0 and data[i+8:i+12]==b'data' and i+24<=len(data):
            return struct.unpack_from(b'>H',data,i+22)[0]
    elif ext in ('wav','wave'):
        m = re.search(b'(?:ITRK|IPRT|TRCK)....([0-9]{1,3})(?![0-9])',data,re.S)
        if m:
            return int(m.group(1))
    elif ext=='mp3':
        if data[:3]==b'ID3' and len(data)>=10:
            major=ord(data[3:4])
            key=b'TRK' if major==2 else b'TRCK'
            i=data.find(key,10)
            if i>=0:
                pos=i+(6 if major==2 else 10)
                payload=data[pos+1:pos+20].replace(b'\0',b'').lstrip(b'\xff\xfe ')
                m=re.match(br'(\d{1,3})(?!\d)',payload)
                if m:
                    return int(m.group(1))
        if len(data)>=128 and data[-128:-125]==b'TAG' and data[-3:-2]==b'\0':
            return ord(data[-2:-1])
    return None

def embedded_track(path, ext):
    # Bounded reads also cover the common case of iTunes metadata at EOF.
    with open(path,'rb') as f:
        first = f.read(256*1024)
        n = tag_number(first,ext)
        if not n and len(first)==256*1024:
            f.seek(-256*1024,2)
            n = tag_number(f.read(256*1024),ext)
        return n

def track_number(stem):
    # Ignore album/disc prefixes before looking for the physical CD track.
    stem = re.sub(r'(?i)(?:disk|disc|cd)[ _.-]*0?2(?=[ _.-])','',stem)
    m = (re.search(r'(?i)(?:track|trk|audio|cdda|音轨|トラック)[ _.-]*0*(\d{1,2})(?!\d)',stem)
         or re.search(r'(?<!\d)0*(\d{1,2})(?!\d)',stem))
    return int(m.group(1)) if m else None

def scan(folder=AUDIO, cue=None):
    files, unnumbered = [], []
    names = sorted(os.listdir(folder), key=lambda s:s.lower())
    overrides = {}
    if 'tracks.json' in names:
        with open(os.path.join(folder,'tracks.json'),encoding='utf-8-sig') as f:
            overrides = {v:int(k) for k,v in json.load(f).items()}
    for name in names:
        ext = os.path.splitext(name)[1][1:].lower()
        path = os.path.join(folder,name)
        if name.startswith('.') or not os.path.isfile(path) or os.path.islink(path):
            continue
        if not cue and ext=='cue':
            cue = path
        if ext not in MIMES:
            continue
        stem = os.path.splitext(name)[0]
        n = overrides.get(name,track_number(stem))
        if n is None:
            try:
                n = embedded_track(path,ext)
            except (IOError,OSError):
                n = None
        if n is not None:
            files.append((n,FORMATS.index(ext),path))
        else:
            unnumbered.append(name)
    nums = set(k[0] for k in files)
    # Some rippers omit track 01 (data) and renumber the 32 songs from 01.
    shift = 1 if not overrides and nums in (set(range(1,33)),set(range(1,34))) else 0
    tracks = defaultdict(list)
    for n,_,path in sorted(files):
        if 2 <= n+shift <= 99:
            tracks[n+shift].append(Track(path))
    if cue:
        try:
            for n,t in cue_tracks(cue).items():
                tracks[n].append(t)
        except (IOError,OSError,ValueError,IndexError,UnboundLocalError) as exc:
            print('Disc 2 CUE unavailable:',repr(exc))
    return tracks,unnumbered
