import gzip
import json
import pathlib
import sys


def sizes(path):
    contents = pathlib.Path(path).read_bytes()
    return {"bytes": len(contents), "gzip_bytes": len(gzip.compress(contents, mtime=0))}


before = sizes(sys.argv[1])
after = sizes(sys.argv[2])
result = {
    "before": before,
    "after": after,
    "gzip_reduction_percent": round(100 * (1 - after["gzip_bytes"] / before["gzip_bytes"]), 2),
    "target_gzip_bytes": 5_000_000,
    "within_target": after["gzip_bytes"] <= 5_000_000,
}
print(json.dumps(result, indent=2))
if after["gzip_bytes"] >= before["gzip_bytes"]:
    raise SystemExit("Optimized WASM does not improve compressed transfer size")
