#!/usr/bin/env python3
"""
DangMath Local TeX Compiler Bridge (zero dependencies, Python 3.8+)
------------------------------------------------------------------
Chạy script này trên máy tính đã cài TeX Live hoặc MiKTeX để DangMath
biên dịch LaTeX/TikZ trực tiếp trên máy bạn:
  • Nhanh hơn 5–10 lần (nhờ cache .aux/.toc/.out giữa các lần dịch)
  • Không bị lỗi giới hạn tốc độ HTTP 429 hay timeout của server online
  • Hình TikZ / tkz-tab / tkz-euclide / pgfplots chính xác 100% như TeXstudio
  • Hỗ trợ cả pdflatex, xelatex, lualatex, PSTricks và file sách lớn

Cách chạy:
  python local_tex_bridge.py
  (Mặc định lắng nghe duy nhất tại http://127.0.0.1:48123)
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

HOST = "127.0.0.1"
PORT = int(os.environ.get("DANGMATH_TEX_PORT", "48123"))
CACHE_ROOT = Path(tempfile.gettempdir()) / "dangmath_tex_cache"
ALLOWED_COMPILERS = {"pdflatex", "xelatex", "lualatex"}


def detect_tools() -> dict[str, bool]:
    return {
        "latexmk": shutil.which("latexmk") is not None,
        "pdflatex": shutil.which("pdflatex") is not None,
        "xelatex": shutil.which("xelatex") is not None,
        "lualatex": shutil.which("lualatex") is not None,
        "pdftocairo": shutil.which("pdftocairo") is not None,
        "pdf2svg": shutil.which("pdf2svg") is not None,
        "dvisvgm": shutil.which("dvisvgm") is not None,
    }


DEFAULT_TIKZ_PREAMBLE = r"""\documentclass[tikz,border=4pt]{standalone}
\usepackage[utf8]{vietnam}
\usepackage{amsmath,amssymb,amsfonts,mathrsfs,mathtools}
\usepackage[dvipsnames,svgnames,table]{xcolor}
\usepackage{tikz}
\usepackage{tkz-tab}
\usepackage{tkz-euclide}
\usepackage{pgfplots}
\pgfplotsset{compat=1.18}
\usetikzlibrary{calc,angles,quotes,intersections,patterns,arrows.meta,positioning,backgrounds,shapes.geometric}
\providecommand{\heva}[1]{\left\{\begin{aligned}#1\end{aligned}\right.}
\providecommand{\hoac}[1]{\left[\begin{aligned}#1\end{aligned}\right.}
"""


def convert_pdf_to_svg(pdf_path: Path, svg_path: Path, tools: dict[str, bool]) -> tuple[bool, str]:
    if tools.get("pdftocairo"):
        out_prefix = str(svg_path.with_suffix(""))
        res = subprocess.run(
            ["pdftocairo", "-svg", "-l", "1", str(pdf_path), out_prefix],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            timeout=30,
        )
        # pdftocairo -svg writes <prefix>.svg when single output filename given without extension, or exact path if .svg given
        candidate = svg_path
        if not candidate.exists() and Path(out_prefix).exists():
            Path(out_prefix).rename(candidate)
        if candidate.exists():
            return True, ""
        # Fallback: pass explicit .svg path
        res2 = subprocess.run(
            ["pdftocairo", "-svg", str(pdf_path), str(svg_path)],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            timeout=30,
        )
        if svg_path.exists():
            return True, ""
        return False, (res2.stdout or res.stdout).decode("utf-8", errors="replace")[-1000:]

    if tools.get("pdf2svg"):
        res = subprocess.run(
            ["pdf2svg", str(pdf_path), str(svg_path), "1"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            timeout=30,
        )
        if svg_path.exists():
            return True, ""
        return False, res.stdout.decode("utf-8", errors="replace")[-1000:]

    if tools.get("dvisvgm"):
        res = subprocess.run(
            ["dvisvgm", "--pdf", "--no-fonts", "-o", str(svg_path), str(pdf_path)],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            timeout=30,
        )
        if svg_path.exists():
            return True, ""
        return False, res.stdout.decode("utf-8", errors="replace")[-1000:]

    return False, "Chưa thấy công cụ chuyển PDF→SVG (cài pdftocairo / poppler, pdf2svg hoặc dvisvgm)."


def render_tikz_svg(tikz_code: str, compiler: str = "pdflatex") -> tuple[bool, bytes | None, str, bool]:
    tools = detect_tools()
    if not tools.get(compiler):
        return False, None, f"Không tìm thấy '{compiler}' trong PATH.", False

    cache_dir = CACHE_ROOT / "tikz_svg"
    cache_dir.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256(f"{compiler}\n{tikz_code}".encode("utf-8")).hexdigest()[:24]
    svg_cache = cache_dir / f"{digest}.svg"
    if svg_cache.exists() and svg_cache.stat().st_size > 20:
        return True, svg_cache.read_bytes(), "", True

    work_dir = cache_dir / f"tmp_{digest}"
    work_dir.mkdir(parents=True, exist_ok=True)
    tex_file = work_dir / "fig.tex"
    pdf_file = work_dir / "fig.pdf"
    svg_file = work_dir / "fig.svg"
    tex_src = f"{DEFAULT_TIKZ_PREAMBLE}\\begin{{document}}\n{tikz_code}\n\\end{{document}}\n"
    tex_file.write_text(tex_src, encoding="utf-8")

    try:
        res = subprocess.run(
            [compiler, "-interaction=nonstopmode", "-file-line-error", "fig.tex"],
            cwd=str(work_dir),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            timeout=45,
        )
        if not pdf_file.exists() or res.returncode != 0:
            log_text = res.stdout.decode("utf-8", errors="replace")[-4000:]
            return False, None, log_text, False

        ok_svg, err_svg = convert_pdf_to_svg(pdf_file, svg_file, tools)
        if not ok_svg or not svg_file.exists():
            return False, None, err_svg, False

        svg_bytes = svg_file.read_bytes()
        svg_cache.write_bytes(svg_bytes)
        return True, svg_bytes, "", False
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


def safe_rel_path(raw: str) -> Path:
    s = str(raw or "").strip().replace("\\", "/")
    if not s or s.startswith("/") or re.match(r"^[a-zA-Z]:", s):
        raise ValueError(f"Đường dẫn không hợp lệ: {raw}")
    parts = [p for p in s.split("/") if p and p != "."]
    if any(p == ".." for p in parts):
        raise ValueError(f"Đường dẫn chứa '..' không được phép: {raw}")
    return Path(*parts)


def ensure_sol_dirs(build_dir: Path, resources: list[dict]) -> None:
    sol_re = re.compile(r"\\Opensolutionfile\{[^}]+\}\[([^\]/]+)/[^\]]+\]")
    for r in resources:
        content = r.get("content")
        if not isinstance(content, str):
            continue
        for m in sol_re.finditer(content):
            rel = m.group(1).strip()
            try:
                (build_dir / safe_rel_path(rel)).mkdir(parents=True, exist_ok=True)
            except ValueError:
                pass


def write_resources(build_dir: Path, resources: list[dict]) -> str:
    main_rel = "main.tex"
    keep_paths: set[Path] = set()

    for r in resources:
        rel_str = r.get("path") or ("main.tex" if r.get("main") else "")
        rel = safe_rel_path(rel_str)
        if r.get("main"):
            main_rel = rel.as_posix()
        target = build_dir / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        keep_paths.add(rel)

        if "file" in r and isinstance(r["file"], str):
            raw_bytes = base64.b64decode(r["file"])
            if not target.exists() or target.read_bytes() != raw_bytes:
                target.write_bytes(raw_bytes)
        else:
            raw_bytes = str(r.get("content", "")).encode("utf-8")
            # Avoid rewriting unchanged files so latexmk keeps cached passes valid
            if not target.exists() or target.read_bytes() != raw_bytes:
                target.write_bytes(raw_bytes)

    ensure_sol_dirs(build_dir, resources)
    return main_rel


def run_tex_build(
    build_dir: Path,
    main_rel: str,
    compiler: str,
    shell_escape: bool = False,
    bibliography: bool = False,
) -> tuple[bool, bytes | None, str]:
    tools = detect_tools()
    if not tools.get(compiler):
        return (
            False,
            None,
            f"Không tìm thấy lệnh '{compiler}' trên máy. Hãy kiểm tra đã cài TeX Live hoặc MiKTeX và thêm vào PATH.",
        )

    main_stem = Path(main_rel).stem
    pdf_path = build_dir / f"{main_stem}.pdf"
    log_path = build_dir / f"{main_stem}.log"
    extra = ["-shell-escape"] if shell_escape else []

    if tools.get("latexmk"):
        mode_flag = {"pdflatex": "-pdf", "xelatex": "-xelatex", "lualatex": "-lualatex"}[compiler]
        bib_flag = "-bibtex" if bibliography else "-nobibtex"
        cmd = [
            "latexmk",
            mode_flag,
            bib_flag,
            "-interaction=nonstopmode",
            "-file-line-error",
            "-synctex=0",
            *extra,
            main_rel,
        ]
        res = subprocess.run(
            cmd,
            cwd=str(build_dir),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            timeout=180,
        )
        stdout_text = res.stdout.decode("utf-8", errors="replace")
        log_text = log_path.read_text(encoding="utf-8", errors="replace") if log_path.exists() else stdout_text
        if pdf_path.exists() and res.returncode == 0:
            return True, pdf_path.read_bytes(), log_text
        return False, None, (log_text or stdout_text)[-24000:]

    # Fallback without latexmk: run up to 2 passes if cross-refs / TikZ remember picture detected
    cmd = [compiler, "-interaction=nonstopmode", "-file-line-error", *extra, main_rel]
    combined = ""
    for run_idx in range(2):
        res = subprocess.run(
            cmd,
            cwd=str(build_dir),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            timeout=180,
        )
        combined = res.stdout.decode("utf-8", errors="replace")
        log_text = log_path.read_text(encoding="utf-8", errors="replace") if log_path.exists() else combined
        if res.returncode != 0 and not pdf_path.exists():
            return False, None, (log_text or combined)[-24000:]
        if run_idx == 0 and not re.search(r"Rerun|Label\(s\) may have changed", log_text, re.I):
            break

    if pdf_path.exists():
        return True, pdf_path.read_bytes(), combined
    return False, None, combined[-24000:]


class BridgeHandler(BaseHTTPRequestHandler):
    def _set_cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        print(f"[DangMath-TeX] {format % args}")

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self._set_cors()
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        if self.path.split("?")[0] == "/health":
            payload = json.dumps({"ok": True, "version": "1.1", "tools": detect_tools()}).encode("utf-8")
            self.send_response(200)
            self._set_cors()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        self.send_response(404)
        self._set_cors()
        self.end_headers()

    def do_POST(self) -> None:  # noqa: N802
        route = self.path.split("?")[0]
        if route == "/render-tikz":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
            except Exception as exc:
                self._send_json(400, {"error": f"JSON không hợp lệ: {exc}"})
                return

            tikz_code = str(body.get("tikz", "")).strip()
            if not tikz_code or "\\begin{tikzpicture}" not in tikz_code:
                self._send_json(400, {"error": "Thiếu khối \\begin{tikzpicture}...\\end{tikzpicture}."})
                return

            compiler = str(body.get("compiler", "pdflatex")).lower()
            if compiler not in ALLOWED_COMPILERS:
                compiler = "pdflatex"

            try:
                ok, svg_bytes, err_log, cached = render_tikz_svg(tikz_code, compiler)
            except subprocess.TimeoutExpired:
                self._send_json(504, {"error": "Quá thời gian dựng SVG TikZ (45 giây)."})
                return
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
                return

            if ok and svg_bytes is not None:
                self.send_response(200)
                self._set_cors()
                self.send_header("Content-Type", "image/svg+xml; charset=utf-8")
                self.send_header("X-Tikz-Cache", "hit" if cached else "miss")
                self.send_header("Content-Length", str(len(svg_bytes)))
                self.end_headers()
                self.wfile.write(svg_bytes)
            else:
                self._send_json(400, {"error": "Không dựng được SVG TikZ.", "logs": err_log})
            return

        if route != "/compile":
            self.send_response(404)
            self._set_cors()
            self.end_headers()
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            body = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception as exc:
            self._send_json(400, {"error": f"JSON không hợp lệ: {exc}"})
            return

        compiler = str(body.get("compiler", "pdflatex")).lower()
        if compiler not in ALLOWED_COMPILERS:
            self._send_json(400, {"error": f"Compiler không được hỗ trợ: {compiler}"})
            return

        resources = body.get("resources")
        if not isinstance(resources, list) or not resources:
            self._send_json(400, {"error": "Thiếu danh sách file resources."})
            return

        project_key = str(body.get("projectKey", "default"))
        digest = hashlib.sha1(project_key.encode("utf-8")).hexdigest()[:12]
        build_dir = CACHE_ROOT / digest
        build_dir.mkdir(parents=True, exist_ok=True)

        shell_escape = bool(body.get("shellEscape", False))
        bibliography = bool((body.get("options") or {}).get("compiler", {}).get("bibliography", False))

        try:
            main_rel = write_resources(build_dir, resources)
            ok, pdf_bytes, logs = run_tex_build(build_dir, main_rel, compiler, shell_escape, bibliography)
        except ValueError as exc:
            self._send_json(400, {"error": str(exc)})
            return
        except subprocess.TimeoutExpired:
            self._send_json(504, {"error": "Quá thời gian biên dịch (180 giây)."})
            return
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})
            return

        if ok and pdf_bytes is not None:
            self.send_response(200)
            self._set_cors()
            self.send_header("Content-Type", "application/pdf")
            self.send_header("Content-Length", str(len(pdf_bytes)))
            self.end_headers()
            self.wfile.write(pdf_bytes)
        else:
            self._send_json(400, {"error": "Biên dịch LaTeX thất bại.", "logs": logs})

    def _send_json(self, code: int, obj: dict) -> None:
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self._set_cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


def main() -> None:
    tools = detect_tools()
    print("=" * 56)
    print("  DangMath Local TeX Compiler Bridge v1.0")
    print("=" * 56)
    print(f"  Địa chỉ: http://{HOST}:{PORT}")
    print(f"  Cache  : {CACHE_ROOT}")
    print("  Công cụ:")
    for k, ok in tools.items():
        print(f"    - {k:10s}: {'✓ Sẵn sàng' if ok else '✗ Chưa thấy trong PATH'}")
    print("-" * 56)
    if not any(tools[k] for k in ALLOWED_COMPILERS):
        print("  ⚠ Chưa tìm thấy pdflatex/xelatex/lualatex trong PATH!")
        print("    Hãy cài TeX Live hoặc MiKTeX rồi chạy lại script này.")
    print("  Giữ cửa sổ này mở khi dùng DangMath. Nhấn Ctrl+C để dừng.")
    print("=" * 56)
    sys.stdout.flush()

    server = HTTPServer((HOST, PORT), BridgeHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nĐã dừng DangMath Local TeX Bridge.")


if __name__ == "__main__":
    main()
