import json
import pathlib
import sys

root = pathlib.Path(sys.argv[1])
bevy = json.loads((root / "bevy-browser.json").read_text())
three = json.loads((root / "three-browser.json").read_text())
assert bevy["browser"] == three["browser"]
metrics = (
    "startupMs",
    "resourceBytes",
    "estimatedGzipBytes",
    "animationFrameMedianMs",
    "animationFrameP95Ms",
)
result = {
    "browser": bevy["browser"],
    "environment": bevy["environment"],
    "metrics": {
        metric: {"bevy": bevy[metric], "three": three[metric]}
        for metric in metrics
    },
    "scope": "Same runner, geometry, Rust rules and browser journey; lighting and engine defaults differ. Not physical-device certification.",
}
print(json.dumps(result, indent=2))
