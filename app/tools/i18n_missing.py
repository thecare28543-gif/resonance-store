"""List Thai text runs in the Resonance web files that lib/i18n-en.js cannot translate yet.
Run from the app folder:  python tools/i18n_missing.py
Add each listed run to lib/i18n-en.js ("Thai": "English"), then run again until it prints 0."""
import re, os, json, sys
sys.stdout.reconfigure(encoding="utf-8")
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TH = '฀-๿'
RUN = re.compile(rf'[{TH}][{TH}0-9 ]*[{TH}]|[{TH}]')
src = open(os.path.join(root, 'lib', 'i18n-en.js'), encoding='utf-8').read()
D = json.loads(src[src.index('{'):src.rindex('}') + 1])
def ok(r):
    if r in D: return True
    parts = [p for p in re.split(r'( +|\d+)', r) if re.search(f'[{TH}]', p)]
    return len(parts) > 1 and all(ok(p) for p in parts)
miss = {}
for f in ['RESONANCE_STORE.html', 'app.js', 'sync.js', 'users.html', 'login.html', 'server.js']:
    s = open(os.path.join(root, f), encoding='utf-8').read()
    s = re.sub(r'<!-- i18n:begin.*?<!-- i18n:end -->', ' ', s, flags=re.S)   # login.html's own copy of the engine
    s = re.sub(r'/\*.*?\*/|<!--.*?-->', ' ', s, flags=re.S)
    s = re.sub(r'(?m)^\s*//.*$', ' ', s)
    if f == 'server.js':   # only messages sent to the browser
        s = ' '.join(re.findall(r"'[^'\n]*'", s))
    for m in RUN.finditer(s):
        r = m.group(0)
        if not ok(r) and r not in ('ภาษาไทย', 'เปลี่ยนเป็นภาษาไทย'): miss.setdefault(r, f)   # the TH/EN button label stays Thai
for r, f in sorted(miss.items(), key=lambda x: x[1]): print(f'{f}\t{r}')
print(len(miss), 'missing', file=sys.stderr)
