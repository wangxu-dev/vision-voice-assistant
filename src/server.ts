import { Hono } from "hono";
import { serveStatic } from "hono/bun";

type ChatRequest = {
  question?: string;
  imageDataUrl?: string;
};

const app = new Hono();

app.get("/api/health", (context) => {
  return context.json({ ok: true });
});

app.post("/api/chat", async (context) => {
  const body = await context.req.json<ChatRequest>().catch(() => null);

  if (!body?.question || !body.imageDataUrl) {
    return context.json({ error: "缺少问题或截图。" }, 400);
  }

  return context.json({
    reply:
      "后端接口已收到你的问题和当前摄像头截图。等接入阿里模型文档后，这里会返回真实的视觉理解结果。",
  });
});

app.get("*", serveStatic({ root: "./public" }));
app.get("*", serveStatic({ path: "./public/index.html" }));

const port = Number(Bun.env.PORT ?? 3000);

console.log(`AI 视觉对话助手已启动：http://localhost:${port}`);

export default {
  port,
  fetch: app.fetch,
};
