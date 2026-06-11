type ChatResponse = {
  reply: string;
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

const cameraPreview = document.querySelector<HTMLVideoElement>("#cameraPreview");
const captureCanvas = document.querySelector<HTMLCanvasElement>("#captureCanvas");
const startCameraButton = document.querySelector<HTMLButtonElement>("#startCameraButton");
const listenButton = document.querySelector<HTMLButtonElement>("#listenButton");
const sendButton = document.querySelector<HTMLButtonElement>("#sendButton");
const speakToggleButton = document.querySelector<HTMLButtonElement>("#speakToggleButton");
const questionInput = document.querySelector<HTMLTextAreaElement>("#questionInput");
const messages = document.querySelector<HTMLDivElement>("#messages");
const connectionStatus = document.querySelector<HTMLDivElement>("#connectionStatus");
const captureCountEl = document.querySelector<HTMLElement>("#captureCount");
const requestCountEl = document.querySelector<HTMLElement>("#requestCount");

let mediaStream: MediaStream | null = null;
let captureCount = 0;
let requestCount = 0;
let speechEnabled = true;

const requiredElements = [
  cameraPreview,
  captureCanvas,
  startCameraButton,
  listenButton,
  sendButton,
  speakToggleButton,
  questionInput,
  messages,
  connectionStatus,
  captureCountEl,
  requestCountEl,
];

if (requiredElements.some((element) => !element)) {
  throw new Error("页面结构不完整，无法启动应用。");
}

function setStatus(text: string) {
  connectionStatus!.textContent = text;
}

function addMessage(role: "user" | "assistant", text: string) {
  const item = document.createElement("div");
  item.className = `message ${role}`;
  item.innerHTML = `<strong>${role === "user" ? "用户" : "AI"}</strong><span></span>`;
  item.querySelector("span")!.textContent = text;
  messages!.prepend(item);
}

async function startCamera() {
  mediaStream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });

  cameraPreview!.srcObject = mediaStream;
  listenButton!.disabled = false;
  sendButton!.disabled = false;
  setStatus("摄像头已启动");
}

function captureFrame() {
  if (!cameraPreview || !captureCanvas || !cameraPreview.videoWidth) {
    throw new Error("摄像头画面尚未准备好。");
  }

  const maxWidth = 768;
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

  return captureCanvas.toDataURL("image/jpeg", 0.76);
}

function speak(text: string) {
  if (!speechEnabled || !("speechSynthesis" in window)) {
    return;
  }

  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "zh-CN";
  window.speechSynthesis.speak(utterance);
}

function startSpeechRecognition() {
  const SpeechRecognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;

  if (!SpeechRecognition) {
    setStatus("当前浏览器不支持语音识别");
    return;
  }

  const recognition = new SpeechRecognition();
  recognition.lang = "zh-CN";
  recognition.interimResults = false;
  recognition.continuous = false;

  recognition.onstart = () => setStatus("正在听你说话");
  recognition.onerror = () => setStatus("语音识别失败");
  recognition.onend = () => setStatus("语音识别结束");
  recognition.onresult = (event: BrowserSpeechRecognitionEvent) => {
    const transcript = event.results[0]?.[0]?.transcript?.trim() ?? "";
    questionInput!.value = transcript;
    if (transcript) {
      void sendQuestion();
    }
  };

  recognition.start();
}

async function sendQuestion() {
  const question = questionInput!.value.trim();
  if (!question) {
    setStatus("请先输入或说出问题");
    return;
  }

  try {
    setStatus("正在截图并请求 AI");
    sendButton!.disabled = true;
    const imageDataUrl = captureFrame();
    addMessage("user", question);

    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, imageDataUrl }),
    });

    if (!response.ok) {
      throw new Error(`请求失败：${response.status}`);
    }

    const data = (await response.json()) as ChatResponse;
    requestCount += 1;
    requestCountEl!.textContent = String(requestCount);
    addMessage("assistant", data.reply);
    speak(data.reply);
    setStatus("AI 已回复");
  } catch (error) {
    const message = error instanceof Error ? error.message : "未知错误";
    addMessage("assistant", `处理失败：${message}`);
    setStatus("处理失败");
  } finally {
    sendButton!.disabled = false;
  }
}

startCameraButton!.addEventListener("click", () => {
  void startCamera().catch((error) => {
    const message = error instanceof Error ? error.message : "摄像头启动失败";
    setStatus(message);
  });
});

listenButton!.addEventListener("click", startSpeechRecognition);
sendButton!.addEventListener("click", () => void sendQuestion());
speakToggleButton!.addEventListener("click", () => {
  speechEnabled = !speechEnabled;
  speakToggleButton!.textContent = `语音播报：${speechEnabled ? "开" : "关"}`;
  speakToggleButton!.setAttribute("aria-pressed", String(speechEnabled));
});

declare global {
  interface Window {
    SpeechRecognition?: BrowserSpeechRecognitionConstructor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
  }
}

export {};
