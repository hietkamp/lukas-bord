# Haalt de boom uit het Lukas-logo en maakt van elk blad een los pad (public/boom.js).
import re, json
svg = open('public/logo.svg').read()
AANTAL = {'m':2,'l':2,'h':1,'v':1,'c':6,'s':4,'q':4,'t':2,'a':7,'z':0}
def delen(d):
    tok = re.findall(r'[A-Za-z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?', d)
    i, x, y, sx, sy, cmd, uit = 0, 0.0, 0.0, 0.0, 0.0, None, []
    while i < len(tok):
        if tok[i].isalpha(): cmd = tok[i]; i += 1
        k = cmd.lower(); rel = cmd.islower()
        if k == 'z':
            uit[-1]['d'] += 'z'; x, y = sx, sy; cmd = None; continue
        a = []
        for j in range(AANTAL[k]):
            if k == 'a' and j in (3, 4):   # vlaggen mogen aan elkaar geschreven zijn
                if len(tok[i]) > 1 and tok[i][0] in '01': tok[i:i+1] = [tok[i][0], tok[i][1:]]
            a.append(float(tok[i])); i += 1
        bx, by = (x, y) if rel else (0, 0)
        if k == 'm':
            x, y = bx + a[0], by + a[1]; sx, sy = x, y
            uit.append({'d': f'M{x:g} {y:g}', 'p': [(x, y)]}); cmd = 'l' if rel else 'L'; continue
        punten = []
        if k == 'h': x = (x if rel else 0) + a[0]
        elif k == 'v': y = (y if rel else 0) + a[0]
        elif k == 'a': x, y = bx + a[5], by + a[6]
        else:
            punten = [(bx + a[n], by + a[n+1]) for n in range(0, len(a), 2)]; x, y = punten[-1]
        uit[-1]['d'] += cmd + ' '.join(f'{v:g}' for v in a)
        uit[-1]['p'] += punten + [(x, y)]
    return uit
paden = re.findall(r'<path fill="(#\w+)" d="([^"]+)"', svg)
alles = []
for kleur, d in paden:
    for s in delen(d):
        xs = [p[0] for p in s['p']]; ys = [p[1] for p in s['p']]
        s.update(kleur=kleur, x0=min(xs), x1=max(xs), y0=min(ys), y1=max(ys)); alles.append(s)
for kleur, _ in paden:
    g = [s for s in alles if s['kleur'] == kleur]
    print(kleur, len(g), 'delen, x', round(min(s['x0'] for s in g)), '-', round(max(s['x1'] for s in g)), 'y', round(min(s['y0'] for s in g)), '-', round(max(s['y1'] for s in g)))
for s in sorted((s for s in alles if s['kleur'].upper() == '#746A59'), key=lambda s: s['x0'])[:12]:
    print('  bruin', round(s['x0']), round(s['x1']), round(s['y0']), round(s['y1']), len(s['d']))
json.dump(alles, open('data/delen.json', 'w'))
