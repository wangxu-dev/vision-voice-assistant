type ClientSocket = {
  readyState: number;
  send: (data: string | ArrayBuffer | Uint8Array<ArrayBuffer>) => void;
  close: (code?: number, reason?: string) => void;
};

type JsonRecord = Record<string, unknown>;

const defaultAsrUrl = "wss://dashscope.aliyuncs.com/api-ws/v1/inference/";
const defaultTtsUrl = "wss://dashscope.aliyuncs.com/api-ws/v1/realtime";
const defaultAsrModel = "fun-asr-realtime";
const defaultTtsModel = "qwen3-tts-flash-realtime";
const defaultTtsVoice = "Cherry";
const defaultAsrSampleRate = 16000;
const defaultTtsSampleRate = 24000;

export function hasDashScopeConfig() {
  return Boolean(Bun.env.DASHSCOPE_API_KEY);
}

export function proxyDashScopeAsr(client: ClientSocket) {
  const apiKey = Bun.env.DASHSCOPE_API_KEY;
  if (!apiKey) {
    sendJson(client, { type: "error", message: "缺少 DASHSCOPE_API_KEY，无法启动云端语音识别。" });
    client.close(1011, "missing dashscope api key");
    return createNoopProxy();
  }

  const taskId = createTaskId();
  const sampleRate = Number(Bun.env.DASHSCOPE_ASR_SAMPLE_RATE ?? defaultAsrSampleRate);
  const pendingFrames: ArrayBuffer[] = [];
  let taskStarted = false;
  let closed = false;
  const upstream = createDashScopeSocket(Bun.env.DASHSCOPE_ASR_WS_URL ?? defaultAsrUrl, apiKey);

  upstream.onopen = () => {
    upstream.send(
      JSON.stringify({
        header: {
          action: "run-task",
          task_id: taskId,
          streaming: "duplex",
        },
        payload: {
          task_group: "audio",
          task: "asr",
          function: "recognition",
          model: Bun.env.DASHSCOPE_ASR_MODEL ?? defaultAsrModel,
          parameters: {
            format: "pcm",
            sample_rate: sampleRate,
            max_sentence_silence: Number(Bun.env.DASHSCOPE_ASR_MAX_SENTENCE_SILENCE ?? 650),
          },
          input: {},
        },
      }),
    );
  };

  upstream.onmessage = (event) => {
    const message = parseJsonMessage(event.data);
    if (!message) {
      return;
    }

    const header = getRecord(message.header);
    const payload = getRecord(message.payload);
    const eventName = typeof header?.event === "string" ? header.event : "";

    if (eventName === "task-started") {
      taskStarted = true;
      sendJson(client, { type: "ready", sampleRate });
      while (pendingFrames.length > 0 && upstream.readyState === WebSocket.OPEN) {
        upstream.send(pendingFrames.shift()!);
      }
      return;
    }

    if (eventName === "result-generated") {
      const output = getRecord(payload?.output);
      const sentence = getRecord(output?.sentence);
      const text = typeof sentence?.text === "string" ? sentence.text.trim() : "";
      const isFinal = sentence?.sentence_end === true;

      if (text) {
        sendJson(client, { type: "asr", text, isFinal });
      }
      return;
    }

    if (eventName === "task-finished") {
      sendJson(client, { type: "done" });
      close();
      return;
    }

    if (eventName === "task-failed") {
      sendJson(client, {
        type: "error",
        message: typeof header?.error_message === "string" ? header.error_message : "语音识别任务失败。",
      });
      close();
    }
  };

  upstream.onerror = () => {
    sendJson(client, { type: "error", message: "百炼语音识别连接异常。" });
  };

  upstream.onclose = () => {
    if (!closed) {
      sendJson(client, { type: "closed" });
      closed = true;
    }
  };

  function receive(data: unknown) {
    if (closed) {
      return;
    }

    if (typeof data === "string") {
      const message = parseJsonMessage(data);
      if (message?.type === "finish") {
        finish();
      }
      return;
    }

    const frame = normalizeBinary(data);
    if (!frame) {
      return;
    }

    if (!taskStarted || upstream.readyState !== WebSocket.OPEN) {
      pendingFrames.push(frame);
      return;
    }

    upstream.send(frame);
  }

  function finish() {
    if (upstream.readyState !== WebSocket.OPEN) {
      return;
    }

    upstream.send(
      JSON.stringify({
        header: {
          action: "finish-task",
          task_id: taskId,
          streaming: "duplex",
        },
        payload: {
          input: {},
        },
      }),
    );
  }

  function close() {
    if (closed) {
      return;
    }

    closed = true;
    if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) {
      upstream.close(1000, "client closed");
    }
  }

  return { receive, close };
}

export function proxyDashScopeTts(client: ClientSocket) {
  const apiKey = Bun.env.DASHSCOPE_API_KEY;
  if (!apiKey) {
    sendJson(client, { type: "error", message: "缺少 DASHSCOPE_API_KEY，无法启动云端语音合成。" });
    client.close(1011, "missing dashscope api key");
    return createNoopProxy();
  }

  let closed = false;
  const sampleRate = Number(Bun.env.DASHSCOPE_TTS_SAMPLE_RATE ?? defaultTtsSampleRate);
  const upstreamUrl = withQuery(Bun.env.DASHSCOPE_TTS_WS_URL ?? defaultTtsUrl, {
    model: Bun.env.DASHSCOPE_TTS_MODEL ?? defaultTtsModel,
  });
  const upstream = createDashScopeSocket(upstreamUrl, apiKey);

  upstream.onopen = () => {
    sendTtsEvent(upstream, {
      type: "session.update",
      session: {
        mode: "server_commit",
        voice: Bun.env.DASHSCOPE_TTS_VOICE ?? defaultTtsVoice,
        language_type: Bun.env.DASHSCOPE_TTS_LANGUAGE ?? "Auto",
        response_format: "pcm",
        sample_rate: sampleRate,
      },
    });
    sendJson(client, { type: "ready", sampleRate });
  };

  upstream.onmessage = (event) => {
    const message = parseJsonMessage(event.data);
    if (!message) {
      return;
    }

    if (message.type === "response.audio.delta" && typeof message.delta === "string") {
      client.send(Buffer.from(message.delta, "base64"));
      return;
    }

    if (message.type === "error") {
      const error = getRecord(message.error);
      sendJson(client, {
        type: "error",
        message: typeof error?.message === "string" ? error.message : "语音合成失败。",
      });
      return;
    }

    if (message.type === "response.done" || message.type === "session.finished") {
      sendJson(client, { type: message.type });
    }
  };

  upstream.onerror = () => {
    sendJson(client, { type: "error", message: "百炼语音合成连接异常。" });
  };

  upstream.onclose = () => {
    if (!closed) {
      sendJson(client, { type: "closed" });
      closed = true;
    }
  };

  function receive(data: unknown) {
    if (closed || typeof data !== "string") {
      return;
    }

    const message = parseJsonMessage(data);
    if (!message || upstream.readyState !== WebSocket.OPEN) {
      return;
    }

    if (message.type === "text" && typeof message.text === "string" && message.text.trim()) {
      sendTtsEvent(upstream, {
        type: "input_text_buffer.append",
        text: message.text.trim(),
      });
      return;
    }

    if (message.type === "finish") {
      sendTtsEvent(upstream, { type: "session.finish" });
      return;
    }

    if (message.type === "stop") {
      close();
    }
  }

  function close() {
    if (closed) {
      return;
    }

    closed = true;
    if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) {
      upstream.close(1000, "client closed");
    }
  }

  return { receive, close };
}

function createDashScopeSocket(url: string, apiKey: string) {
  return new WebSocket(url, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "X-DashScope-DataInspection": "enable",
    },
  } as never);
}

function sendTtsEvent(socket: WebSocket, event: JsonRecord) {
  socket.send(
    JSON.stringify({
      ...event,
      event_id: `event_${Date.now()}_${Math.random().toString(16).slice(2)}`,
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

  if (data && typeof data === "object" && "buffer" in data) {
    const buffer = (data as { buffer?: unknown }).buffer;
    if (buffer instanceof ArrayBuffer) {
      return buffer;
    }
  }

  return null;
}

function getRecord(value: unknown): JsonRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  return value as JsonRecord;
}

function withQuery(url: string, params: Record<string, string>) {
  const parsed = new URL(url);
  Object.entries(params).forEach(([key, value]) => {
    parsed.searchParams.set(key, value);
  });
  return parsed.toString();
}

function createTaskId() {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 32);
}

function createNoopProxy() {
  return {
    receive() {},
    close() {},
  };
}
