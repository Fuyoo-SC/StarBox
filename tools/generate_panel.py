"""Stage Android-derived data in isolation. Reject loss of panel-specific entries."""
from pathlib import Path
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

from bundle import ROOT,sha
from check_inputs import require


def data(path):
    text = path.read_text(encoding='utf-8-sig')
    names = re.findall(r'window\.(SB_[A-Z_]+)\s*=\s*(.+?);\s*$',text,re.M)
    require(len(names)==len(text.strip().splitlines()), '发现生成器未识别的手写内容 '+path.name)
    return {name:json.loads(body) for name,body in names}


def coverage(old,new):
    original = data(old/'cockpit-data.js')
    staged = data(new/'cockpit-data.js')
    require(set(original)==set(staged)=={'SB_DATA','SB_CONTROL_META'},'座舱变量不完整')
    require(set(original['SB_CONTROL_META'])<=set(staged['SB_CONTROL_META']), '现有动作不能丢失')
    for key in ('brands','catalog'):
        identity = 'key' if key=='brands' else 'id'
        prev = {b[identity] for b in original['SB_DATA'][key]}
        now = {b[identity] for b in staged['SB_DATA'][key]}
        require(prev<=now, '现有目录条目缺失 '+key)
    panel = staged['SB_DATA']
    keys = [b['key'] for b in panel['brands']]
    require(len(set(keys))==21 and keys[-3:]==['BLACK','WHITE','GRAY'], '厂商或中性主题数异常')
    old_lang = data(old/'lang.js')['SB_LANG']
    lang = data(new/'lang.js')['SB_LANG']
    require(len(lang['codes'])==len(lang['langs'])==16 and lang['codes']==old_lang['codes'],'语言列表不同')
    require({r[0] for r in old_lang['rows']}<={r[0] for r in lang['rows']},'已有译文缺少对应条目')
    return dict(brands=len(panel['brands']),actions=len(panel['catalog']),metadata=len(staged['SB_CONTROL_META']),
                languages=len(lang['langs']),translations=len(lang['rows']))


def generate(apply=False):
    java = Path('android/java/com/scmfd/app')
    web = ROOT/'app/public'
    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp)
        (root/java).mkdir(parents=True)
        for name in ['Lang.java','CockpitView.java','Theme.java']:
            shutil.copyfile(ROOT/java/name,root/java/name)
        stage = root/'app/public'
        stage.mkdir(parents=True)
        for tool in ['gen-cockpit-data.py','gen-lang-js.py']:
            subprocess.run([sys.executable,'-B','-X','utf8',ROOT/'tools'/tool],cwd=root,
                           stdout=subprocess.PIPE,check=True)
        result = coverage(web,stage)
        pending = []
        for src in sorted(stage.iterdir()):
            subprocess.run(['node','--check',src],check=True)
            old = web/src.name
            result[src.name] = {'old':sha(old),'generated':sha(src)}
            if src.read_bytes()!=old.read_bytes():
                pending.append((src,old,old.read_bytes()))
        result['changed'] = [s.name for s,_,_ in pending]
        if apply and pending:
            saved = []
            try:
                for src,dst,before in pending:
                    require(dst.read_bytes()==before,'另一路已修改 '+dst.name)
                    replace(dst,src.read_bytes())
                    saved.append((dst,before))
            except Exception:
                for dst,before in saved:
                    replace(dst,before)
                raise
        result['applied'] = apply
        return result


def replace(path,contents):
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as tmp:
        stage = Path(tmp.name)
        tmp.write(contents)
    try:
        os.replace(stage,path)
    finally:
        stage.unlink(missing_ok=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--apply',action='store_true')
    print(json.dumps(generate(parser.parse_args().apply),ensure_ascii=False,indent=2))
