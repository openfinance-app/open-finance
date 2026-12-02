#!/usr/bin/env python3
"""Measure process launch to the first healthy response on a fresh SQLite database (Linux)."""

import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request


def wait_for_health(process, port, deadline):
    while process.poll() is None and time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/v1/health', timeout=2) as res:
                if json.load(res).get('status') == 'UP':
                    return
        except (urllib.error.URLError, TimeoutError):
            pass
        time.sleep(0.05)
    raise RuntimeError(f'Backend exited ({process.poll()}) or timed out before reaching health')


def measure(artifact):
    artifact = artifact.resolve(strict=True)
    command = ['java', '-jar', str(artifact)] if artifact.suffix == '.jar' else [str(artifact)]
    with tempfile.TemporaryDirectory() as work, tempfile.TemporaryFile() as log:
        with socket.socket() as listener:
            listener.bind(('127.0.0.1', 0))
            port = listener.getsockname()[1]
        command.extend([
            '--server.address=127.0.0.1',
            f'--server.port={port}',
            '--application.crypto-list.enabled=false',
            '--application.scheduled.crypto-list.mode=DEFAULT',
        ])
        # Isolate application settings, credentials and relative storage paths for every sample.
        env = {'PATH': os.environ['PATH'], 'JWT_SECRET': secrets.token_urlsafe(48)}
        start = time.monotonic()
        process = subprocess.Popen(command, cwd=work, env=env, stdout=log, stderr=subprocess.STDOUT)
        try:
            wait_for_health(process, port, start + 120)
            elapsed = time.monotonic() - start
            status = Path(f'/proc/{process.pid}/status').read_text().splitlines()
            rss_kib = int(next(line.split()[1] for line in status if line.startswith('VmRSS:')))
            database = (Path(work) / 'openfinance.db').as_uri()
            with closing(sqlite3.connect(f'{database}?mode=ro', uri=True)) as db:
                applied = {row[0] for row in db.execute(
                    'SELECT version FROM flyway_schema_history WHERE success'
                )}
            if not {'95', '96', '102'}.issubset(applied):
                raise RuntimeError('Flyway skipped a required Java migration')
            print(f'{artifact.name}: {elapsed:.2f} s to health, {rss_kib / 1024:.1f} MiB RSS, '
                  f'{len(applied)} migrations')
        except Exception:
            log.seek(max(0, log.tell() - 6000))
            print(log.read().decode(errors='replace'), file=sys.stderr)
            raise
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('artifacts', nargs='+', type=Path, help='Native executable or JVM JAR')
    for path in parser.parse_args().artifacts:
        measure(path)
