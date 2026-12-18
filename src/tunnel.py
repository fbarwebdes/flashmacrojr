"""Persistent SSH SOCKS5 tunnel manager (one stable session, no port scanning)."""

from __future__ import annotations

import logging
import os
import shutil
import socket
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Optional

from .config import AgentConfig

logger = logging.getLogger(__name__)


class SSHTunnelManager:
    """Maintains a single persistent SSH -D SOCKS5 tunnel to Speed Bahia's jump host."""

    def __init__(self, cfg: AgentConfig) -> None:
        self.cfg = cfg
        self._proc: Optional[subprocess.Popen] = None
        self._askpass_path: Optional[Path] = None

    def is_socks_open(self, timeout: float = 1.5) -> bool:
        """Check whether the local SOCKS5 listener is accepting connections."""
        try:
            with socket.create_connection(
                (self.cfg.socks_host, self.cfg.socks_port), timeout=timeout
            ):
                return True
        except OSError:
            return False

    def ensure_connected(self, wait_timeout: int = 25) -> None:
        """Reuse an already-open tunnel or start a single persistent SSH session."""
        if self.is_socks_open():
            return

        self.stop()
        logger.info(
            "Opening persistent SSH SOCKS5 tunnel to %s@%s:%s -> %s:%s",
            self.cfg.ssh_user,
            self.cfg.ssh_host,
            self.cfg.ssh_port,
            self.cfg.socks_host,
            self.cfg.socks_port,
        )

        ssh_cmd = [
            "ssh",
            "-N",
            "-p",
            str(self.cfg.ssh_port),
            "-D",
            f"{self.cfg.socks_host}:{self.cfg.socks_port}",
            "-o",
            "ServerAliveInterval=30",
            "-o",
            "ServerAliveCountMax=3",
            "-o",
            "ExitOnForwardFailure=yes",
            "-o",
            "StrictHostKeyChecking=accept-new",
        ]
        if self.cfg.ssh_key_path:
            ssh_cmd.extend(["-i", self.cfg.ssh_key_path])

        target = f"{self.cfg.ssh_user}@{self.cfg.ssh_host}"
        ssh_cmd.append(target)

        if self.cfg.ssh_key_path or not self.cfg.ssh_password:
            self._proc = subprocess.Popen(
                ssh_cmd,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                start_new_session=True,
            )
        elif shutil.which("sshpass"):
            env = os.environ.copy()
            env["SSHPASS"] = self.cfg.ssh_password
            self._proc = subprocess.Popen(
                ["sshpass", "-e", *ssh_cmd],
                env=env,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                start_new_session=True,
            )
        else:
            # Use OpenSSH SSH_ASKPASS_REQUIRE=force so password auth works headlessly without /dev/tty
            fd, raw_path = tempfile.mkstemp(prefix="ssh_askpass_", suffix=".sh")
            os.close(fd)
            askpass_file = Path(raw_path)
            askpass_file.write_text(
                "#!/bin/sh\nprintf '%s\\n' \"$AGENT_SSH_PW\"\n", encoding="utf-8"
            )
            os.chmod(askpass_file, 0o700)
            self._askpass_path = askpass_file

            env = os.environ.copy()
            env["SSH_ASKPASS"] = str(askpass_file)
            env["SSH_ASKPASS_REQUIRE"] = "force"
            env["DISPLAY"] = env.get("DISPLAY") or "dummy:0"
            env["AGENT_SSH_PW"] = self.cfg.ssh_password

            self._proc = subprocess.Popen(
                ssh_cmd,
                env=env,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                start_new_session=True,
            )

        deadline = time.monotonic() + wait_timeout
        while time.monotonic() < deadline:
            if self.is_socks_open():
                self._cleanup_askpass()
                logger.info("SSH SOCKS5 tunnel ready at %s", self.cfg.socks_proxy_url)
                return
            if self._proc and self._proc.poll() is not None:
                err = ""
                if self._proc.stderr:
                    err = self._proc.stderr.read().decode("utf-8", "replace")
                self._cleanup_askpass()
                raise RuntimeError(
                    f"SSH tunnel exited early (code={self._proc.returncode}): {err.strip()}"
                )
            time.sleep(0.5)

        self.stop()
        raise TimeoutError(
            f"SSH SOCKS5 tunnel did not become ready within {wait_timeout}s."
        )

    def _cleanup_askpass(self) -> None:
        if self._askpass_path is not None:
            try:
                self._askpass_path.unlink(missing_ok=True)
            except OSError:
                pass
            self._askpass_path = None

    def stop(self) -> None:
        if self._proc is not None:
            try:
                if self._proc.poll() is None:
                    self._proc.terminate()
                    self._proc.wait(timeout=5)
            except Exception:
                try:
                    self._proc.kill()
                except Exception:
                    pass
            self._proc = None
        self._cleanup_askpass()

