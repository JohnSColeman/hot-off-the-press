#!/usr/bin/env python3
"""Serve Hot Off The Press! on http://localhost:8080 so it can be installed as an app."""
import http.server, socketserver, os, webbrowser
os.chdir(os.path.dirname(os.path.abspath(__file__)))
PORT = 8080
class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".webmanifest": "application/manifest+json", ".js": "text/javascript"}
with socketserver.TCPServer(("127.0.0.1", PORT), H) as httpd:
    print(f"Hot Off The Press! is running at http://localhost:{PORT}/  (Ctrl+C to stop)")
    webbrowser.open(f"http://localhost:{PORT}/")
    httpd.serve_forever()
