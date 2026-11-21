import argparse
import json
import os
import subprocess
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

READ_METHODS = {
    "eth_chainId", "eth_blockNumber", "eth_getBalance", "eth_getCode",
    "eth_getStorageAt", "eth_getTransactionCount", "eth_getBlockByNumber",
    "eth_getBlockByHash", "eth_getTransactionByHash", "eth_getTransactionReceipt",
    "eth_getProof", "eth_getLogs", "net_version", "web3_clientVersion",
}


def validate_request(payload):
    entries = payload if isinstance(payload, list) else [payload]
    if not entries or any(not isinstance(entry, dict) or entry.get("method") not in READ_METHODS
                          for entry in entries):
        raise ValueError("Expected read-only Ethereum RPC methods")
    return entries


def forward(entry, urls, bypass_proxy):
    for url in urls:
        command = ["curl", "--silent", "--show-error", "--max-time", "8"]
        if bypass_proxy:
            command += ["--noproxy", "*"]
        try:
            response = subprocess.run(
                [*command, url, "-H", "Content-Type: application/json", "--data-binary", "@-"],
                input=json.dumps(entry).encode(), capture_output=True, timeout=10, check=False,
            )
            result = json.loads(response.stdout)
            if response.returncode == 0 and isinstance(result, dict) and "result" in result:
                return {"jsonrpc": "2.0", "id": entry.get("id"), "result": result["result"]}
        except (OSError, ValueError, subprocess.TimeoutExpired):
            continue
    raise RuntimeError("Archive providers could not answer the read")


def main():
    parser = argparse.ArgumentParser(description="Read-only archive RPC bridge for local forks")
    parser.add_argument("--port", type=int, default=18547)
    args = parser.parse_args()
    urls = os.environ.get("TUNAS_ARCHIVE_RPC_URLS", os.environ.get("TUNAS_FORK_RPC_URL", "")).split(",")
    if any(urlsplit(url).scheme != "https" or not urlsplit(url).hostname for url in urls):
        parser.error("Set TUNAS_ARCHIVE_RPC_URLS or TUNAS_FORK_RPC_URL to HTTPS archive endpoints")
    bypass_proxy = os.environ.get("TUNAS_RPC_BYPASS_PROXY") == "1"

    @lru_cache(maxsize=16384)
    def cached(method, params):
        return forward({"method": method, "params": json.loads(params), "id": 1}, urls, bypass_proxy)["result"]

    def read(entry):
        params = entry.get("params", [])
        encoded = json.dumps(params, sort_keys=True)
        immutable = entry["method"] not in {
            "eth_blockNumber", "eth_getTransactionReceipt", "eth_getTransactionByHash",
        } and not any(tag in encoded for tag in ('"latest"', '"pending"', '"safe"', '"finalized"'))
        if immutable:
            return {"jsonrpc": "2.0", "id": entry.get("id"), "result": cached(entry["method"], encoded)}
        return forward(entry, urls, bypass_proxy)

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 1_000_000:
                    raise ValueError("Invalid request length")
                payload = json.loads(self.rfile.read(length))
                entries = validate_request(payload)
            except (ValueError, TypeError):
                self.send_error(400)
                return
            try:
                results = [read(entry) for entry in entries]
                body = json.dumps(results if isinstance(payload, list) else results[0]).encode()
            except RuntimeError:
                self.send_error(502, "Archive read unavailable")
                return
            try:
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except OSError:
                pass

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"Archive bridge listening on 127.0.0.1:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
