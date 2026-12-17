export const videoPresetRunner = String.raw`import json
from pathlib import Path
import subprocess
import sys

with open('/project/.reclaimer/videocaptioner-presets.json', encoding='utf-8') as source:
    presets = json.load(source)['presets']
styles = Path.home() / '.local' / 'share' / 'VideoCaptioner' / 'resource' / 'subtitle_style'
styles.mkdir(parents=True, exist_ok=True)
for name, preset in presets.items():
    if name != Path(name).name or Path(name).suffix != '.json':
        raise ValueError('Invalid bundled subtitle style name')
    with (styles / name).open('x', encoding='utf-8') as target:
        json.dump(preset, target, ensure_ascii=False)
result = subprocess.run(sys.argv[1:], shell=False, stdin=subprocess.DEVNULL, check=False)
raise SystemExit(result.returncode)`;
