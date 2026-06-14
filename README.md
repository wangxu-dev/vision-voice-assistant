# 小望 Smallook

小望 Smallook 是一个基于摄像头截图和语音输入的 AI 视觉对话助手。用户通过麦克风提问，应用截取当前摄像头画面，并把问题和截图发送给后端，由视觉理解模型生成回答。

当前版本：`v0.2.0`

作者：wangxu `<wx@aurise.dev>`

## 议题方向

本项目选择“题目一：AI 视觉对话助手”。

对应关系：

- 打开摄像头：前端通过浏览器摄像头 API 展示实时预览。
- 打开麦克风：前端采集麦克风音频，并通过后端 WebSocket 代理接入实时语音识别。
- AI 看到画面：用户说完后截取一帧摄像头画面发送给视觉理解模型。
- AI 听到用户说话：云端 ASR 将用户语音实时转写为文字，前端显示中间字幕。
- AI 给出回应：后端调用视觉理解模型，前端展示并通过云端 TTS 播报回复。

## 当前状态

已完成可演示版本：

- Bun + Hono 后端服务。
- 同源静态页面挂载。
- 原生 HTML、CSS、TypeScript 前端。
- 摄像头预览。
- 百炼实时语音识别。
- 摄像头截图。
- `/api/chat` 流式视觉对话接口。
- AI 回复流式展示与百炼实时语音合成。
- 沉浸式单画面交互界面。
- 点击镜头开关摄像头，摄像头开启后自动进入聆听。
- 独立控制麦克风输入和语音播报输出。
- 向视觉模型传入短历史对话，提升连续追问体验。
- 播报时暂停语音识别，避免把自己的回复识别成用户输入。
- 播报过程中点击麦克风可打断播报并继续提问。
- 桌面端和移动端沉浸式镜头布局。
- 摄像头启动、关闭和字幕切换具备自然过渡。
- 问答字幕按最近一轮展示，旧问答在新问题出现时退场。
- 模型回复按文本流返回，前端按分句送入 TTS。
- 字幕跟随语音节奏更新，实时识别字幕固定节点更新，避免界面抖动。

视觉模型已通过 AI SDK 接入火山方舟 OpenAI 兼容接口。语音识别与语音合成通过后端同源 WebSocket 代理接入百炼 DashScope，API Key 不暴露给前端。

## 技术栈

- 语言：TypeScript
- 运行时：Bun
- 后端：Hono
- 前端：原生 HTML、CSS、TypeScript
- 摄像头：`navigator.mediaDevices.getUserMedia`
- 语音识别：DashScope `fun-asr-realtime`
- 语音播报：DashScope `qwen3-tts-flash-realtime`
- 本地音频：Web Audio API
- 截图：Canvas
- 图标：Lucide

当前不引入 React、Vue、Tailwind CSS。原因是本项目交互范围较小，原生前端足够支撑演示，也能降低工程复杂度。

## 本地启动

安装依赖：

```bash
bun install
```

启动开发服务：

```bash
bun run dev
```

访问：

```txt
http://localhost:3000
```

类型检查：

```bash
bun run typecheck
```

构建前端脚本：

```bash
bun run build:client
```

## 环境变量

复制 `.env.example` 为 `.env`，按实际模型供应商填写。

```txt
PORT=3000
ARK_API_KEY=
ARK_MODEL=doubao-1-5-vision-pro-32k-250115
ARK_BASE_URL=https://ark.cn-beijing.volces.com/api/v3

DASHSCOPE_API_KEY=
DASHSCOPE_ASR_MODEL=fun-asr-realtime
DASHSCOPE_ASR_SAMPLE_RATE=16000
DASHSCOPE_ASR_MAX_SENTENCE_SILENCE=900
DASHSCOPE_ASR_WS_URL=wss://dashscope.aliyuncs.com/api-ws/v1/inference/
DASHSCOPE_TTS_MODEL=qwen3-tts-flash-realtime
DASHSCOPE_TTS_VOICE=Cherry
DASHSCOPE_TTS_LANGUAGE=Auto
DASHSCOPE_TTS_SAMPLE_RATE=24000
DASHSCOPE_TTS_WS_URL=wss://dashscope.aliyuncs.com/api-ws/v1/realtime
```

`ARK_API_KEY` 和 `DASHSCOPE_API_KEY` 不要提交到仓库。

## 模型选择

视觉模型：

```txt
doubao-1-5-vision-pro-32k-250115
```

原因：

- 支持视觉理解，符合题目要求。
- 国内服务接入和演示稳定性更可控。
- 可通过 OpenAI 兼容接口接入 AI SDK。
- 模型回复使用 AI SDK 流式文本输出，减少完整等待感。

语音模型：

```txt
ASR: fun-asr-realtime
TTS: qwen3-tts-flash-realtime
```

## 成本控制

当前设计采用：

- 不上传连续视频流。
- 用户说完话后才截取当前画面。
- 截图上传前压缩为 JPEG。
- 前端过滤空问题。
- 前端请求冷却，降低连续误触发。
- 语音识别结果防抖后再提交，减少短时间重复请求。
- ASR 中间结果只更新字幕，不触发视觉模型请求。
- 字幕更新做节流，减少实时识别导致的界面抖动。
- 播报期间暂停语音识别，减少回声触发造成的无效请求。
- 仅保留最近少量文字历史，避免上下文成本无限增长。
- 限制模型输出长度，避免口播内容过长。
- API Key 只放后端。

未采用或后续可扩展：

- 完整会话列表展示。
- 重复问题过滤。
- 错误重试限制。

## 第三方依赖

- `hono`：后端 Web 框架，用于提供 API 和静态资源服务。
- `ai`：统一模型调用层。
- `@ai-sdk/openai-compatible`：接入火山方舟 OpenAI 兼容端点。
- `lucide`：前端图标库，用于降低界面文字说明。
- `typescript`：类型检查。
- `@types/bun`：Bun 运行时类型。

原创功能包括：摄像头预览、语音输入流程、云端语音代理、截图上传流程、对话展示、成本控制策略和后端接口组织。

## 设计文档

见：

[docs/design.md](docs/design.md)

## Demo 视频

[Smallook v0.2.0 Demo 视频](https://cloud.duapp.dev/s/QXTA/gmxm0few)

## 版本标记

- `v0.1.0`：完成视觉对话助手 MVP、沉浸式界面、基础语音输入输出和提交文档。
- `v0.2.0`：接入百炼实时语音识别和语音合成，优化实时字幕、防抖和流式语音体验。
