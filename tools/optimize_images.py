"""Offline image optimization. Originals must be backed up before running.
Run manually with: python tools/optimize_images.py
Existing JPEG names/URLs stay unchanged; album thumbnails are WebP.
"""
from pathlib import Path
from io import BytesIO
import json
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
THUMBS = ROOT / 'source/images/album-thumbs'
THUMBS.mkdir(parents=True, exist_ok=True)
paths = sorted(set(
    p for folder in (ROOT / 'source/images', ROOT / 'themes/kuri/source/images')
    for p in folder.rglob('*')
    if p.suffix.lower() in ('.jpg', '.jpeg', '.png')
    and 'album-thumbs' not in p.parts
))
report_path = ROOT / 'docs/image-optimization.json'
manifest = ROOT / 'source/_data/image_sizes.json'
previous = json.loads(report_path.read_text(encoding='utf-8')) if report_path.exists() else {}
processed = {item['file']: item for item in previous.get('images', [])}
report = []
sizes = json.loads(manifest.read_text(encoding='utf-8')) if manifest.exists() else {}
for p in paths:
    before = p.stat().st_size
    relative = p.relative_to(ROOT).as_posix()
    old = processed.get(relative)
    if old and old['after'] == before:
        # Keep the first-run size comparison and avoid lossy recompression.
        report.append(old)
        continue
    with Image.open(p) as original:
        if getattr(original, 'is_animated', False) and original.format != 'MPO':
            continue
        # MPO JPEG photos may contain an HDR gain map; export the base frame as
        # a standard JPEG for broad browser support. Backups retain all frames.
        image = ImageOps.exif_transpose(original)
        # Small interface icons stay at their original resolution.
        max_side = 512 if p.name in ('dog.jpg', 'guan.jpg', 'avatar.jpg') else 1920
        image.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
        output = BytesIO()
        if p.suffix.lower() in ('.jpg', '.jpeg'):
            image = image.convert('RGB')
            image.save(output, 'JPEG', quality=82, optimize=True, progressive=True)
        else:
            image.save(output, 'PNG', optimize=True)
        optimized = output.getvalue()
        if len(optimized) < before:
            p.write_bytes(optimized)
        # Generate from the optimized file; no mismatch if original was smaller.
        with Image.open(p) as current:
            current = ImageOps.exif_transpose(current)
            if p.parent == ROOT / 'source/images/love':
                current.thumbnail((640, 640), Image.Resampling.LANCZOS)
                thumb = THUMBS / (p.name + '.webp')
                current.save(thumb, 'WEBP', quality=78, method=6)
                sizes['/images/love/' + p.name] = {
                    'src': '/images/album-thumbs/' + thumb.name,
                    'width': current.width, 'height': current.height,
                }
    report.append({'file': p.relative_to(ROOT).as_posix(), 'before': before, 'after': p.stat().st_size})

manifest.parent.mkdir(parents=True, exist_ok=True)
manifest.write_text(json.dumps(sizes, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
summary = {
    'files': len(report), 'before': sum(r['before'] for r in report),
    'after': sum(r['after'] for r in report),
    'thumbnail_bytes': sum(p.stat().st_size for p in THUMBS.glob('*.webp')),
    'thumbnails': len(sizes), 'images': report,
}
report_path.parent.mkdir(parents=True, exist_ok=True)
report_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(json.dumps({k: v for k, v in summary.items() if k != 'images'}))
