XGame Web · Disc 1

把一份 ISO 镜像或完整的 DATA1.CAB 放在这里。本机启动会检查版本并按需复制整个 CAB。
Docker 以只读方式挂载此目录，直接读取 CAB 或 ISO 内的归档，不创建副本。
运行时只在内存中读取和解压所需资源。可选的 local.json 用于指定本机第二张盘的 CUE 路径。

Place one ISO image or a complete DATA1.CAB here. The local launcher verifies the disc
and copies the intact archive if needed. Docker reads the CAB or ISO in place from a
read-only mount. Resources are decoded in memory. An optional local.json can
point to a Disc 2 CUE file on this machine.
