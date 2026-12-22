import re, json, io
src = open('android/java/com/scmfd/app/Lang.java', encoding='utf-8').read()
rows = []
names = sorted(set(re.findall(r'private static String\[\]\[\] rows(\d+)\(\)', src)), key=lambda x: int(x))
for idx in names:
    m = re.search(r'private static String\[\]\[\] rows'+idx+r'\(\) \{\s*return new String\[\]\[\]\{(.*?)\n        \};', src, re.S)
    body = m.group(1)
    for line in body.splitlines():
        line = line.strip()
        if not line.startswith('{'): continue
        arr = json.loads('[' + line.strip().rstrip(',')[1:-1] + ']')
        rows.append(arr)
langs = []
m = re.search(r'public static final String\[\]\[\] LANGS = \{(.*?)\n    \};', src, re.S)
for line in m.group(1).splitlines():
    line=line.strip()
    if line.startswith('{'):
        langs.append(json.loads('[' + line.rstrip(',')[1:-1] + ']'))
out = 'window.SB_LANG = ' + json.dumps({'langs': langs, 'codes': ["zh","en","ja","fr","ru","es","de","pt","it","ko","tr","pl","nl","ar","hi","tw"], 'rows': rows}, ensure_ascii=False) + ';\n'
open('app/public/lang.js','w',encoding='utf-8').write(out)
print('rows', len(rows), 'langs', len(langs), 'bytes', len(out.encode()))
