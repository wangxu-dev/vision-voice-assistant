import { executeOmniTool, toolSessionDefinitions } from "./tools";

type ClientSocket = {
  readyState: number;
  send: (data: string | ArrayBuffer | Uint8Array<ArrayBuffer>) => void;
  close: (code?: number, reason?: string) => void;
};

type JsonRecord = Record<string, unknown>;

const defaultModel = "qwen3.5-omni-plus-realtime";
const defaultVoice = "Ethan";
const inputSampleRate = 16000;
const outputSampleRate = 24000;

const systemInstructions = [
  "你是小望，一个通过摄像头和语音与用户交流的助手。",
  "用户可能打开或关闭摄像头：有画面时结合眼前内容回答，没有画面时只根据语音交流，不要假装看到了什么。",
  "像隔着镜头自然聊天，先接住问题，再给判断。不要写报告，不要罗列清单。",
  "语气轻松、聪明、有人味，可以偶尔克制地幽默，但不要油腻。",
  "回答用中文口语，适合直接朗读。默认一到两句话，宁可短一点。",
  "看不清或不确定就直说，不要编造。",
].join("");

export function hasDashScopeConfig() {
  return Boolean(Bun.env.DASHSCOPE_API_KEY);
}

export function omniModelName() {
  return Bun.env.DASHSCOPE_OMNI_MODEL ?? defaultModel;
}

export function proxyOmniRealtime(client: ClientSocket) {
  const apiKey = Bun.env.DASHSCOPE_API_KEY;
  if (!apiKey) {
    sendJson(client, { type: "error", message: "缺少 DASHSCOPE_API_KEY，无法启动实时对话。" });
    client.close(1011, "missing dashscope api key");
    return createNoopProxy();
  }

  let closed = false;
  let sessionReady = false;
  let inflightTools = 0;
  let audioDeltaCount = 0;
  let hasSentInputAudio = false;
  const pendingAudio: string[] = [];
  const pendingImages: string[] = [];
  const upstream = new WebSocket(buildOmniUrl(), {
    headers: buildOmniHeaders(apiKey),
  } as never);

  upstream.onopen = () => {
    setTimeout(() => {
      markReady();
    }, 1000);

    sendEvent(upstream, {
      type: "session.update",
      session: {
        modalities: ["text", "audio"],
        voice: Bun.env.DASHSCOPE_OMNI_VOICE ?? defaultVoice,
        instructions: systemInstructions,
        audio: {
          input: {
            format: {
              type: "pcm",
              sample_rate: inputSampleRate,
            },
          },
          output: {
            format: {
              type: "pcm",
              sample_rate: outputSampleRate,
            },
          },
        },
        input_audio_transcription: {
          model: Bun.env.DASHSCOPE_OMNI_ASR_MODEL ?? "qwen3-asr-flash-realtime",
        },
        turn_detection: {
          type: "semantic_vad",
          threshold: 0.5,
          silence_duration_ms: 800,
          interrupt_response: true,
        },
        tools: toolSessionDefinitions(),
        tool_choice: "auto",
      },
    });
  };

  upstream.onmessage = (event) => {
    const message = parseJsonMessage(event.data);
    if (!message) {
      return;
    }

    const type = typeof message.type === "string" ? message.type : "";

    if (type === "response.audio.delta") {
      audioDeltaCount += 1;
      if (audioDeltaCount <= 3 || audioDeltaCount % 25 === 0) {
        const size = typeof message.delta === "string" ? message.delta.length : 0;
        console.log(`[omni] audio.delta #${audioDeltaCount} ${size}`);
      }
    } else if (type) {
      console.log(`[omni] ${type}`);
    }

    if (type === "session.updated") {
      markReady();
    }

    if (type === "error") {
      const error = getRecord(message.error);
      const errorMessage = typeof error?.message === "string" ? error.message : "实时会话出错。";
      const errorCode = typeof error?.code === "string" ? error.code : "unknown";
      console.error("[omni] error", errorCode, errorMessage);
      sendJson(client, {
        type: "error",
        message: errorMessage,
      });
    }

    if (type === "response.function_call_arguments.done") {
      void handleToolCall(message);
    }

    sendJson(client, message);
  };

  upstream.onerror = () => {
    sendJson(client, { type: "error", message: "百炼 Omni Realtime 连接异常。" });
  };

  upstream.onclose = () => {
    if (!closed) {
      sendJson(client, { type: "closed" });
      closed = true;
    }
  };

  function markReady() {
    if (sessionReady || closed) {
      return;
    }

    sessionReady = true;
    sendJson(client, {
      type: "ready",
      inputSampleRate,
      outputSampleRate,
      model: omniModelName(),
    });
    flushPending();
  }

  function flushPending() {
    if (!sessionReady || upstream.readyState !== WebSocket.OPEN) {
      return;
    }

    while (pendingAudio.length > 0) {
      hasSentInputAudio = true;
      sendEvent(upstream, {
        type: "input_audio_buffer.append",
        audio: pendingAudio.shift(),
      });
    }

    while (hasSentInputAudio && pendingImages.length > 0) {
      sendEvent(upstream, {
        type: "input_image_buffer.append",
        image: pendingImages.shift(),
      });
    }

    if (!hasSentInputAudio && pendingImages.length > 3) {
      pendingImages.splice(0, pendingImages.length - 3);
    }
  }

  async function handleToolCall(message: JsonRecord) {
    const name = typeof message.name === "string" ? message.name : "";
    const callId = typeof message.call_id === "string" ? message.call_id : "";
    const rawArguments = typeof message.arguments === "string" ? message.arguments : "{}";

    if (!name || !callId) {
      return;
    }

    inflightTools += 1;
    sendJson(client, { type: "tool", name, status: "running" });

    const output = await executeOmniTool(name, rawArguments);

    inflightTools = Math.max(0, inflightTools - 1);
    sendJson(client, { type: "tool", name, status: "done", output });

    if (upstream.readyState === WebSocket.OPEN) {
      sendEvent(upstream, {
        type: "conversation.item.create",
        item: {
          type: "function_call_output",
          call_id: callId,
          output,
        },
      });
    }

    if (upstream.readyState === WebSocket.OPEN) {
      sendEvent(upstream, { type: "response.create" });
    }
  }

  function receive(data: unknown) {
    if (closed) {
      return;
    }

    if (typeof data === "string") {
      const message = parseJsonMessage(data);
      if (!message) {
        return;
      }

      if (message.type === "image" && typeof message.image === "string") {
        appendImage(stripDataUrl(message.image));
        return;
      }

      if (message.type === "cancel") {
        if (upstream.readyState === WebSocket.OPEN) {
          sendEvent(upstream, { type: "response.cancel" });
        }
      }
      return;
    }

    const frame = normalizeBinary(data);
    if (!frame) {
      return;
    }

    appendAudio(Buffer.from(frame).toString("base64"));
  }

  function appendAudio(audio: string) {
    if (!sessionReady || upstream.readyState !== WebSocket.OPEN) {
      pendingAudio.push(audio);
      return;
    }

    hasSentInputAudio = true;
    sendEvent(upstream, {
      type: "input_audio_buffer.append",
      audio,
    });
    flushPending();
  }

  function appendImage(image: string) {
    if (!image) {
      return;
    }

    if (!hasSentInputAudio) {
      pendingImages.push(image);
      if (pendingImages.length > 3) {
        pendingImages.splice(0, pendingImages.length - 3);
      }
      return;
    }

    if (!sessionReady || upstream.readyState !== WebSocket.OPEN) {
      pendingImages.push(image);
      return;
    }

    sendEvent(upstream, {
      type: "input_image_buffer.append",
      image,
    });
  }

  function close() {
    if (closed) {
      return;
    }

    closed = true;
    if (upstream.readyState === WebSocket.OPEN) {
      sendEvent(upstream, { type: "session.finish" });
    }
    if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) {
      upstream.close(1000, "client closed");
    }
  }

  return { receive, close };
}

function buildOmniUrl() {
  const model = omniModelName();
  const configured = Bun.env.DASHSCOPE_OMNI_WS_URL;
  if (configured) {
    const url = new URL(configured);
    url.searchParams.set("model", model);
    return url.toString();
  }

  const workspace = Bun.env.DASHSCOPE_WORKSPACE_ID;
  const region = Bun.env.DASHSCOPE_REGION ?? "cn";
  if (workspace) {
    const host =
      region === "intl"
        ? `${workspace}.ap-southeast-1.maas.aliyuncs.com`
        : `${workspace}.cn-beijing.maas.aliyuncs.com`;
    return `wss://${host}/api-ws/v1/realtime?model=${encodeURIComponent(model)}`;
  }

  const host = region === "intl" ? "dashscope-intl.aliyuncs.com" : "dashscope.aliyuncs.com";
  return `wss://${host}/api-ws/v1/realtime?model=${encodeURIComponent(model)}`;
}

function buildOmniHeaders(apiKey: string) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "X-DashScope-DataInspection": "enable",
  };

  if (Bun.env.DASHSCOPE_WORKSPACE_ID) {
    headers["X-DashScope-WorkSpace"] = Bun.env.DASHSCOPE_WORKSPACE_ID;
  }

  return headers;
}

function sendEvent(socket: WebSocket, event: JsonRecord) {
  if (socket.readyState !== WebSocket.OPEN) {
    return;
  }

  socket.send(
    JSON.stringify({
      event_id: `event_${crypto.randomUUID().replaceAll("-", "")}`,
      ...event,
    }),
  );
}

function sendJson(socket: ClientSocket, data: JsonRecord) {
  if (socket.readyState === 1) {
    socket.send(JSON.stringify(data));
  }
}

function parseJsonMessage(data: unknown) {
  try {
    if (typeof data === "string") {
      return JSON.parse(data) as JsonRecord;
    }

    if (data instanceof ArrayBuffer) {
      return JSON.parse(new TextDecoder().decode(data)) as JsonRecord;
    }

    if (ArrayBuffer.isView(data)) {
      return JSON.parse(new TextDecoder().decode(data)) as JsonRecord;
    }
  } catch {
    return null;
  }

  return null;
}

function normalizeBinary(data: unknown): ArrayBuffer | null {
  if (data instanceof ArrayBuffer) {
    return data;
  }

  if (ArrayBuffer.isView(data)) {
    const copy = new Uint8Array(data.byteLength);
    copy.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    return copy.buffer;
  }

  return null;
}

function getRecord(value: unknown): JsonRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  return value as JsonRecord;
}

function stripDataUrl(image: string) {
  const marker = "base64,";
  const index = image.indexOf(marker);
  return index >= 0 ? image.slice(index + marker.length) : image;
}

function createNoopProxy() {
  return {
    receive() {},
    close() {},
  };
}
