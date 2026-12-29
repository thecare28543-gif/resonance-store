"""Append tools/soft3d.js (3D without WebGL) to three.min.js files, or into a single-file page that has three.min.js inlined.
Safe to run again: the old copy is replaced.   python tools/add_soft3d.py <file> [<file> ...]"""
import pathlib, re, sys
src = (pathlib.Path(__file__).parent / 'soft3d.js').read_text(encoding='utf-8').strip()
block = '\n/*RS-SOFT3D-BEGIN*/\n' + src + '\n/*RS-SOFT3D-END*/\n'
for f in map(pathlib.Path, sys.argv[1:]):
    t = f.read_bytes().decode('utf-8')
    t = re.sub(r'\n/\*RS-SOFT3D-BEGIN\*/.*?/\*RS-SOFT3D-END\*/\n', lambda m: '', t, flags=re.S)
    if f.suffix == '.js': t = t + block
    else:
        mark = 'Object.defineProperty(t,"__esModule",{value:!0})}));'
        assert t.count(mark) == 1, f
        t = t.replace(mark, mark + block)
    f.write_bytes(t.encode('utf-8')); print('ok', f)
