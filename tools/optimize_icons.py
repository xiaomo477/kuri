"""侧边栏图标压缩 & 清理。

- 把 source/images/icons 下的位图缩到 64px 以内（侧边栏实际显示 18px）
- 删除 manifest 里已不再引用的图标文件
- jpg 统一转 png（保留透明），ICO 输出多尺寸
Run: python tools/optimize_icons.py
"""
from __future__ import annotations

import json
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
ICON_DIR = ROOT / 'source/images/icons'
MANIFEST = ROOT / 'source/_data/sidebar_icons.json'
MAX_EDGE = 64

manifest: dict[str, str] = json.loads(MANIFEST.read_text(encoding='utf-8'))
referenced = {value.rsplit('/', 1)[-1] for value in manifest.values()}

# 1) 清理不再引用的旧图标
removed = []
for path in ICON_DIR.iterdir():
    if path.is_file() and path.name not in referenced:
        path.unlink()
        removed.append(path.name)

before_total = sum(p.stat().st_size for p in ICON_DIR.iterdir() if p.is_file())
changed = []

for host, rel in list(manifest.items()):
    path = ROOT / 'source' / rel.lstrip('/')
    if not path.exists():
        continue
    suffix = path.suffix.lower()
    if suffix not in ('.png', '.jpg', '.jpeg', '.ico', '.webp'):
        continue

    original_size = path.stat().st_size
    try:
        image = Image.open(path)
        image.load()
    except Exception as exc:  # noqa: BLE001
        print(f'跳过（无法读取）{path.name}: {exc}')
        continue

    image = image.convert('RGBA')
    if max(image.size) > MAX_EDGE:
        image.thumbnail((MAX_EDGE, MAX_EDGE), Image.LANCZOS)

    target = path
    if suffix in ('.jpg', '.jpeg'):
        target = path.with_suffix('.png')

    try:
        if target.suffix.lower() == '.ico':
            image.save(target, format='ICO', sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])
        elif target.suffix.lower() == '.webp':
            image.save(target, format='WEBP', quality=90, method=6)
        else:
            image.save(target, format='PNG', optimize=True)
    except Exception as exc:  # noqa: BLE001
        print(f'跳过（写入失败）{path.name}: {exc}')
        continue

    if target != path:
        path.unlink()

    new_size = target.stat().st_size
    if new_size >= original_size and target == path:
        # 变大就保留原图
        continue
    manifest[host] = f'/images/icons/{target.name}'
    changed.append((target.name, original_size, new_size))

after_total = sum(p.stat().st_size for p in ICON_DIR.iterdir() if p.is_file())

MANIFEST.write_text(json.dumps(dict(sorted(manifest.items())), indent=2, ensure_ascii=False) + '\n', encoding='utf-8')

print(f'清理旧图标 {len(removed)} 个' + (f': {", ".join(removed)}' if removed else ''))
print(f'压缩 {len(changed)} 个文件')
for name, old, new in sorted(changed, key=lambda x: x[1] - x[2], reverse=True)[:10]:
    print(f'  {name}: {old/1024:.0f}KB -> {new/1024:.0f}KB')
print(f'总计: {before_total/1024:.0f}KB -> {after_total/1024:.0f}KB')
