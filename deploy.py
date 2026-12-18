"""Envia o código para a VPS e reinicia o app.  Uso:  python deploy.py

Manda só o código (nunca data/, .env, .wa-auth nem node_modules, que vivem no servidor), roda `npm ci` se as
dependências mudaram e reinicia o PM2. Autenticação: chave SSH (VPS_KEY=caminho) ou senha (VPS_PASSWORD).
Se você alterou o front (src/), rode `npm run build` antes: o servidor serve a pasta dist/.
"""
import base64, hashlib, io, os, sys, tarfile
import paramiko

HOST = os.environ.get("VPS_HOST", "178.105.109.164")
USER = os.environ.get("VPS_USER", "root")
APP_DIR = os.environ.get("VPS_APP_DIR", "/opt/checkauto")
PM2_NAME = os.environ.get("VPS_PM2_NAME", "checkauto")
SKIP = {"node_modules", "data", ".wa-auth", "_snap", "backup-antes-redesign", ".git", ".env", "__pycache__"}
SKIP_SUFFIX = (".zip", ".log", ".pyc")
ROOT = os.path.dirname(os.path.abspath(__file__))


def build_tar():
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        for name in sorted(os.listdir(ROOT)):
            if name in SKIP or name.endswith(SKIP_SUFFIX):
                continue
            tar.add(os.path.join(ROOT, name), arcname=name)
    return buf.getvalue()


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if not os.path.isdir(os.path.join(ROOT, "dist")):
        sys.exit("Falta a pasta dist/. Rode `npm run build` antes.")
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    key, password = os.environ.get("VPS_KEY"), os.environ.get("VPS_PASSWORD")
    if not key and not password:
        sys.exit("Defina VPS_KEY (caminho da chave SSH) ou VPS_PASSWORD.")
    client.connect(HOST, username=USER, key_filename=key or None, password=None if key else password, timeout=20, allow_agent=False, look_for_keys=False)

    def run(cmd):
        _, out, err = client.exec_command(cmd, timeout=600)
        text = out.read().decode(errors="replace")
        code = out.channel.recv_exit_status()
        if code:
            sys.exit(f"Falhou ({code}): {cmd[:80]}\n{err.read().decode(errors='replace')}")
        return text

    payload = build_tar()
    b64 = base64.b64encode(payload).decode()
    run("rm -f /tmp/deploy.b64")
    for i in range(0, len(b64), 60000):
        run(f"printf %s '{b64[i:i + 60000]}' >> /tmp/deploy.b64")
    lock_before = run(f"md5sum {APP_DIR}/package-lock.json 2>/dev/null || true").split(" ")[0]
    run(f"base64 -d /tmp/deploy.b64 > /tmp/deploy.tgz && rm /tmp/deploy.b64 && tar -xzf /tmp/deploy.tgz -C {APP_DIR} && rm /tmp/deploy.tgz")
    lock_after = run(f"md5sum {APP_DIR}/package-lock.json").split(" ")[0]
    if lock_before != lock_after:
        print("Dependências mudaram: npm ci...")
        run(f"cd {APP_DIR} && npm ci --omit=dev")
    run(f"pm2 restart {PM2_NAME} --update-env && pm2 save")
    print(run(f"sleep 3; pm2 describe {PM2_NAME} | grep -E 'status|restarts|uptime'"))
    print(f"Deploy de {len(payload) // 1024} KB concluído.")


if __name__ == "__main__":
    main()
