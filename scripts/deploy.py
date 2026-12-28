"""Build one committed version and roll it out to both existing QQ Farm hosts."""
import argparse
import base64
import hashlib
import ipaddress
import json
import secrets
import shlex
import subprocess
import sys
import tarfile
import tempfile
import time
from contextlib import ExitStack
from pathlib import Path

import paramiko

ROOT = Path(__file__).resolve().parents[1]
HERE = ROOT / "scripts"
TARGETS = ("106", "47")
BASE = "a6b6a07"
INPUTS = ("package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "core/Dockerfile",
          "core/package.json", "web/package.json")
SOURCES = (*INPUTS, "core/src", "core/test", "core/scripts", "core/client.js", "core/capture-server.js")
TESTS = ("recommended-features", "extra-features", "close-friend", "farm-land-display",
         "snow-village-activity", "pet-travel-analyzer", "pet-travel-orchestrator",
         "panel-actions", "pasture-lab-and-goldbean", "dog-skill-gifts", "pcqq-fixes-20261225",
         "restaurant-stage1", "restaurant-stage2", "restaurant-stage3-full")


def log(*args):
    print(*args, flush=True)


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True, encoding="utf8").strip()


def revision():
    if git("branch", "--show-current") != "main":
        raise RuntimeError("请在 main 分支发布")
    if git("status", "--porcelain", "--", "core", "web", *INPUTS):
        raise RuntimeError("发布相关文件有未提交的修改，请先提交")
    return git("rev-parse", "HEAD")


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def build(temp, rev):
    log("本地回归测试", rev[:7])
    subprocess.run(["node", "--test", "--test-reporter=dot",
                    *(f"core/test/{name}.test.js" for name in TESTS)], cwd=ROOT, check=True)
    package = temp / "package"
    package.mkdir()
    subprocess.run(["git", "archive", "--format=tar", "-o", str(temp / "code.tar"),
                    rev, "--", *SOURCES], cwd=ROOT, check=True)
    with tarfile.open(temp / "code.tar") as src:
        src.extractall(package, filter="data")
    log("检查前端类型并构建网页")
    web = ROOT / "web"
    subprocess.run(["node", "node_modules/vue-tsc/bin/vue-tsc.js", "-b"], cwd=web, check=True)
    subprocess.run(["node", "node_modules/vite/bin/vite.js", "build", "--logLevel", "warn",
                    "--outDir", str(package / "web/dist"), "--emptyOutDir"], cwd=web, check=True,
                   stdout=subprocess.DEVNULL)
    if not (package / "web/dist/index.html").is_file() or revision() != rev:
        raise RuntimeError("构建产物缺失或代码已变动，停止发布")
    with (package / "SHA256SUMS").open("w", encoding="utf8", newline="\n") as manifest:
        for path in sorted(package.rglob("*")):
            name = path.relative_to(package).as_posix()
            if path.is_symlink() or "\n" in name or "\\" in name:
                raise RuntimeError(f"不支持的包内路径 {name!r}")
            if path.is_file() and name != "SHA256SUMS":
                manifest.write(f"{digest(path)}  {name}\n")
    output = temp / "release.tar.gz"
    with tarfile.open(output, "w:gz", compresslevel=3) as tar:
        tar.add(package, arcname=".")
    log(f"发布包 {output.stat().st_size / 1048576:.1f} MiB，SHA256 {digest(output)}")
    return output


def connections():
    config_path = HERE / "deploy.local.json"
    if not config_path.is_file():
        raise RuntimeError("缺少 scripts/deploy.local.json，请按 docs/deploy.md 恢复本机配置")
    config = json.loads(config_path.read_text(encoding="utf-8-sig"))
    records = {}
    for row in (Path.home() / ".ssh/用户服务器.md").read_text(encoding="utf-8-sig").splitlines():
        fields = [v.strip().strip("`") for v in row.strip().strip("|").split("|")]
        if not fields or fields[0] not in TARGETS:
            continue
        key, host, user, password = fields
        if key in records or str(ipaddress.IPv4Address(host)).split(".")[0] != key:
            raise RuntimeError(f"{key} 服务器记录重复或地址不符")
        records[key] = (host, user, password, config[key])
    if set(records) != set(TARGETS):
        raise RuntimeError("用户服务器.md 缺少 106 或 47 的记录")
    return records


class Pinned(paramiko.MissingHostKeyPolicy):
    def __init__(self, fingerprint):
        self.fingerprint = fingerprint

    def missing_host_key(self, client, hostname, key):
        actual = base64.b64encode(hashlib.sha256(key.asbytes()).digest()).decode().rstrip("=")
        if actual != self.fingerprint.removeprefix("SHA256:").rstrip("="):
            raise RuntimeError("SSH 主机指纹不匹配，已中止")


class Host:
    def __init__(self, stack, name, record, rev, run_id):
        address, user, password, cfg = record
        self.name, self.rev, self.port = name, rev, int(cfg["port"])
        self.folder = "/opt/qq-farm-releases/" + run_id
        self.client = stack.enter_context(paramiko.SSHClient())
        self.client.set_missing_host_key_policy(Pinned(cfg["sha256"]))
        log(f"[{name}] 连接并核对主机指纹")
        self.client.connect(address, username=user, password=password, timeout=10, auth_timeout=15,
                            banner_timeout=15, allow_agent=False, look_for_keys=False)
        self.client.get_transport().set_keepalive(20)
        self.old = self.run("check")

    def run(self, action, *args):
        log(f"[{self.name}] {action}")
        script = (HERE / "deploy-remote.sh").read_text(encoding="utf8")
        cmd = shlex.join(["bash", "-c", script, "deploy", action, self.rev, str(self.port),
                          self.folder, *args])
        # Merge the streams on the server so a full stderr pipe cannot block a build.
        _, output, _ = self.client.exec_command(cmd + " 2>&1", timeout=1200)
        result = ""
        for line in output:
            result = line.rstrip()
            log(f"[{self.name}]", result)
        if output.channel.recv_exit_status() != 0:
            raise RuntimeError(f"{self.name} {action} 失败，检查 {self.folder}")
        return result

    def prepare(self, archive, base):
        log(f"[{self.name}] 上传发布包")
        with self.client.open_sftp() as sftp:
            sftp.get_channel().settimeout(180)
            sftp.mkdir(self.folder, mode=0o700)
            sftp.put(str(archive), self.folder + "/release.tar.gz")
        self.run("prepare", self.old, digest(archive), base)


def deploy(hosts, archive, base):
    # Both servers must finish image validation before either one is switched.
    pending = [h for h in hosts if h.old != "qq-farm:" + h.rev[:7]]
    for host in pending:
        host.prepare(archive, base)
    applied = []
    try:
        for host in pending:
            host.run("apply", host.old)
            applied.append(host)
        for host in hosts:
            host.run("verify")
    except (Exception, KeyboardInterrupt):
        for host in reversed(applied):
            try:
                host.run("rollback", host.old)
            except Exception:
                log(f"[{host.name}] 自动回滚未确认，请核对 {host.folder}/previous")
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="只读检查线上环境")
    mode.add_argument("--local", action="store_true", help="只运行本地测试和打包")
    parser.add_argument("--target", nargs="+", choices=TARGETS, default=list(TARGETS),
                        help="指定要检查或发布的主机（默认两台全发，可传 --target 47 单机灰度）")
    opts = parser.parse_args()
    selected_targets = tuple(dict.fromkeys(opts.target))
    rev = git("rev-parse", "HEAD") if opts.check else revision()
    if not (opts.local or opts.check) and git("status", "--porcelain", "--", "scripts/deploy.py",
                                              "scripts/deploy-remote.sh", "deploy.bat"):
        raise RuntimeError("部署脚本有未提交的修改，请先提交")
    with tempfile.TemporaryDirectory(prefix="qq-farm-") as tmp, ExitStack() as stack:
        if not opts.local:
            records = connections()
        if not opts.check:
            archive = build(Path(tmp), rev)
            if opts.local:
                log("本地检查通过，没有连接服务器")
                return
        run_id = f"deploy-{rev[:7]}-{time.strftime('%Y%m%d%H%M%S')}-{secrets.token_hex(3)}"
        hosts = [Host(stack, name, records[name], rev, run_id) for name in selected_targets]
        if opts.check:
            log(f"服务器 {', '.join(selected_targets)} 只读检查通过，没有发布")
            return
        # Reuse the verified Node 22 runtime only with the same dependency inputs.
        unchanged = subprocess.run(["git", "diff", "--quiet", BASE, rev, "--", *INPUTS], cwd=ROOT)
        deploy(hosts, archive, BASE if unchanged.returncode == 0 else "full")
        log(f"服务器 {', '.join(selected_targets)} 均已验证 {rev[:7]}")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        log("失败", type(exc).__name__, str(exc))
        sys.exit(1)
