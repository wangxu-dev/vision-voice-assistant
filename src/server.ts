import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { askVisionModel, hasArkConfig } from "./ark";

type ChatRequest = {
  question?: string;
  imageDataUrl?: string;
};

const app = new Hono();

app.get("/api/health", (context) => {
  return context.json({ ok: true, modelConfigured: hasArkConfig() });
});

app.post("/api/chat", async (context) => {
  const body = await context.req.json<ChatRequest>().catch(() => null);

  if (!body?.question || !body.imageDataUrl) {
    return context.json({ error: "缺少问题或截图。" }, 400);
  }

  if (!body.imageDataUrl.startsWith("data:image/")) {
    return context.json({ error: "截图格式不正确。" }, 400);
  }

  try {
    const reply = await askVisionModel({
      question: body.question.trim(),
      imageDataUrl: body.imageDataUrl,
    });

    return context.json({ reply, modelConfigured: hasArkConfig() });
  } catch (error) {
    const message = error instanceof Error ? error.message : "视觉模型调用失败。";
    return context.json({ error: message }, 502);
  }
});

app.get("*", serveStatic({ root: "./public" }));
app.get("*", serveStatic({ path: "./public/index.html" }));

const port = Number(Bun.env.PORT ?? 3000);

console.log(`AI 视觉对话助手已启动：http://localhost:${port}`);

export default {
  port,
  fetch: app.fetch,
};
