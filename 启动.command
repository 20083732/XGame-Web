#!/bin/bash
cd "$(dirname "$0")" || exit 1
echo "XGame Web"
printf '\n[1] JavaScript    [2] TypeScript\n选择启动方式，默认 1  > '
read -r choice
case "$choice" in
  2|ts|TS) mode=ts ;;
  *) mode=js ;;
esac
if command -v python3 >/dev/null; then
  runtime=python3
elif command -v python2 >/dev/null; then
  runtime=python2
else
  runtime=python
fi
if ! "$runtime" start.py --mode "$mode" "$@"; then
  echo "启动未完成。请核对上方信息和 Readme_ZH.md。若已有服务正在运行，请直接打开 http://127.0.0.1:19898/"
  read -r -p "按回车键退出 "
fi
