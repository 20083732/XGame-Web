# 人工测试集 · Synthetic test suite

所有用例都能在空白副本中运行。不要把真实脚本、音轨、存档或回放记录放在这里。构造器只在内存或临时目录里生成样本。Python 测试用例退出时会恢复校验参数并清理临时文件。TypeScript 测试在内存中编译引擎，只关闭页面自动启动，模拟浏览器、时钟和文件选择器。

Every test runs without media. Keep original scripts, tracks, saves and recorded traces outside this tree. Generators create data in memory or in a disposable directory. The Python fixture restores the archive checks after each test. TypeScript tests compile the player in memory and exercise the result with automatic page startup disabled and replace the browser, clock and file picker with local test doubles.

| 测试 / Test | 人工输入与断言 / Inputs and checks |
|---|---|
| [disc](python/test_disc.py) | ISO 根目录、分块压缩、命名元数据、拒绝错误输入 / ISO root, segmented deflate, save names and invalid inputs |
| [media](python/test_media.py) | 标签、格式优先级、混合盘扇区 / Track tags, priority and mixed disc sectors |
| [server](python/test_server.py) | 内存 HTTP、只读路由、范围请求 / In-memory HTTP, access rules and range requests |
| [engine](ts/engine.test.ts) | 两条自编分支、检查点、栈和跳过 / Two invented branches, checkpoints, stack and skip modes |
| [native and app](ts/native.test.ts) | 字节布局、编码、通关合并、导出 / Binary layout, encoding, history and exports |
| [audio and player](ts/media.test.ts) | 样本解码、格式切换、掉帧和等待 / Sample decoding, failover, missed frames and cue deadlines |
| [screen](ts/screen.test.ts) | 像素、转场、滚动和换行 / Pixels, transitions, scrolling and line wrapping |
| [release](release/test_package.py) | 清单、链接、隐私和可复现构建 / Manifest, links, privacy and reproducible output |
| [Docker Compose](docker/smoke.py) | 单容器健康检查、只读挂载、端口及接口 / Single-container health, read-only mounts, loopback port and HTTP endpoints |

在仓库根目录运行下方命令。只测试 Python 时无需安装 Node.js。运行 `npm test` 会检查 TypeScript 产物，然后运行 TypeScript 和默认 Python 测试。可用 `PYTHON` 选择解释器。

Run from the project root. Python tests need only the standard library. `npm test` checks TypeScript output, runs TypeScript tests and invokes the default Python interpreter. Set `PYTHON` to select another interpreter.

~~~sh
python2 -B -m unittest discover -s tests/python -v
python3.9 -B -m unittest discover -s tests/python -v
# 打包保护需要 Git 和 Python 3.9+ / Packaging checks require Git and Python 3.9+
python3 -B -m unittest discover -s tests/release -v
npm ci --ignore-scripts
npm test
~~~

容器测试需要 Docker、Compose v2 和 Python 3.9 以上版本。每次创建独立的 Compose 项目、临时资源目录和随机本机端口。先验证正式镜像会拒绝人工归档，再只读挂载临时校验参数进行服务测试。测试结束后删除容器和测试镜像。

Container tests require Docker, Compose v2 and Python 3.9+. Each run uses a separate Compose project, temporary folders and a random loopback port. The production image must reject synthetic media. A temporary read-only copy of the reader then supplies the fixture size and digest for HTTP checks. The test removes its container and image afterward.

~~~sh
python3 -B tests/docker/smoke.py iso
python3 -B tests/docker/smoke.py cab
~~~

## 更新用例 · Adding coverage

- 用 [Python 构造器](python/lab.py) 或 [TypeScript 构造器](ts/lab.ts) 创建确定性的输入。测试期望值应独立计算。文件命名采用 `test_*.py` 或 `*.test.ts`，并更新 [公开文件清单](../tools/public-files.txt)。
- Generate deterministic cases with the builders above and compute expected values independently. Name files `test_*.py` or `*.test.ts`. Add new public paths to the sorted manifest.
- 本地原版检查包独立维护。只对已审查的版本运行，禁止让来自外部 PR 的代码访问私有材料。公开测试无法验证原版 Windows 界面、实际字体渲染或声卡时序。
- Keep the optional reference kit outside the repository. Only run it against reviewed revisions. Never expose private inputs to code from untrusted pull requests. These tests do not measure the Windows UI, installed fonts or audio hardware.
