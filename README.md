# Codex 逐条统计

Windows 版 Codex 桌面客户端的独立启动器。任务运行时在输入框上方显示本轮用量，结束后收起。已完成的回复下方保留各自的统计和「历史」入口。

[下载 Windows x64 版](https://github.com/UnrealCherry/CodexReplyMeter/releases/latest)

![运行中的任务在输入框上方显示实时命中率，已完成的回复下方显示本轮统计](docs/preview.png)

<details>
<summary>查看本会话历史记录截图</summary>

![各轮的时间、输入、输出、缓存命中率、速度和耗时](docs/history.png)

</details>

截图来自本地演示页面，统计组件使用本项目代码渲染。对话和数值均为示例。

## 使用

1. 从 [Releases](https://github.com/UnrealCherry/CodexReplyMeter/releases/latest) 下载 Windows x64 压缩包，解压后运行 CodexReplyMeter.exe。程序未签名。
2. 在打开的统计版窗口里使用 Codex。原版快捷方式启动的窗口不加载这个扩展。可以把统计版固定到桌面，重开时继续使用这个入口。
3. 点击任一已统计回复旁的「历史」，查看当前会话的所有已完成轮次。关闭历史页可以按 Esc。
4. 运行包内的 Disable.cmd 停用统计。再次打开统计版即可恢复。停用不会删除历史。

适用环境为 Windows x64、安装了 OpenAI.Codex 的桌面版、可用的 chatgpt-desktop.exe 应用执行别名。需要 Node.js 20 或更新版本，启动器依次查找标准安装目录和 Codex 随附的 Node 运行时。已在桌面版 26.1209.5187.0 验证。其他版本的页面结构和日志字段可能不同。

## 数据口径

- 按会话 ID 和轮次 ID 配对。仅显示当前任务的实时数据，切换会话时重新匹配。实时指按本地日志刷新，任务刚开始且尚无用量事件时显示横线。
- 输入、输出为本轮各次模型请求用量的总和，去掉累计计数相同的重复事件。缓存命中率为本轮缓存输入总量除以本轮输入总量。
- 速度是输出 Token 除以端到端耗时，包含等待和工具执行时间。悬停回复统计可以看到精确数值和日志中可用的历史额度。
- 仅处理有可匹配本地日志的会话。首次打开时从已有记录回填，缺失用量或结束事件的轮次不会写入历史。取消时实时行收起。异常中断后缺失取消和完成事件时，日志超过一小时未更新将隐藏实时行。
- 重新打开窗口时可能先看到空白，客户端完成加载和日志匹配后显示。没有显示时可查看 %LOCALAPPDATA%\CodexReplyMeter\status.txt。

## 本地数据和权限

这是第三方工具。它使用私有调试管道连接自己启动的桌面客户端，能访问该窗口的页面。只在客户端主界面创建隔离脚本环境，增加页面元素。没有远程调试端口、代理、常驻悬浮窗或自启动项。无需安装 Codex++，不改原程序文件。

启动器在 %LOCALAPPDATA%\CodexReplyMeter 下解包脚本并使用独立的 profile。该目录可能含客户端登录状态，请勿分享。统计逻辑只读 CODEX_HOME（默认用户目录下的 .codex）中 sessions 的 JSONL。history 子目录按会话保存 ID、时间、用量和额度数值，不复制聊天正文。统计工具不上传这些数据，Codex 客户端本身照常联网。

清除历史时先退出统计版，再删除 history 子目录。打开仍有原始日志的会话会再次生成统计。卸载时退出统计版，移除下载目录和 %LOCALAPPDATA%\CodexReplyMeter 即可。请保留原始 .codex 目录。

## 从源码构建

Windows PowerShell 中运行以下命令。构建使用系统自带的 .NET Framework C# 编译器，无需 npm 安装依赖。

~~~powershell
node --test tests/usage.test.cjs
.\build.ps1
.\dist\CodexReplyMeter.exe
~~~

脚本嵌入可执行文件。命令行参数 off 用于停用页面统计。
