import {
  Camera,
  Circle,
  Image,
  LoaderCircle,
  Mic,
  Send,
  Sparkles,
  Volume2,
  VolumeX,
  createIcons,
} from "lucide";

type ChatResponse = {
  reply?: string;
  error?: string;
};

type BrowserSpeechRecognitionEvent = {
  results: ArrayLike<ArrayLike<{ transcript: string }>>;
};

type BrowserSpeechRecognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onstart: (() => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  start: () => void;
};

type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognition;
type ConversationTurn = {
  role: "user" | "assistant";
  content: string;
};

const lensSurface = document.querySelector<HTMLDivElement>("#lensSurface");
const cameraPreview = document.querySelector<HTMLVideoElement>("#cameraPreview");
const captureCanvas = document.querySelector<HTMLCanvasElement>("#captureCanvas");
const speakToggleButton = document.querySelector<HTMLButtonElement>("#speakToggleButton");
const userLine = document.querySelector<HTMLDivElement>("#userLine");
const questionText = document.querySelector<HTMLParagraphElement>("#questionText");
const assistantText = document.querySelector<HTMLParagraphElement>("#assistantText");
const assistantLine = document.querySelector<HTMLDivElement>("#assistantLine");
const messages = document.querySelector<HTMLDivElement>("#messages");
const connectionStatus = document.querySelector<HTMLDivElement>("#connectionStatus");
const captureCountEl = document.querySelector<HTMLElement>("#captureCount");
const requestCountEl = document.querySelector<HTMLElement>("#requestCount");

let mediaStream: MediaStream | null = null;
let captureCount = 0;
let requestCount = 0;
let speechEnabled = true;
let lastRequestAt = 0;
let conversationActive = false;
let recognitionActive = false;
let awaitingModel = false;
let restartTimer: number | null = null;
let conversationHistory: ConversationTurn[] = [];

const requestCooldownMs = 2500;
const listenRestartDelayMs = 700;
const appIcons = {
  Camera,
  Circle,
  Image,
  LoaderCircle,
  Mic,
  Send,
  Sparkles,
  Volume2,
  VolumeX,
};

createIcons({ icons: appIcons });

const requiredElements = [
  lensSurface,
  cameraPreview,
  captureCanvas,
  speakToggleButton,
  userLine,
  questionText,
  assistantText,
  assistantLine,
  messages,
  connectionStatus,
  captureCountEl,
  requestCountEl,
];

if (requiredElements.some((element) => !element)) {
  throw new Error("页面结构不完整，无法启动应用。");
}

assistantLine!.classList.add("is-empty");
userLine!.classList.add("is-empty");

function setStatus(text: string, state: "idle" | "live" | "listening" | "thinking" = "idle") {
  const iconName = state === "listening" ? "mic" : state === "thinking" ? "loader-circle" : "circle";
  connectionStatus!.innerHTML = `<i data-lucide="${iconName}"></i><em></em>`;
  connectionStatus!.querySelector("em")!.textContent = text;
  createIcons({ icons: appIcons });
  lensSurface!.classList.toggle("is-live", state !== "idle");
  lensSurface!.classList.toggle("is-listening", state === "listening");
  lensSurface!.classList.toggle("is-thinking", state === "thinking");
}

function scheduleListening() {
  if (!conversationActive || awaitingModel || recognitionActive) {
    return;
  }

  if (restartTimer) {
    window.clearTimeout(restartTimer);
  }

  restartTimer = window.setTimeout(() => {
    restartTimer = null;
    startSpeechRecognition();
  }, listenRestartDelayMs);
}

function addMessage(role: "user" | "assistant", text: string) {
  if (role === "assistant") {
    assistantText!.textContent = text;
    assistantLine!.classList.remove("is-empty");
  }

  const item = document.createElement("div");
  item.className = `message ${role}`;
  item.textContent = text;
  messages!.prepend(item);
}

async function startCamera() {
  mediaStream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });

  cameraPreview!.srcObject = mediaStream;
  await cameraPreview!.play();
  setStatus("已就绪", "live");
}

function captureFrame() {
  if (!cameraPreview || !captureCanvas || !cameraPreview.videoWidth) {
    throw new Error("摄像头画面尚未准备好。");
  }

  const maxWidth = 640;
  const ratio = Math.min(1, maxWidth / cameraPreview.videoWidth);
  captureCanvas.width = Math.round(cameraPreview.videoWidth * ratio);
  captureCanvas.height = Math.round(cameraPreview.videoHeight * ratio);

  const context = captureCanvas.getContext("2d");
  if (!context) {
    throw new Error("无法创建截图画布。");
  }

  context.drawImage(cameraPreview, 0, 0, captureCanvas.width, captureCanvas.height);
  captureCount += 1;
  captureCountEl!.textContent = String(captureCount);

  return captureCanvas.toDataURL("image/jpeg", 0.72);
}

function speak(text: string) {
  if (!speechEnabled || !("speechSynthesis" in window)) {
    return;
  }

  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "zh-CN";
  utterance.rate = 1;
  window.speechSynthesis.speak(utterance);
}

function startSpeechRecognition() {
  if (recognitionActive || awaitingModel) {
    return;
  }

  const SpeechRecognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;

  if (!SpeechRecognition) {
    setStatus("不支持语音识别", "live");
    return;
  }

  const recognition = new SpeechRecognition();
  recognition.lang = "zh-CN";
  recognition.interimResults = false;
  recognition.continuous = false;

  recognition.onstart = () => {
    recognitionActive = true;
    setStatus("聆听中", "listening");
  };
  recognition.onerror = () => {
    recognitionActive = false;
    setStatus("识别失败", "live");
    scheduleListening();
  };
  recognition.onend = () => {
    recognitionActive = false;
    if (!awaitingModel) {
      setStatus("已就绪", "live");
      scheduleListening();
    }
  };
  recognition.onresult = (event: BrowserSpeechRecognitionEvent) => {
    const transcript = event.results[0]?.[0]?.transcript?.trim() ?? "";
    questionText!.textContent = transcript || "没有识别到有效问题";
    userLine!.classList.remove("is-empty");
    if (transcript) {
      void sendQuestion(transcript);
    }
  };

  recognition.start();
}

async function sendQuestion(question: string) {
  const now = Date.now();
  if (now - lastRequestAt < requestCooldownMs) {
    setStatus("稍后再问", "live");
    return;
  }

  lastRequestAt = now;
  awaitingModel = true;

  try {
    setStatus("思考中", "thinking");
    const imageDataUrl = captureFrame();
    const history = conversationHistory.slice(-6);
    addMessage("user", question);

    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, imageDataUrl, history }),
    });

    const data = (await response.json().catch(() => null)) as ChatResponse | null;

    if (!response.ok) {
      throw new Error(data?.error ?? `请求失败：${response.status}`);
    }

    const reply = data?.reply?.trim();
    if (!reply) {
      throw new Error("AI 没有返回有效内容。");
    }

    requestCount += 1;
    requestCountEl!.textContent = String(requestCount);
    const newTurns: ConversationTurn[] = [
      { role: "user", content: question },
      { role: "assistant", content: reply },
    ];
    conversationHistory = [...conversationHistory, ...newTurns].slice(-8);
    addMessage("assistant", reply);
    speak(reply);
    setStatus("已回复", "live");
  } catch (error) {
    const message = error instanceof Error ? error.message : "未知错误";
    addMessage("assistant", `处理失败：${message}`);
    setStatus("处理失败", "live");
  } finally {
    awaitingModel = false;
    scheduleListening();
  }
}

async function handleLensClick() {
  conversationActive = true;

  if (!mediaStream) {
    await startCamera();
  }

  startSpeechRecognition();
}

lensSurface!.addEventListener("click", () => {
  void handleLensClick().catch((error) => {
    const message = error instanceof Error ? error.message : "启动失败";
    setStatus(message, mediaStream ? "live" : "idle");
  });
});

lensSurface!.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" && event.key !== " ") {
    return;
  }

  event.preventDefault();
  lensSurface!.click();
});

speakToggleButton!.addEventListener("click", (event) => {
  event.stopPropagation();
  speechEnabled = !speechEnabled;
  speakToggleButton!.innerHTML = `<i data-lucide="${speechEnabled ? "volume-2" : "volume-x"}"></i>`;
  speakToggleButton!.setAttribute("aria-pressed", String(speechEnabled));
  speakToggleButton!.setAttribute("aria-label", speechEnabled ? "关闭语音播报" : "打开语音播报");
  createIcons({ icons: appIcons });
});

declare global {
  interface Window {
    SpeechRecognition?: BrowserSpeechRecognitionConstructor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
  }
}

export {};
