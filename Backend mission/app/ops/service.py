"""运维模块：模拟资金对账、数据库一致性备份。"""
import os, shutil, subprocess, threading
import json, sqlite3, tempfile, time, zipfile
from contextlib import closing
from ..core.errors import ValidationMixin, DomainError
from pathlib import Path


class OpsService(ValidationMixin):
    def reconcile(self,u):
        self.require_cap(u,'funds_view');result=[]
        for o in self.rows('SELECT id,total,status FROM orders ORDER BY id DESC'):
            amounts={r['kind']:r['amount'] for r in self.rows('SELECT kind,amount FROM ledger WHERE order_id=?',(o['id'],))}
            net=amounts.get('settlement',0)-amounts.get('settlement_reversal',0)
            held=amounts.get('payment',0)-amounts.get('refund',0)-net
            result.append({**o,'payment':amounts.get('payment',0),'refund':amounts.get('refund',0),'net_settlement':net,'held':held,'consistent':held>=0 and (o['status'] not in ['completed','refunded','partial_refunded','cancelled'] or held==0),'simulation':True})
        return result

    def backup(self,u):
        self.require_cap(u,'backup')
        path = self._backup()
        with self.tx() as c:
            c.execute(
                'INSERT INTO audit(actor,target,type,reason,created) VALUES(?,?,?,?,?)',
                (u, u, 'ops_backup', f'触发手动数据归档：{Path(path).name}', time.time()),
            )
        return path

    _dump_lock = threading.Lock()

    def _mysql_backup(self, automatic=False):
        tool = shutil.which('mysqldump') or shutil.which('mariadb-dump')
        self.require(tool,'需要安装 MySQL 备份客户端，请联系管理员',503)
        self.require(self._dump_lock.acquire(blocking=False),'备份正在进行，请稍后查看',409)
        try:
            cfg = self.mysql
            directory = self.root/'backups'
            directory.mkdir(mode=0o700, exist_ok=True)
            # 自动备份仅轮换专用的七个位置。手动归档始终独立保存。
            name = f'mysql-daily-{time.localtime().tm_wday}.zip' if automatic else f'mysql-{time.time_ns()}.zip'
            path = directory/name
            with tempfile.TemporaryDirectory(dir=directory) as tmp:
                dump = Path(tmp)/'market.sql'
                staging = Path(tmp)/'snapshot.zip'
                args = [tool,'--no-defaults','--single-transaction','--quick','--skip-lock-tables',
                        '--no-tablespaces','--hex-blob','--default-character-set=utf8mb4',
                        '--host='+cfg['host'],'--port='+str(cfg['port']),'--user='+cfg['user'],cfg['db']]
                with dump.open('wb') as target:
                    subprocess.run(args,stdout=target,stderr=subprocess.PIPE,check=True,timeout=600,
                                   env={'PATH':os.environ.get('PATH',''),'MYSQL_PWD':cfg['password']})
                self.require(dump.stat().st_size>0,'数据库导出为空',503)
                uploads = self.root/'uploads'
                self.require(uploads.is_dir(),'上传目录不存在，请检查数据卷',503)
                with zipfile.ZipFile(staging,'w',zipfile.ZIP_DEFLATED,compresslevel=1,strict_timestamps=False) as archive:
                    archive.write(dump,'market.sql')
                    count = 0
                    # 迁移来的商品图片仍使用项目根下的 media/ 相对路径。
                    sources = [('uploads', uploads)]
                    legacy = self.root.parent/'media'
                    if self.root.name in ('var','var-trial') and legacy.is_dir() and not legacy.is_symlink():
                        sources.append(('media',legacy))
                    for prefix,folder in sources:
                        for file in folder.rglob('*'):
                            if file.is_file() and not file.is_symlink():
                                archive.write(file,prefix+'/'+file.relative_to(folder).as_posix())
                                count += 1
                    archive.writestr('manifest.json',json.dumps(dict(database='mysql',created=time.time(),files=count)))
                staging.chmod(0o600)
                staging.replace(path)
            return str(path)
        except (OSError,subprocess.SubprocessError) as err:
            raise DomainError('数据库或媒体备份失败，请检查备份客户端、权限和磁盘空间',503) from err
        finally:
            self._dump_lock.release()

    def _backup(self):
        if self.dialect=='mysql':
            return self._mysql_backup()
        directory=self.root/'backups';directory.mkdir(exist_ok=True);path=directory/f'market-{time.time_ns()}.zip'
        with tempfile.TemporaryDirectory() as tmp:
            dbpath=Path(tmp)/'market.sqlite3'
            # SQLite's transaction context does not close the connection. Windows
            # requires every snapshot handle to be closed before temporary cleanup.
            with closing(self.connect()) as source,closing(sqlite3.connect(dbpath)) as dest:
                source.backup(dest)
            with closing(sqlite3.connect(dbpath)) as snapshot:
                uploads=snapshot.execute('SELECT path FROM uploads').fetchall()
                # 头像清单也从这同一个快照读：另开一个 live 连接去查，可能把比库里
                # 新的文件写进包，恢复后就会指向一个数据库里不存在的 upload_id。
                avatars=self.user_avatar_backup_entries(snapshot)
            with zipfile.ZipFile(path,'w',zipfile.ZIP_DEFLATED) as archive:
                archive.write(dbpath,'market.sqlite3')
                for upload in uploads:
                    file=Path(upload[0]);archive.write(file,'uploads/'+file.name)
                for avatar,relative in avatars:archive.write(avatar,relative)
                archive.writestr('manifest.json',json.dumps({'simulation':True,'created':time.time(),'files':len(uploads)+len(avatars),'restore':'Stop server. Extract SQLite and uploads to an empty data directory; uploads paths are rebound on startup.'}))
        return str(path)
