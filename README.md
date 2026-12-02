# gdu for Dopame OS

在目录选择器中选择位置，点击「扫描此目录」，即可按磁盘占用从大到小查看文件和文件夹。彩色占比图和表格都显示当前目录的分布。点击文件夹继续查看，点击路径中的上级目录返回。

## 上游和迁移

扫描由 Daniel Milde 的 gdu v5.39.0 完成。随包提供官方 Linux x86-64 静态程序与 MIT 许可证，适配层、目录选择器和图表在本仓库中实现。上游版本、归档校验值和复现方式见 [依赖说明](vendor/README.md) 和 [gdu 发布页](https://github.com/dundee/gdu/releases/tag/v5.39.0)。

页面通过同源 `/api` 与 Node.js/Bun 后端通信。后端调用 gdu 的非交互 JSON 导出模式，读取实际占用字节数。目录总计是表中各项的占用之和。Dopame 运行时把应用端口 4176 映射到应用私有通道。Linux 安装包包含扫描所需的程序，可离线运行。

应用提供示例工作区，以及当前用户可访问的文档和下载目录。示例仅在首次使用时创建，其中的文件是用于比较占用的测试数据。选择真实目录后，删除操作会实际移除所选文件，确认框会显示目标名称。

## 四项验收

| 操作 | 预期结果 |
| --- | --- |
| 选择「示例工作区」，点击「扫描此目录」 | 显示文件和文件夹，各项按占用降序排列 |
| 点击 Media，再点击 Footage，然后点击路径返回 | 每一级分别显示对应目录的直接子项；Footage 中有 interview.mov |
| 返回 Media，查看空间分布和表格 | 图例列出名称和百分比，Footage 占比大于 field-recording.wav |
| 在 Media 中删除示例文件 field-recording.wav，先取消一次，再打开确认框并删除 | 取消后文件保留；确认后文件消失，总量减少，Footage 的占比变为 100%。重新扫描保持此结果 |

## 开发和运行

使用赛事模板指定的 acdev 0.1.3 与 Bun 1.4.5。在项目根目录执行以下命令。

```sh
bun install --frozen-lockfile
acdev check --platform linux
acdev build
acdev dev
```

Linux x86-64 会使用随包 gdu。Windows 开发时可将官方 Windows x86-64 版重命名为 `gdu.exe` 并放在当前终端的 PATH。使用普通浏览器预览时，也可以直接将 `GDU_BIN` 指向解压的可执行文件。以下命令采用 PowerShell。

```powershell
$env:GDU_BIN = 'C:\tools\gdu\gdu_windows_amd64.exe'
node server.mjs
```

浏览器打开 `http://127.0.0.1:4176`。本地预览可通过环境变量 `GDU_ROOT` 指定自选目录，`GDU_DATA_DIR` 指定示例工作区的存储位置。Dopame 内使用应用数据目录。

## 测试

- `node --test tests/server.test.mjs` 在临时目录验证真实扫描、删除、重开和目录访问边界。
- `acdev test` 在官方开发运行时操作独立的临时工作区，覆盖目录选择、导航、占比及删除后自动刷新。
- Linux 执行 `acdev build` 后，`bun tools/test-package.mjs` 从打好的包启动后端，检查内置可执行文件并核对测试文件删除前后的字节数。

## AI 工具与许可证

本次迁移使用 OpenAI Codex 及其子代理编写和测试适配层、界面和构建验证。适配代码使用 MIT 许可证。上游程序的原作者署名和许可证随包保留。
