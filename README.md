# 小望 Smallook

小望 Smallook 是一个基于百炼 **Qwen Omni Realtime** 的视觉语音对话助手。麦克风、扬声器和摄像头画面走同一条实时会话：模型直接听、说，并按约 1 帧/秒抽帧看画面。

当前版本：`v0.3.0`

作者：wangxu `<wx@aurise.dev>`

## 现在怎么工作

- 点镜头开始会话。摄像头能开就开，开不了就只语音。
- 麦克风、播报可独立开关。
- 后端 `/ws/omni` 代理百炼 Realtime WebSocket，API Key 不进浏览器。
- 用户语音、模型语音、字幕都来自同一条 Omni 会话，不再拆 ASR / 视觉模型 / TTS。
- 画面不是上传视频文件，而是实时 JPEG 抽帧（官方能力：流式图像帧）。
- 服务端接了一组测试工具：时间、回显、计算、笔记、待办。用于验证模型能不能读、写、带参数调用、连续调用。

## 技术栈

- TypeScript、Bun、Hono
- 前端：原生 HTML / CSS / TypeScript，沿用原镜头界面
- 模型：`qwen3.5-omni-plus-realtime`
- 协议：DashScope Realtime WebSocket

## 本地启动

```bash
bun install
cp .env.example .env
```

在 `.env` 填入 `DASHSCOPE_API_KEY`。然后：

```bash
bun run dev
```

打开：

```txt
http://localhost:3000
```

类型检查：

```bash
bun run typecheck
```

## 环境变量

```txt
PORT=3000
DASHSCOPE_API_KEY=
DASHSCOPE_OMNI_MODEL=qwen3.5-omni-flash-realtime
DASHSCOPE_OMNI_VOICE=Ethan
DASHSCOPE_REGION=cn
DASHSCOPE_WORKSPACE_ID=
DASHSCOPE_OMNI_WS_URL=
DASHSCOPE_OMNI_ASR_MODEL=qwen3-asr-flash-realtime
```

默认连 `wss://dashscope.aliyuncs.com/api-ws/v1/realtime`。若控制台要求业务空间地址，填 `DASHSCOPE_WORKSPACE_ID`，或直接填完整 `DASHSCOPE_OMNI_WS_URL`。新加坡地域把 `DASHSCOPE_REGION` 设为 `intl`。

`DASHSCOPE_API_KEY` 不要提交到仓库。

## 模型说明

官方文档：百炼「实时（Qwen-Omni-Realtime）」。

- 一条 WebSocket 同时收音频和图像帧，同时出文本和音频。
- `qwen3.5-omni-flash-realtime` / `qwen3.5-omni-plus-realtime` 支持语义 VAD、工具调用、语音打断。
- 视频以抽帧方式输入，建议 1 帧/秒。
- 联网搜索和工具调用不能同时开。当前只开了工具调用。

## 测试工具

当前工具库在 `src/tools.ts`：

- `get_current_time`：获取当前时间，验证读取能力。
- `echo`：回显文本，验证字符串参数。
- `calculate`：简单四则运算，验证数字和枚举参数。
- `save_note` / `list_notes`：保存和读取短笔记，验证会话内状态写入与读取。
- `create_todo` / `list_todos` / `complete_todo`：创建、查询、完成待办，验证结构化状态和多步工具调用。

本地工具输入输出测试：

```bash
bun run test:tools
```

可直接语音测试：

```txt
现在几点？
帮我算一下 23 乘以 19。
记一下：我喜欢极简的实时语音界面。然后问：你刚才记了什么？
帮我创建一个待办：测试 Omni 工具调用。然后列出待办，再把第一个完成。
```

## 第三方依赖

- `hono`：API 与静态资源
- `lucide`：图标
- `typescript` / `@types/bun`：类型检查
