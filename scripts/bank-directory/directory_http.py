"""Small HTTP client for the release collectors. Public requests only, no cookies."""
from __future__ import annotations

import gzip
import io
import json
import time
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

MAX_BYTES = 32 * 1024 * 1024
HOSTS = {"auth.enablebanking.com", "enablebanking.com", "sophtron.com", "banksync.io"}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def read_public(url: str) -> str:
    location = urlsplit(url)
    if location.scheme != "https" or location.netloc not in HOSTS or location.fragment:
        raise ValueError("unexpected public directory origin")
    req = Request(url, headers={"User-Agent": "OpenFinance/1.0 (institution directory)",
                                "Accept-Encoding": "gzip"})
    with build_opener(NoRedirect()).open(req, timeout=150) as response:
        if response.status != 200:
            raise ValueError("expected HTTP 200")
        raw = response.read(MAX_BYTES + 1)
        if (len(raw) > MAX_BYTES or
                response.getheader("Content-Length") not in (None, str(len(raw)))):
            raise ValueError("oversized or truncated directory")
        encoding = response.getheader("Content-Encoding", "identity")
    if encoding == "gzip":
        with gzip.GzipFile(fileobj=io.BytesIO(raw)) as stream:
            raw = stream.read(MAX_BYTES + 1)
    elif encoding != "identity":
        raise ValueError("unknown directory encoding")
    if len(raw) > MAX_BYTES:
        raise ValueError("directory exceeds the 32 MiB limit")
    return raw.decode("utf-8-sig")


class Collection:
    """Save parsed public records so an interrupted release can resume the same day."""

    def __init__(self, path: Path, delay: float):
        self.path = path
        self.delay = delay
        self.downloads = 0

    def page(self, name, url, parse):
        path = self.path / (name + ".json")
        if path.is_file():
            return json.loads(path.read_text(encoding="utf-8"))
        self.path.mkdir(exist_ok=True, parents=True)
        if self.downloads:
            time.sleep(self.delay)
        self.downloads += 1
        try:
            records = parse(read_public(url))
        except HTTPError as exc:
            raise ValueError(f"{name}: provider returned HTTP {exc.code}, collection stopped") from exc
        except (HTTPException, OSError, ValueError, EOFError) as exc:
            raise ValueError(f"{name}: {exc}") from exc
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(records, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)
        if self.downloads % 25 == 0:
            print(f"{self.path.name}: checked {self.downloads} responses, latest {name}", flush=True)
        return records
