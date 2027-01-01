"""AC16-07. Exercise the same fail-closed checks used by the portable and source packagers."""
import csv
import hashlib
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

SRC=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(SRC/'tools'))
from bundle import MSI_NAME,MSI_SHA,sha,add
from check_inputs import verify_installer
from ship_tables import COVERAGE,GAPS,MISSING,READY,verify_table_set

PACKAGES=SRC/'packages' if (SRC/'packages').exists() else SRC.parent/'work/packages'


def write_rows(path,keys,items):
    with path.open('w',encoding='utf-8-sig',newline='') as target:
        writer=csv.DictWriter(target,fieldnames=sorted(keys))
        writer.writeheader()
        writer.writerows(items)


class PackageContract(unittest.TestCase):
    def setUp(self):
        self.root=Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.coverage=self.root/'ship-coverage.csv'
        self.gaps=self.root/'ship-gaps.csv'
        self.images=self.root/'ship-images'
        self.images.mkdir()
        self.name='Fixture_Craft'
        self.uuid='00000000-0000-0000-0000-000000000001'
        self.lock={'game':'demo','data':'test','vehicleSet':{'ships':1,'other':0,
            'sortedClassUuidSha256':hashlib.sha256((self.name+'|'+self.uuid+'\n').encode()).hexdigest()}}
        self.item={'classId':self.name,'uuid':self.uuid,'kind':'飞船','name':'合成样本','aliases':[],
                   'gameVersion':'demo','version':'test','image':None,'sha256':None,'status':MISSING}
        self.common={'ID':self.name,'UUID':self.uuid,'类别':'飞船','型号':'合成样本','来源':'测试数据','游戏版本':'demo','资料版本':'test'}
        self.row={**self.common,'变体':'单例','别名':'','资源路径':'','授权':'测试','状态':MISSING,'SHA-256':''}
        self.gap={**self.common,'原因':'测试缺口','占位':'仅型号','待补条件':'独立复核','责任人':'测试'}
        self.save()
        write_rows(self.gaps,GAPS,[self.gap])

    def save(self):
        (self.root/'ship-index.json').write_text(json.dumps({self.name.lower():self.item}),encoding='utf-8')
        write_rows(self.coverage,COVERAGE,[self.row])

    def verify(self):
        return verify_table_set(self.root,self.root,self.lock)

    def test_complete_gap_record(self):
        self.assertEqual(self.verify()['gaps'],1)

    def test_missing_coverage(self):
        self.coverage.unlink()
        with self.assertRaisesRegex(ValueError,'缺少表格'):
            self.verify()

    def test_missing_gaps(self):
        self.gaps.unlink()
        with self.assertRaisesRegex(ValueError,'缺少表格'):
            self.verify()

    def test_no_header(self):
        self.gaps.write_bytes(b'')
        with self.assertRaisesRegex(ValueError,'表头'):
            self.verify()

    def test_silent_gap_omission(self):
        write_rows(self.gaps,GAPS,[])
        with self.assertRaisesRegex(ValueError,'缺口表 ID'):
            self.verify()

    def test_duplicate_model(self):
        write_rows(self.coverage,COVERAGE,[self.row,self.row])
        with self.assertRaisesRegex(ValueError,'ID 重复'):
            self.verify()

    def test_identity_substitution(self):
        self.row['UUID']='00000000-0000-0000-0000-000000000002'
        self.save()
        with self.assertRaisesRegex(ValueError,'冻结资料'):
            self.verify()

    def test_zero_gaps_with_header_then_tamper(self):
        # Exercise the table logic with an isolated container header, never a production model.
        pic=self.images/'outline-test-above.webp'
        pic.write_bytes(b'RIFF'+(120).to_bytes(4,'little')+b'WEBPVP8L'+bytes(112))
        (self.images/'NOTICE.md').write_text('Local test',encoding='utf-8')
        self.item.update(image='ship-images/'+pic.name,sha256=sha(pic),status=READY,slug='test',rotate=0,
                         license='CC BY-SA 4.0',licenseUrl='https://creativecommons.org/licenses/by-sa/4.0/',
                         author='fixture',source='https://starcitizen.tools/File:local-test')
        self.row.update({'状态':READY,'SHA-256':sha(pic),'资源路径':'ship-images/'+pic.name})
        self.save()
        write_rows(self.gaps,GAPS,[])
        self.assertEqual(self.verify()['gaps'],0)
        pic.write_bytes(pic.read_bytes()[:-12])
        with self.assertRaisesRegex(ValueError,'摘要不符'):
            self.verify()

    def test_foreign_image(self):
        (self.images/'extra.png').write_bytes(b'test fixture')
        with self.assertRaisesRegex(ValueError,'剪影目录'):
            self.verify()

    def test_other_architecture(self):
        (self.root/MSI_NAME.replace('x64','arm64')).write_bytes(b'wrong architecture')
        with self.assertRaisesRegex(ValueError,'锁定文件'):
            verify_installer(self.root)

    def test_higher_unrelated_installer(self):
        (self.root/'node-v99.0.0-x64.msi').write_bytes(b'unrelated version')
        with self.assertRaisesRegex(ValueError,'锁定文件'):
            verify_installer(self.root)
        shutil.copyfile(PACKAGES/MSI_NAME,self.root/MSI_NAME)
        locked=verify_installer(self.root)
        self.assertEqual(locked.name,MSI_NAME)
        self.assertEqual(sha(locked),MSI_SHA)

    def test_wrong_installer_checksum(self):
        (self.root/MSI_NAME).write_bytes(b'untrusted local package')
        with self.assertRaisesRegex(ValueError,'摘要不符'):
            verify_installer(self.root)

    def test_exclude_private_state_and_parent_paths(self):
        for item in ('../different.exe','app/.device-token','state/trusted-v2.json','state/revoking-v2.json',
                     'sign/identity.p12','voice/private.key','app/.env','bridge.log','archive/test-signing/demo.pem'):
            with self.subTest(name=item),self.assertRaises(ValueError):
                add({},item,self.coverage)


if __name__=='__main__':
    unittest.main(verbosity=2)
