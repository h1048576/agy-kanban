# agy-kanban

Antigravity 2.0 的「任务」看板插件（复刻 Paseo 的任务页）：待输入 / 运行中 / 待查看 / 已完成 四列，支持搜索。

## 安装

```bash
./install.sh     # 在 ~/.gemini/config/plugins/agy-kanban 拷贝插件 (git bash, 再次运行即更新)
```

重启 Antigravity，在侧边栏或窗格 "+" 菜单打开「任务」。卸载：`./uninstall.sh`。

## 左侧导航入口

插件声明了 `sidebar` 入口，Antigravity 会把「任务」放在左侧栏的「插件」分组里。

另外，sidecar 启动后会通过 Chrome DevTools Protocol 向 Hub 页面注入一段脚本，把「任务」挪到顶部导航「插件」下方，并隐藏原生分组里的同一入口（做法与 agy-powertools 相同）：

- 只有 Antigravity 以 `--remote-debugging-port` 启动时生效（装了 Powertools 时它的快捷方式已带此参数）；端口从 `%APPDATA%/Antigravity/DevToolsActivePort` 读取。
- 注入脚本只操作这一个导航项和隐藏样式，不读取页面数据。入口是 `div[role=link]` 而不是链接，避免与 Powertools 的入口定位逻辑互相抢位置。
- 未开启调试端口时什么也不做，入口保留在「插件」分组里。
- 设置环境变量 `KANBAN_NAV_INJECT=0` 可关闭。

## 列宽

工具栏右侧「列宽」可切换窄（260px）/ 中（320–380px）/ 宽（至少 400px），搜索框宽度随列宽联动；选择保存在本地；列总宽超过窗口时看板横向滚动。单列最多占满当前窗格。

## 卡片操作

鼠标悬停卡片时右下角出现两个按钮：

- **归档**：调用 `ConversationService/UpdateConversation` 把会话设为已归档，卡片随即从看板消失。
- **打开**：通过调试端口让宿主路由跳转到 `/c/<会话 ID>`，进入该会话；没有调试端口时退回为在侧边窗格打开。点击卡片本身效果相同。

## 分类规则

| 列 | 条件 |
| --- | --- |
| 待输入 | transcript 最后一步处于等待状态（WAIT/PENDING/APPROVAL…）或调用了 notify_user / ask_user 一类工具 |
| 运行中 | `ConversationService` 返回 `RUN_STATE_RUNNING` |
| 待查看 | 已空闲，且更新时间晚于你上次查看（点击卡片 / 标记已查看）；最后一步是错误时卡片显示红色错误框 |
| 已完成 | 其余；右上角可选 1 天 / 7 天 / 30 天 / 全部 |

首次运行时的所有历史会话视为已查看，之后新完成的任务才进入「待查看」。已查看状态保存在
`<appData>/sidecar_data/agy-kanban/kanban/data/state.json`（可用 `KANBAN_DATA_DIR` 覆盖）。

## 刷新策略

看板可见时，每次请求结束 3 秒后再刷新，切回看板时立即刷新。运行中使用静态播放图标。卡片按会话 ID 复用，时间变化时只更新对应的文字。

最近 200 个会话会补充日志信息。运行中、待输入和最近一分钟更新的会话每轮检查日志。其余空闲会话在更新时间和运行状态不变时，最多复用 30 秒的日志信息。

## 数据来源

- 会话列表：LS `ConversationService/ListConversations`（仅顶层、未归档会话）。
- 模型 / 错误 / 待输入：`brain/<id>/.system_generated/logs/transcript.jsonl` 末尾。
- 项目名 / 工作区：`~/.gemini/config/projects/*.json`。
- LS 不可用时回退读取 `conversation_summaries.db`，页面右上角显示「离线数据」。
- 调试：`/api/raw?n=3` 返回 LS 原始会话结构。
