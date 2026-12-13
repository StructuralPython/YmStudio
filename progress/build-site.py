"""Builds the progress page for static hosting: index.html plus its media,
each media file renamed with a hash of its content so a CDN can't serve a stale copy.

    python3 progress/build-site.py <media dir> <out dir> [page.html]

The page is progress/index.html unless another is given (explore/includes/index.html).
"""
import hashlib, re, shutil, sys
from pathlib import Path

media, out = Path(sys.argv[1]), Path(sys.argv[2])
page = Path(sys.argv[3] if len(sys.argv) > 3 else Path(__file__).parent / "index.html").read_text()
shutil.rmtree(out, ignore_errors=True)
(out / "media").mkdir(parents=True)

def rename(m):
    attr, name = m.group(1), m.group(2)
    data = (media / name).read_bytes()
    stem, ext = name.rsplit(".", 1)
    hashed = f"{stem}-{hashlib.sha256(data).hexdigest()[:10]}.{ext}"
    (out / "media" / hashed).write_bytes(data)
    return f'{attr}="media/{hashed}"'

(out / "index.html").write_text(re.sub(r'(src|poster)="media/([^"]+)"', rename, page))
print("\n".join(sorted(str(p.relative_to(out)) for p in out.rglob("*") if p.is_file())))
