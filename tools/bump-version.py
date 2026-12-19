# -*- coding: utf-8 -*-
"""把记忆中枢工程版本升到指定版本，并同步所有 dsh-memory-hub-* 互相依赖版本。

用法：python tools\bump-version.py 2.9.5
"""
import io
import json
import os
import sys

ROOT = r"F:\deepseek-work\projects\dsh-memory-hub"
PACKAGES = os.path.join(ROOT, "packages")
VERSION = sys.argv[1] if len(sys.argv) > 1 else "2.9.5"

files = [os.path.join(ROOT, "package.json")]
for d in sorted(os.listdir(PACKAGES)):
    p = os.path.join(PACKAGES, d, "package.json")
    if os.path.isfile(p):
        files.append(p)

changed = []
for f in files:
    data = json.loads(io.open(f, encoding="utf-8").read())
    data["version"] = VERSION
    for key in ("dependencies", "devDependencies", "peerDependencies", "optionalDependencies"):
        dep = data.get(key)
        if isinstance(dep, dict):
            for name, ver in list(dep.items()):
                if name.startswith("dsh-memory-hub-") and isinstance(ver, str) and ver.startswith("2."):
                    dep[name] = VERSION
    io.open(f, "w", encoding="utf-8").write(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    changed.append(os.path.relpath(f, ROOT))
print("version", VERSION, "changed", len(changed))
