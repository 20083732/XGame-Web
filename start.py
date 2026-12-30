# coding: utf-8
"""Local-only XGame Web launcher. Compatible with CPython 2.7 and 3.9."""
from __future__ import print_function, unicode_literals
import sys
sys.dont_write_bytecode = True
import argparse, json, os, re, subprocess, threading, webbrowser, socket, errno
from io import open
try:
    from http.server import BaseHTTPRequestHandler, HTTPServer
    from socketserver import ThreadingMixIn
except ImportError:
    from BaseHTTPServer import BaseHTTPRequestHandler, HTTPServer
    from SocketServer import ThreadingMixIn
import disc

ROOT = disc.ROOT
SAVES = os.path.join(ROOT,'saves')

def native_files(names,folder=SAVES):
    """Expose only supported save names under stable, case-insensitive aliases."""
    result = {}
    if not os.path.isdir(folder):
        return result
    allowed = {name.lower():'native%d.sav' % i for i,name in enumerate(names['slots'])}
    allowed[names['system'].lower()] = 'nativesys.sav'
    # Earlier Web downloads remain readable under their original aliases.
    for key in [str(i) for i in range(len(names['slots']))]+['sys']:
        alias = 'xgame'+key+'.sav'
        allowed.setdefault(alias,alias)
    for name in sorted(os.listdir(folder)):
        alias = allowed.get(name.lower())
        if not alias:
            continue
        target = os.path.join(folder,name)
        if not os.path.islink(target) and os.path.isfile(target):
            result[alias] = target
    return result

def local_cue():
    if os.path.isfile(os.path.join(disc.DATA,'local.json')):
        path = json.loads(read('data/local.json').decode('utf-8')).get('cue')
        if path:
            return os.path.normpath(os.path.join(disc.DATA,path))
    return None

def read(name):
    with open(os.path.join(ROOT,name),'rb') as f:
        return f.read()

def js(mode):
    if mode == 'js':
        return read('web/game.js')
    node = os.environ.get('XGAME_NODE','node')
    if sys.platform == 'darwin' and node == 'node':
        for candidate in ('/opt/homebrew/bin/node','/usr/local/bin/node',
                          '/Applications/ChatGPT.app/Contents/Resources/node'):
            if os.path.isfile(candidate):
                node = candidate
                break
    try:
        return subprocess.check_output([node,'build.cjs','--stdout'],cwd=ROOT)
    except (OSError,subprocess.CalledProcessError):
        raise ValueError('TypeScript build failed. Check Node.js and TypeScript or use --mode js.')

def interval(spec, size):
    if not spec:
        return 0, size
    m = re.match(r'^bytes=(\d*)-(\d*)$',spec.strip())
    if not m or not any(m.groups()):
        return None
    left,right = m.groups()
    if not left:
        a,b = max(0,size-int(right)),size
    else:
        a,b = int(left),min(size,int(right)+1) if right else size
    return (a,b) if a < b else None

class Server(ThreadingMixIn, HTTPServer):
    daemon_threads = True
    allow_reuse_address = True

class Handler(BaseHTTPRequestHandler):
    protocol_version = str('HTTP/1.1')

    def send_header(self, key, value):
        # BaseHTTPServer in Python 2 writes to a binary socket directly.
        BaseHTTPRequestHandler.send_header(self, str(key), str(value))
    def handle(self):
        # A browser may cancel an idle keep-alive connection on track change.
        try:
            BaseHTTPRequestHandler.handle(self)
        except socket.error as exc:
            if exc.errno not in (errno.ECONNRESET, errno.EPIPE, errno.ECONNABORTED):
                raise

    def log_message(self,*args):
        pass

    def headers_for(self, code, mime, size, extra=None):
        self.send_response(code)
        self.send_header('Content-Type',mime)
        self.send_header('Content-Length',str(size))
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Cross-Origin-Resource-Policy','same-origin')
        self.send_header('Content-Security-Policy',
            "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'")
        for k,v in (extra or {}).items():
            self.send_header(k,v)
        self.end_headers()

    def reply(self, data, mime='application/octet-stream', status=200):
        self.headers_for(status,mime,len(data))
        if self.command!='HEAD':
            self.wfile.write(data)

    def stream(self, item):
        spec = self.headers.get('Range')
        segment = interval(spec,item.size)
        more = {'Accept-Ranges':'bytes'}
        if segment is None:
            more['Content-Range'] = 'bytes */%d'%item.size
            self.headers_for(416,item.mime,0,more)
            return
        a,b = segment
        if spec:
            more['Content-Range'] = 'bytes %d-%d/%d'%(a,b-1,item.size)
        self.headers_for(206 if spec else 200,item.mime,b-a,more)
        if self.command!='HEAD':
            for block in item.blocks(a,b):
                self.wfile.write(block)

    def do_GET(self):
        try:
            self.route()
        except (socket.error,IOError):
            self.close_connection = True

    do_HEAD = do_GET

    def route(self):
        server = self.server
        host = self.headers.get('Host','').lower().split(':')[0]
        if host not in ('127.0.0.1','localhost'):
            return self.reply(b'Loopback only','text/plain',403)
        path = self.path.split('?')[0]
        if path in server.static:
            if server.mode=='js' and path in ('/','/game.js','/style.css'):
                source = 'web/index.html' if path=='/' else 'web'+path
                return self.reply(read(source),server.static[path][1])
            return self.reply(*server.static[path])
        if path=='/api/saves':
            return self.reply(json.dumps(sorted(native_files(server.cab.save_names))).encode('ascii'),'application/json')
        if path.startswith('/saves/'):
            slot = native_files(server.cab.save_names).get(path[7:].lower())
            if slot:
                with open(slot,'rb') as f:
                    raw = f.read(1048577)
                if len(raw)>1048576:
                    return self.reply(b'Save is too large','text/plain',413)
                return self.reply(raw)
        if path=='/api/disc':
            tracks,unclear = disc.scan(server.folder,server.cue)
            server.tracks = tracks
            data = dict(mode=server.mode, tracks={str(n):[t.ext for t in group] for n,group in tracks.items()},
                        unnumbered=unclear, python=sys.version.split()[0], saveNames=server.cab.save_names)
            return self.reply(json.dumps(data,ensure_ascii=True).encode('ascii'),'application/json')
        m = re.match(r'^/cd/(\d{1,2})/(\d{1,3})$',path)
        if m:
            num,idx = map(int,m.groups())
            group = server.tracks.get(num,[])
            if idx < len(group):
                return self.stream(group[idx])
        if path.startswith('/res/'):
            name = path[5:].lower()
            if name in server.cab.items:
                return self.reply(server.cab.read(name))
        self.reply(b'Not found','text/plain',404)

def make_server(port, cabinet, folder, cue, mode, container=False):
    static = {'/':(read('web/index.html'),'text/html; charset=utf-8'),
              '/style.css':(read('web/style.css'),'text/css; charset=utf-8'),
              '/xgame.svg':(read('web/xgame.svg'),'image/svg+xml'),
              '/game.js':(js(mode),'application/javascript; charset=utf-8')}
    # Docker forwards to the container interface. Compose publishes only on host loopback.
    server = Server(('0.0.0.0' if container else '127.0.0.1',port),Handler)
    server.cab,server.folder,server.cue,server.mode = cabinet,folder,cue,mode
    server.static = static
    server.tracks,unused = disc.scan(folder,cue)
    return server

def disc_source(folder, container=False):
    names = [n for n in os.listdir(folder) if os.path.isfile(os.path.join(folder,n))]
    for name in names:
        if name.lower() == 'data1.cab':
            return os.path.join(folder,name)
    images = [os.path.join(folder,n) for n in names if n.lower().endswith('.iso')]
    if len(images) != 1:
        raise ValueError('Place DATA1.CAB or exactly one Disc 1 ISO in data/.')
    if container:
        return images[0]
    return disc.import_disc(images[0], os.path.join(folder,'DATA1.CAB'))

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mode',choices=['js','ts'],default='js',help='prebuilt JavaScript or live TypeScript build')
    parser.add_argument('--disc',type=disc.pathstr,help='Disc 1 ISO, directory or CAB to copy once')
    parser.add_argument('--cab',type=disc.pathstr,help='use this CAB in place')
    parser.add_argument('--cue',type=disc.pathstr,help='optional Disc 2 single-BIN CUE')
    parser.add_argument('--audio',type=disc.pathstr,default=disc.AUDIO,help='directory of CD-DA tracks')
    parser.add_argument('--port',type=int,default=19898)
    parser.add_argument('--container',action='store_true',
                        help='read mounted data in place, listen on container interfaces and skip browser launch')
    parser.add_argument('--no-browser',action='store_true')
    parser.add_argument('--check',action='store_true',help='verify resources and selected build, then exit')
    args = parser.parse_args()
    if args.disc and args.cab:
        parser.error('Choose --disc or --cab')
    if args.container and args.disc:
        parser.error('Mount Disc 1 in data/ for read-only container access.')
    if not args.container:
        for folder in (disc.DATA,disc.AUDIO,SAVES):
            if not os.path.isdir(folder):
                os.makedirs(folder)
    if args.disc:
        source = disc.import_disc(args.disc)
    else:
        source = args.cab or disc_source(disc.DATA, args.container)
    cabinet = disc.Cabinet(source)
    if not args.cue:
        args.cue = local_cue()
    if args.check:
        print('CAB OK. Readable entries:',len(cabinet.items),'| Build bytes:',len(js(args.mode)))
        print('CD-DA:',sorted(disc.scan(args.audio,args.cue)[0]))
        return
    server = make_server(args.port, cabinet,args.audio,args.cue,args.mode,args.container)
    print('XGame Web',args.mode.upper(),'| Python',sys.version.split()[0],'| CD-DA',len(server.tracks))
    if args.container:
        print('Ready on container port',server.server_address[1],'| Use the published loopback port.')
    else:
        url = 'http://127.0.0.1:%d/' % server.server_address[1]
        print(url,'  Ctrl+C to stop')
        if not args.no_browser:
            threading.Timer(0.3,webbrowser.open,(url,)).start()
    sys.stdout.flush()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()

if __name__ == '__main__':
    try:
        main()
    except (ValueError,OSError,IOError) as e:
        sys.exit('XGame Web: '+repr(e))
