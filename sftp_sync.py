"""Uso: SFTP_PW=... python sftp_sync.py pull | push <arquivo...>"""
import os,stat,sys,paramiko
HOST,PORT,USER="nxf-04.nexfuture.com.br",2022,"railson.26c13490"
SKIP={"node_modules",".npm",".wa-auth","dist"}
def conn():
    t=paramiko.Transport((HOST,PORT)); t.connect(username=USER,password=os.environ["SFTP_PW"])
    return paramiko.SFTPClient.from_transport(t)
def pull(s,rp,lp):
    os.makedirs(lp,exist_ok=True)
    for a in s.listdir_attr(rp):
        if a.filename in SKIP: continue
        r=rp.rstrip("/")+"/"+a.filename; l=os.path.join(lp,a.filename)
        if stat.S_ISDIR(a.st_mode): pull(s,r,l)
        else: s.get(r,l); print("<-",r)
def push(s,files):
    for f in files:
        rel=os.path.relpath(f).replace("\\","/")
        s.put(f,"/"+rel); print("->",rel)
if __name__=="__main__":
    s=conn()
    if sys.argv[1]=="pull": pull(s,"/",".")
    else: push(s,sys.argv[2:])
