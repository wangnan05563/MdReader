#!/usr/bin/env python3
"""MdReader docs/demo 静态资源性能测试服务（仅本地压测参照用，不用于公网部署）。

与原版 `python -m http.server` 的两处关键差异（对应压测报告中的两项优化建议）：
1. request_queue_size=1024：ThreadingHTTPServer 默认 5，高并发下 SYN 队列溢出会直接
   返回 Connection refused（表现为客户端 HttpHostConnectException）。
2. protocol_version='HTTP/1.1'：SimpleHTTPRequestHandler 默认 HTTP/1.0，每个请求都新建
   TCP 连接；本地回环压测时客户端（JMeter）临时端口很快耗尽，报 BindException。
"""
import argparse
import functools
import http.server


class PerfHTTPServer(http.server.ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 1024
    allow_reuse_address = True


class PerfHandler(http.server.SimpleHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, format, *args):  # noqa: A002 - 覆盖基类签名
        """压测期间不输出访问日志，避免控制台 I/O 干扰。"""


def main():
    parser = argparse.ArgumentParser(description='MdReader 性能测试静态服务')
    parser.add_argument('--directory', required=True)
    parser.add_argument('--bind', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=18081)
    args = parser.parse_args()
    handler = functools.partial(PerfHandler, directory=args.directory)
    srv = PerfHTTPServer((args.bind, args.port), handler)
    print(f'serving {args.directory} on http://{args.bind}:{args.port}', flush=True)
    srv.serve_forever()


if __name__ == '__main__':
    main()