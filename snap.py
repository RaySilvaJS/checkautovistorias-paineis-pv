import os,paramiko
t=paramiko.Transport(("nxf-04.nexfuture.com.br",2022)); t.connect(username="railson.26c13490",password=os.environ["SFTP_PW"])
s=paramiko.SFTPClient.from_transport(t)
for f in os.listdir("/data") if False else s.listdir("/data"): s.get("/data/"+f,"_snap/"+f); print(f)
