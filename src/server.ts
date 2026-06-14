import { Hono } from "hono";
import { serveStatic, upgradeWebSocket, websocket } from "hono/bun";
import { hasArkConfig, streamVisionModel, type ConversationTurn } from "./ark";
import { hasDashScopeConfig, proxyDashScopeAsr, proxyDashScopeTts } from "./dashscope-speech";

type ChatRequest = {
  question?: string;
  imageDataUrl?: string;
  history?: ConversationTurn[];
};

const app = new Hono();

app.get("/api/health", (context) => {
  return context.json({
    ok: true,
    modelConfigured: hasArkConfig(),
    speechConfigured: hasDashScopeConfig(),
  });
});

app.get(
  "/ws/asr",
  upgradeWebSocket(() => {
    let proxy: ReturnType<typeof proxyDashScopeAsr> | null = null;

    return {
      onOpen: (_event, ws) => {
        proxy = proxyDashScopeAsr(ws);
      },
      onMessage: (event) => {
        proxy?.receive(event.data);
      },
      onClose: () => {
        proxy?.close();
      },
      onError: () => {
        proxy?.close();
      },
    };
  }),
);

app.get(
  "/ws/tts",
  upgradeWebSocket(() => {
    let proxy: ReturnType<typeof proxyDashScopeTts> | null = null;

    return {
      onOpen: (_event, ws) => {
        proxy = proxyDashScopeTts(ws);
      },
      onMessage: (event) => {
        proxy?.receive(event.data);
      },
      onClose: () => {
        proxy?.close();
      },
      onError: () => {
        proxy?.close();
      },
    };
  }),
);

app.post("/api/chat", async (context) => {
  const body = await context.req.json<ChatRequest>().catch(() => null);

  if (!body?.question || !body.imageDataUrl) {
    return context.json({ error: "缺少问题或截图。" }, 400);
  }

  if (!body.imageDataUrl.startsWith("data:image/")) {
    return context.json({ error: "截图格式不正确。" }, 400);
  }

  try {
    return streamVisionModel({
      question: body.question.trim(),
      imageDataUrl: body.imageDataUrl,
      history: normalizeHistory(body.history),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "视觉模型调用失败。";
    return context.json({ error: message }, 502);
  }
});

function normalizeHistory(history: ChatRequest["history"]) {
  if (!Array.isArray(history)) {
    return [];
  }

  return history
    .filter((item) => {
      return (
        (item.role === "user" || item.role === "assistant") &&
        typeof item.content === "string" &&
        item.content.trim()
      );
    })
    .slice(-6)
    .map((item) => ({
      role: item.role,
      content: item.content.trim().slice(0, 600),
    }));
}

app.get("*", serveStatic({ root: "./public" }));
app.get("*", serveStatic({ path: "./public/index.html" }));

const port = Number(Bun.env.PORT ?? 3000);

console.log(`AI 视觉对话助手已启动：http://localhost:${port}`);

export default {
  port,
  fetch: app.fetch,
  websocket,
};
