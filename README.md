# AI 视觉对话助手

一个基于摄像头截图和语音输入的 AI 视觉对话助手。用户通过麦克风提问，应用截取当前摄像头画面，并把问题和截图发送给后端，由视觉理解模型生成回答。

## 议题方向

本项目选择“题目一：AI 视觉对话助手”。

对应关系：

- 打开摄像头：前端通过浏览器摄像头 API 展示实时预览。
- 打开麦克风：前端通过浏览器语音识别获取用户问题。
- AI 看到画面：用户说完后截取一帧摄像头画面发送给视觉理解模型。
- AI 听到用户说话：浏览器将用户语音转为文字后发送给后端。
- AI 给出回应：后端调用视觉理解模型，前端展示并可语音播报回复。

## 当前状态

已完成项目初始化和最小可运行骨架：

- Bun + Hono 后端服务。
- 同源静态页面挂载。
- 原生 HTML、CSS、TypeScript 前端。
- 摄像头预览。
- 语音识别入口。
- 摄像头截图。
- `/api/chat` 占位接口。
- AI 回复展示与浏览器语音播报。
- 沉浸式单画面交互界面。
- 点击镜头进入会话模式后自动续听。
- 向视觉模型传入短历史对话，提升连续追问体验。

视觉模型已通过 AI SDK 预留火山方舟 OpenAI 兼容接口。未配置密钥时，后端会返回本地占位回复，保证应用仍可启动和演示基础流程。

## 技术栈

- 语言：TypeScript
- 运行时：Bun
- 后端：Hono
- 前端：原生 HTML、CSS、TypeScript
- 摄像头：`navigator.mediaDevices.getUserMedia`
- 语音识别：Web Speech API
- 语音播报：`SpeechSynthesis`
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
```

`ARK_API_KEY` 不要提交到仓库。

## 模型选择

当前选择：

```txt
doubao-1-5-vision-pro-32k-250115
```

原因：

- 支持视觉理解，符合题目要求。
- 国内服务接入和演示稳定性更可控。
- 可通过 OpenAI 兼容接口接入 AI SDK。

语音识别和语音播报暂不使用云端语音模型，优先使用浏览器原生能力控制成本。

## 成本控制

当前设计采用：

- 不上传连续视频流。
- 用户说完话后才截取当前画面。
- 截图上传前压缩为 JPEG。
- 前端过滤空问题。
- 前端请求冷却，降低连续误触发。
- 仅保留最近少量文字历史，避免上下文成本无限增长。
- API Key 只放后端。

后续计划补充：

- 请求冷却时间。
- 图片尺寸上限。
- 重复问题过滤。
- 错误重试限制。

## 第三方依赖

- `hono`：后端 Web 框架，用于提供 API 和静态资源服务。
- `ai`：统一模型调用层。
- `@ai-sdk/openai-compatible`：接入火山方舟 OpenAI 兼容端点。
- `lucide`：前端图标库，用于降低界面文字说明。
- `typescript`：类型检查。
- `@types/bun`：Bun 运行时类型。

原创功能包括：摄像头预览、语音输入流程、截图上传流程、对话展示、成本控制策略和后端接口组织。

## 设计文档

见：

[docs/design.md](docs/design.md)

## Demo 视频

待补充。
