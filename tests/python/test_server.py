from __future__ import unicode_literals
import json
import os
from io import BytesIO

import disc
import backend
from lab import Lab, cabinet, expect_archive


class Request(backend.Handler):
    def setup(self):
        self.rfile = BytesIO(self.request)
        self.wfile = BytesIO()

    def finish(self):
        pass


class ServerTests(Lab):
    def setUp(self):
        super(ServerTests, self).setUp()
        self.server = type(str('Fixture'), (object,), {})()
        self.server.folder, self.server.cue = self.root, None
        self.server.static = backend.static_files(b'compiled test player')
        data = cabinet()
        with expect_archive(data):
            self.server.cab = disc.Cabinet(self.put('test.cab', data))
        self.put('07.wav', b'0123456789')
        self.server.tracks = disc.scan(self.root)[0]
        # Keep even the default save lookup inside this test's temporary folder.
        original = backend.native_files
        self.addCleanup(setattr, backend, 'native_files', original)
        backend.native_files = lambda names: original(names, self.root)

    def send(self, url, method='GET', host='localhost:19898', span=None):
        extra = ('Range: '+span+'\r\n') if span else ''
        raw = '%s %s HTTP/1.1\r\nHost: %s\r\n%sConnection: close\r\n\r\n' % (
            method, url, host, extra)
        handler = Request(raw.encode('ascii'), ('127.0.0.1', 5000), self.server)
        head, body = handler.wfile.getvalue().split(b'\r\n\r\n', 1)
        return int(head.split()[1]), head.lower(), body

    def test_disc_index_and_static_code(self):
        status, head, data = self.send('/api/disc?rescan=1')
        self.assertEqual(status, 200)
        self.assertIn(b'cache-control: no-store', head)
        info = json.loads(data.decode('ascii'))
        self.assertEqual(info['tracks'], {'7':['wav']})
        self.assertEqual(info['saveNames']['slots'][3], 'Lab_3.sav')
        self.assertEqual(self.send('/res/LAB.evx')[2], b'lab-payload')
        self.assertNotIn('mode', info)
        self.assertIn(b'src="/player"', self.send('/')[2])
        self.assertEqual(self.send('/player')[2], b'compiled test player')
        self.assertIn(b'application/javascript', self.send('/player')[1])

    def test_http_boundaries(self):
        self.assertEqual(self.send('/api/disc', host='remote.invalid')[0], 403)
        for path in ['/player.ts', '/src/app.ts', '/data/test.cab', '/res/xgame.exe', '/res/../backend.py',
                     '/res/0002.txt', '/saves/../backend.py', '/cd/7/1', '/cd/1/0']:
            self.assertEqual(self.send(path)[0], 404, path)
        self.assertEqual(self.send('/api/saves', method='POST')[0], 501)

    def test_byte_ranges_and_head(self):
        for spec, data in [('bytes=3-5', b'345'), ('bytes=-2', b'89'),
                           ('bytes=8-20', b'89'), ('bytes=7-', b'789')]:
            status, head, body = self.send('/cd/7/0', span=spec)
            self.assertEqual((status, body), (206, data))
            self.assertIn(b'accept-ranges: bytes', head)
            self.assertIn(b'content-range: bytes ', head)
        status, head, body = self.send('/cd/7/0', method='HEAD', span='bytes=1-2')
        self.assertEqual((status, body), (206, b''))
        self.assertIn(b'content-length: 2', head)
        for spec in ['bytes=-0','bytes=10-','bytes=4-2','bytes=1-2,3-4','bytes=-']:
            status, head, body = self.send('/cd/7/0', span=spec)
            self.assertEqual((status, body), (416, b''))
            self.assertIn(b'content-range: bytes */10', head)

    def test_saves_are_read_only_and_names_are_filtered(self):
        self.put('LAB_1.SAV', b'slot')
        self.put('lab_sys.sav', b'history')
        self.put('xgame2.sav', b'legacy')
        self.put('other.sav', b'unrelated')
        self.put('Lab_9.sav', b'x'*1048577)
        if hasattr(os, 'symlink') and os.name != 'nt':
            os.symlink('other.sav', os.path.join(self.root, 'Lab_3.sav'))
        self.assertEqual(json.loads(self.send('/api/saves')[2].decode('ascii')),
                         ['native1.sav','native9.sav','nativesys.sav','xgame2.sav'])
        self.assertEqual(self.send('/saves/NATIVE1.SAV')[2], b'slot')
        self.assertEqual(self.send('/saves/nativesys.sav')[2], b'history')
        self.assertEqual(self.send('/saves/xgame2.sav')[2], b'legacy')
        self.assertEqual(self.send('/saves/native9.sav')[0], 413)
        self.assertEqual(self.send('/saves/other.sav')[0], 404)
        self.assertEqual(self.send('/saves/native1.sav', method='POST')[0], 501)
