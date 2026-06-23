#!/usr/bin/env python3
import os
import sys
import json
import time
import urllib.parse
import webbrowser
import threading
from http.server import SimpleHTTPRequestHandler, HTTPServer

# Get the project root folder (parent of editor/)
EDITOR_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(EDITOR_DIR)

class EditorHTTPRequestHandler(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        # Parse URL path and decode URL-encoded characters (like %20 for spaces)
        parsed_url = urllib.parse.urlparse(path)
        path = urllib.parse.unquote(parsed_url.path)
        
        # If root, serve index.html from editor directory
        if path == "/" or path == "/index.html":
            return os.path.join(EDITOR_DIR, "index.html")
            
        # If it starts with /assets/, serve from editor/assets/
        if path.startswith("/assets/"):
            rel_path = path[8:].lstrip("/") # length of "/assets/" is 8
            return os.path.join(EDITOR_DIR, "assets", rel_path)
            
        # If it starts with /output/, serve from output/
        if path.startswith("/output/"):
            rel_path = path[8:].lstrip("/") # length of "/output/" is 8
            return os.path.join(PROJECT_ROOT, "output", rel_path)
            
        # Fallback to standard translate_path relative to EDITOR_DIR
        return os.path.join(EDITOR_DIR, path.lstrip("/"))

    def get_output_files(self):
        media_extensions = ('.mp4', '.mp3', '.m4a', '.wav', '.mov', '.ogg', '.webm')
        output_dir = os.path.join(PROJECT_ROOT, "output")
        files = []
        
        if os.path.exists(output_dir):
            try:
                all_files = os.listdir(output_dir)
                # Find all media files
                media_files = [f for f in all_files if f.lower().endswith(media_extensions)]
                # Find all srt files
                srt_files = [f for f in all_files if f.lower().endswith('.srt')]
                
                # Sort to ensure stable list ordering (newest files first if possible, or alphabetical)
                # Let's sort by modification time (newest first)
                def get_mtime(f):
                    try:
                        return os.path.getmtime(os.path.join(output_dir, f))
                    except Exception:
                        return 0
                
                media_files.sort(key=get_mtime, reverse=True)
                srt_files.sort(key=get_mtime, reverse=True)
                
                for m in media_files:
                    base, _ = os.path.splitext(m)
                    matching_srt = f"{base}.srt"
                    has_srt = matching_srt in srt_files
                    files.append({
                        "mediaName": m,
                        "mediaPath": f"/output/{m}",
                        "srtName": matching_srt if has_srt else None,
                        "srtPath": f"/output/{matching_srt}" if has_srt else None
                    })
                    if has_srt:
                        srt_files.remove(matching_srt)
                
                # Orphan srt files (srt without matching media files)
                for s in srt_files:
                    files.append({
                        "mediaName": None,
                        "mediaPath": None,
                        "srtName": s,
                        "srtPath": f"/output/{s}"
                    })
            except Exception as e:
                print(f"Error listing output directory: {e}")
                
        return files

    def do_GET(self):
        if self.path == "/api/list":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
            self.end_headers()
            
            files = self.get_output_files()
            self.wfile.write(json.dumps(files).encode('utf-8'))
            return
            
        super().do_GET()

    def do_POST(self):
        if self.path == "/api/save":
            content_length = int(self.headers.get('Content-Length', 0))
            post_data = self.rfile.read(content_length)
            
            try:
                data = json.loads(post_data.decode('utf-8'))
                filename = data.get('filename')
                content = data.get('content')
                
                if not filename or content is None:
                    raise ValueError("Missing filename or content")
                
                # Security check: prevent directory traversal
                filename = os.path.basename(filename)
                if not filename.endswith('.srt'):
                    raise ValueError("Invalid file extension. Only .srt allowed.")
                
                output_dir = os.path.normpath(os.path.join(PROJECT_ROOT, "output"))
                output_path = os.path.normpath(os.path.join(output_dir, filename))
                
                # Ensure path is indeed inside output/
                if not output_path.startswith(output_dir):
                    raise ValueError("Access denied")
                
                # Create output folder if it doesn't exist
                os.makedirs(output_dir, exist_ok=True)
                
                # Save the file with UTF-8 encoding
                with open(output_path, 'w', encoding='utf-8') as f:
                    f.write(content)
                
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"status": "success", "message": f"Saved to {filename}"}).encode('utf-8'))
            except Exception as e:
                self.send_response(400)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"status": "error", "message": str(e)}).encode('utf-8'))
            return
            
        self.send_response(404)
        self.end_headers()

def open_browser(port):
    time.sleep(1.0)
    url = f"http://localhost:{port}/"
    print(f"Opening browser at {url}...")
    webbrowser.open(url)

def run_server(port=8000):
    # Enable serving from PROJECT_ROOT context or EDITOR_DIR
    server_address = ('', port)
    
    # Try different ports if default 8000 is taken
    max_attempts = 10
    httpd = None
    for attempt in range(max_attempts):
        try:
            httpd = HTTPServer(server_address, EditorHTTPRequestHandler)
            break
        except OSError:
            print(f"Port {port} is busy. Trying {port + 1}...")
            port += 1
            server_address = ('', port)
            
    if not httpd:
        print("Error: Could not find an open port to start the server.")
        sys.exit(1)
        
    print(f"\n=======================================================")
    print(f"[TikTok Subtitle Editor Server Running]")
    print(f"Local URL: http://localhost:{port}/")
    print(f"Press Ctrl+C in this console to stop the server.")
    print(f"=======================================================\n")
    
    # Open browser automatically in a background thread
    threading.Thread(target=open_browser, args=(port,), daemon=True).start()
    
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping server...")
        httpd.server_close()
        print("Server stopped.")

if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description="Start the subtitle editor server.")
    parser.add_init_arguments = True
    parser.add_argument("--port", type=int, default=8000, help="Port to run the server on (default: 8000)")
    args = parser.parse_args()
    
    run_server(args.port)
