import { executeOmniTool, toolSessionDefinitions } from "../src/tools";

await loadDotEnv();

const apiKey = process.env.DASHSCOPE_API_KEY;
if (!apiKey) throw new Error("missing DASHSCOPE_API_KEY");

const models = (process.argv.slice(2).length ? process.argv.slice(2) : [process.env.DASHSCOPE_OMNI_MODEL])
  .filter(Boolean) as string[];

for (const model of models) {
  await probeModel(model);
}

async function probeModel(model: string) {
  console.log(`\n== ${model} ==`);
  const url = buildUrl(model);

  const session = await connectAndUpdate(url, model);
  console.log(`✓ session ${session.sessionId}`);

  const text = await askText(url, model, "你好，简单回一句。", false);
  console.log(`✓ text ${JSON.stringify(text)}`);

  const audio = await askAudio(url, model, "请用中文说一句你好。", false);
  console.log(`✓ audio chunks=${audio.audioChunks} transcript=${JSON.stringify(audio.transcript)}`);

  const tool = await askTool(url, model);
  console.log(`✓ tool calls=${tool.toolCalls} answer=${JSON.stringify(tool.answer)}`);
}

function buildUrl(model: string) {
  const configured = process.env.DASHSCOPE_OMNI_WS_URL;
  if (configured) {
    const url = new URL(configured);
    url.searchParams.set("model", model);
    return url.toString();
  }

  const workspace = process.env.DASHSCOPE_WORKSPACE_ID;
  const region = process.env.DASHSCOPE_REGION ?? "cn";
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

function connectAndUpdate(url: string, model: string) {
  return withSocket<{ sessionId: string }>(url, model, (ws, done, fail) => {
    ws.onmessage = (event) => {
      const message = parse(event.data);
      logEvent(message);
      if (message.type === "session.created") {
        send(ws, {
          type: "session.update",
          session: baseSession({ modalities: ["text", "audio"], withTools: true }),
        });
      }
      if (message.type === "session.updated") {
        done({ sessionId: String(message.session?.id ?? "") });
      }
      if (message.type === "error") fail(new Error(formatError(message)));
    };
  });
}

function askText(url: string, model: string, prompt: string, withTools: boolean) {
  return withSocket<string>(url, model, (ws, done, fail) => {
    let answer = "";
    ws.onmessage = (event) => {
      const message = parse(event.data);
      if (message.type !== "response.text.delta") logEvent(message);
      if (message.type === "session.created") {
        send(ws, { type: "session.update", session: baseSession({ modalities: ["text"], withTools }) });
      }
      if (message.type === "session.updated") {
        send(ws, { type: "conversation.item.create", item: userTextItem(prompt) });
        send(ws, { type: "response.create", response: { modalities: ["text"] } });
      }
      if (message.type === "response.text.delta") answer += String(message.delta ?? "");
      if (message.type === "response.done") done(answer);
      if (message.type === "error") fail(new Error(formatError(message)));
    };
  });
}

function askAudio(url: string, model: string, prompt: string, withTools: boolean) {
  return withSocket<{ audioChunks: number; transcript: string }>(url, model, (ws, done, fail) => {
    let audioChunks = 0;
    let transcript = "";
    ws.onmessage = (event) => {
      const message = parse(event.data);
      if (message.type !== "response.audio.delta" && message.type !== "response.audio_transcript.delta") logEvent(message);
      if (message.type === "session.created") {
        send(ws, { type: "session.update", session: baseSession({ modalities: ["text", "audio"], withTools }) });
      }
      if (message.type === "session.updated") {
        send(ws, { type: "conversation.item.create", item: userTextItem(prompt) });
        send(ws, { type: "response.create", response: { modalities: ["text", "audio"] } });
      }
      if (message.type === "response.audio.delta") audioChunks += 1;
      if (message.type === "response.audio_transcript.delta") transcript += String(message.delta ?? "");
      if (message.type === "response.done") done({ audioChunks, transcript });
      if (message.type === "error") fail(new Error(formatError(message)));
    };
  });
}

function askTool(url: string, model: string) {
  return withSocket<{ toolCalls: number; answer: string }>(url, model, (ws, done, fail) => {
    let answer = "";
    let toolCalls = 0;
    ws.onmessage = async (event) => {
      const message = parse(event.data);
      if (message.type !== "response.text.delta") logEvent(message);
      if (message.type === "session.created") {
        send(ws, {
          type: "session.update",
          session: {
            ...baseSession({ modalities: ["text"], withTools: true }),
            instructions: "你是测试助手。计算必须调用 calculate 工具。",
          },
        });
      }
      if (message.type === "session.updated") {
        send(ws, { type: "conversation.item.create", item: userTextItem("帮我算一下23乘以19，然后告诉我结果。") });
        send(ws, { type: "response.create", response: { modalities: ["text"] } });
      }
      if (message.type === "response.function_call_arguments.done") {
        toolCalls += 1;
        const output = await executeOmniTool(String(message.name), String(message.arguments ?? "{}"));
        send(ws, {
          type: "conversation.item.create",
          item: { type: "function_call_output", call_id: message.call_id, output },
        });
        send(ws, { type: "response.create", response: { modalities: ["text"] } });
      }
      if (message.type === "response.text.delta") answer += String(message.delta ?? "");
      if (message.type === "response.done" && answer) done({ toolCalls, answer });
      if (message.type === "error") fail(new Error(formatError(message)));
    };
  });
}

function baseSession(options: { modalities: Array<"text" | "audio">; withTools: boolean }) {
  return {
    modalities: options.modalities,
    voice: process.env.DASHSCOPE_OMNI_VOICE ?? "Ethan",
    instructions: "你是测试助手。回答简短。",
    audio: {
      input: { format: { type: "pcm", sample_rate: 16000 } },
      output: { format: { type: "pcm", sample_rate: 24000 } },
    },
    input_audio_transcription: { model: process.env.DASHSCOPE_OMNI_ASR_MODEL ?? "qwen3-asr-flash-realtime" },
    turn_detection: { type: "semantic_vad", threshold: 0.5, silence_duration_ms: 800, interrupt_response: true },
    ...(options.withTools ? { tools: toolSessionDefinitions(), tool_choice: "auto" } : {}),
  };
}

function userTextItem(text: string) {
  return { type: "message", role: "user", content: [{ type: "input_text", text }] };
}

function withSocket<T>(url: string, model: string, run: (ws: WebSocket, done: (value: T) => void, fail: (error: Error) => void) => void) {
  return new Promise<T>((resolve, reject) => {
    const ws = new WebSocket(url, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "X-DashScope-DataInspection": "enable",
      },
    });

    const timer = setTimeout(() => {
      tryClose(ws);
      reject(new Error(`${model} probe timeout`));
    }, 25_000);

    const finish = (callback: () => void) => {
      clearTimeout(timer);
      tryClose(ws);
      callback();
    };

    ws.onopen = () => undefined;
    ws.onerror = () => finish(() => reject(new Error(`${model} websocket error`)));
    run(
      ws,
      (value) => finish(() => resolve(value)),
      (error) => finish(() => reject(error)),
    );
  });
}

function send(ws: WebSocket, event: Record<string, unknown>) {
  ws.send(JSON.stringify({ event_id: `event_${crypto.randomUUID().replaceAll("-", "")}`, ...event }));
}

function parse(data: unknown) {
  return JSON.parse(String(data)) as Record<string, any>;
}

function logEvent(message: Record<string, any>) {
  const type = String(message.type ?? "unknown");
  if (type === "error") {
    console.log(`  ${type} ${formatError(message)}`);
    return;
  }
  console.log(`  ${type}`);
}

function formatError(message: Record<string, any>) {
  const error = message.error ?? {};
  return `${error.code ?? "unknown"}: ${error.message ?? ""}`;
}

function tryClose(ws: WebSocket) {
  try {
    ws.close(1000, "probe done");
  } catch {
    // noop
  }
}

async function loadDotEnv() {
  const file = Bun.file(".env");
  if (!(await file.exists())) return;
  const text = await file.text();
  for (const line of text.split(/\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const index = trimmed.indexOf("=");
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim();
    process.env[key] ??= value;
  }
}
