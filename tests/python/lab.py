"""Generate tiny disposable inputs from constants. No game files are opened."""
from __future__ import unicode_literals
from contextlib import contextmanager
from io import open
import hashlib
import os
import shutil
import struct
import tempfile
import unittest
import zlib

import disc


class Lab(unittest.TestCase):
    def setUp(self):
        self.root = disc.pathstr(tempfile.mkdtemp(prefix='xgame-lab-'))
        self.addCleanup(shutil.rmtree, self.root)

    def put(self, name, content):
        path = os.path.join(self.root, name)
        with open(path, 'wb') as f:
            f.write(content)
        return path


@contextmanager
def expect_archive(data):
    # Only the test process accepts this exact generated file. Restore on failure.
    original = disc.LENGTH, disc.DIGEST
    try:
        disc.LENGTH, disc.DIGEST = len(data), hashlib.sha256(data).hexdigest()
        yield
    finally:
        disc.LENGTH, disc.DIGEST = original


def iso(data):
    sector = 2048
    image = bytearray(20 * sector)
    p = 16 * sector
    image[p:p+7] = b'\x01CD001\x01'
    struct.pack_into(b'<I', image, p+158, 18)
    struct.pack_into(b'<I', image, p+166, sector)
    p = 18 * sector
    name = b'data1.cab;1'
    image[p] = 33 + len(name)
    struct.pack_into(b'<I', image, p+2, 20)
    struct.pack_into(b'<I', image, p+10, len(data))
    image[p+32] = len(name)
    image[p+33:p+33+len(name)] = name
    return bytes(image) + data


def metadata(prefix=b'Lab_'):
    # Sparse data for the filename parser. No PE header, code section or executable.
    block = bytearray(0x13600)
    def point(p, offset, text):
        struct.pack_into(b'<BI', block, p, 0x68, offset + 0x400000)
        block[offset:offset+len(text)] = text
    for base in [0x44d0, 0x11b90]:
        point(base+0x52, 16, prefix)
        point(base+0x33, 48, b'%d')
        point(base+0x5d, 64, b'.sav')
    for p in [0x12278, 0x12379, 0x134f6]:
        point(p, 96, prefix + b'sys.sav')
    block[0x3fec:0x3fee] = b'\x33\xed'
    block[0x41f8:0x41fb] = b'\x83\xfd\x0a'
    return bytes(block)


def deflate(data):
    enc = zlib.compressobj(6, zlib.DEFLATED, -15)
    buf = enc.compress(data) + enc.flush()
    return struct.pack(b'<H', len(buf)) + buf


def cabinet():
    # The reader validates directory cardinalities. All filler records share a
    # one-byte payload. Only the first synthetic member has two deflate blocks.
    base, dirs, files = 0x10a2, 23, 1931
    index = bytearray(base + 4*(dirs+files))
    def u32(offset, value):
        struct.pack_into(b'<I', index, offset, value)
    def add(data):
        offset = len(index)-base
        index.extend(data)
        return offset
    u32(524, base-512)
    u32(540, dirs)
    u32(552, files)
    empty = add(b'\0')
    for i in range(dirs):
        u32(base+4*i, empty)
    blob = metadata()
    packed = deflate(b'lab-') + deflate(b'payload')
    body = 0x1b9c3
    for i in range(files):
        if i == 0:
            name, entry = b'lab.evx', (4, 11, len(packed), body)
        elif i == 1:
            name, entry = b'XGame.exe', (0, len(blob), len(blob), body+len(packed))
        else:
            suffix = 'txt' if i == 2 else 'bmp'
            name = ('%04d.%s' % (i, suffix)).encode('ascii')
            entry = (0, 1, 1, body+len(packed)+len(blob))
        flags, size, length, offset = entry
        leaf = add(name+b'\0')
        ref = add(struct.pack(b'<IIHII20xI', leaf, 0, flags, size, length, offset))
        u32(base+4*(dirs+i), ref)
    if len(index) > body:
        raise AssertionError('test index too large')
    return bytes(index).ljust(body, b'\0') + packed + blob + b'Z'
