import { Hono } from "hono";
import { serveStatic, upgradeWebSocket, websocket } from "hono/bun";
import { hasDashScopeConfig, omniModelName, proxyOmniRealtime } from "./omni";

const app = new Hono();

app.get("/api/health", (context) => {
  return context.json({
    ok: true,
    omniConfigured: hasDashScopeConfig(),
    model: omniModelName(),
  });
});

app.get(
  "/ws/omni",
  upgradeWebSocket(() => {
    let proxy: ReturnType<typeof proxyOmniRealtime> | null = null;

    return {
      onOpen: (_event, ws) => {
        proxy = proxyOmniRealtime(ws);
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

app.get("*", serveStatic({ root: "./public" }));
app.get("*", serveStatic({ path: "./public/index.html" }));

const port = Number(Bun.env.PORT ?? 3000);

console.log(`小望 Omni Realtime 已启动：http://localhost:${port}`);
console.log(`模型：${omniModelName()}`);

export default {
  port,
  fetch: app.fetch,
  websocket,
};
