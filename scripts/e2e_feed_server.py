"""Uçtan uca güncelleme testi için sahte GitHub Releases beslemesi (yalnızca 127.0.0.1)."""
import http.server
import os
import sys

ROOT = sys.argv[1]
TAG = sys.argv[2]
PORT = int(sys.argv[3])


class Handler(http.server.BaseHTTPRequestHandler):
    def _route(self):
        if self.path.rstrip('/') == '/releases/latest':
            self.send_response(302)
            self.send_header('Location', f'/releases/tag/{TAG}')
            self.send_header('Content-Length', '0')
            self.send_header('Connection', 'close')
            self.end_headers()
            return None
        if self.path.startswith('/releases/tag/'):
            self.send_response(200)
            self.send_header('Content-Type', 'text/html')
            self.send_header('Content-Length', '2')
            self.end_headers()
            return b'ok'
        prefix = f'/releases/download/{TAG}/'
        if self.path.startswith(prefix):
            name = os.path.basename(self.path[len(prefix):])
            full = os.path.join(ROOT, name)
            if os.path.isfile(full):
                data = open(full, 'rb').read()
                self.send_response(200)
                self.send_header('Content-Type', 'application/octet-stream')
                self.send_header('Content-Length', str(len(data)))
                self.end_headers()
                return data
        self.send_response(404)
        self.send_header('Content-Length', '0')
        self.send_header('Connection', 'close')
        self.end_headers()
        return None

    def do_HEAD(self):
        self._route()

    def do_GET(self):
        body = self._route()
        if body:
            self.wfile.write(body)

    def log_message(self, fmt, *args):
        sys.stderr.write('[feed] ' + (fmt % args) + '\n')


http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
