# 小望 Smallook 设计文档

版本：`v0.3.0`

作者：wangxu `<wx@aurise.dev>`

## 项目定位

小望是一个实时视觉语音助手。用户对着镜头说话，模型同时听到声音、看到抽帧画面，并实时回话。

## 交互

- 点击镜头：开始 / 结束会话。摄像头能开就开，失败则纯语音。
- 麦克风按钮：是否把声音送进模型。播报中再点麦克风会打断。
- 喇叭按钮：是否播放模型语音。关闭后仍可看字幕。
- 字幕：用户侧用输入转写，模型侧用 `response.audio_transcript`。

## 链路

原先是 ASR + 截图视觉模型 + TTS 三条链路。现收成一条：

```txt
浏览器麦克风 PCM 16k
浏览器摄像头 JPEG 1fps
        ↓
   /ws/omni（Hono 代理）
        ↓
DashScope Realtime
qwen3.5-omni-plus-realtime
        ↓
转写 / 文本 / PCM 24k / 工具调用
```

API Key 只存在后端。前端不直连百炼。

## 工具

服务端在 `session.update` 里注册测试工具，收到 `response.function_call_arguments.done` 后本地执行，再回 `conversation.item.create`（`function_call_output`）并 `response.create`。

当前工具：

- `get_current_time`：读取当前时间。
- `echo`：回显文本参数。
- `calculate`：执行四则运算。
- `save_note` / `list_notes`：写入和读取会话笔记。
- `create_todo` / `list_todos` / `complete_todo`：写入、读取、更新结构化待办。
