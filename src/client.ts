import {
  Camera,
  Circle,
  Image,
  LoaderCircle,
  Mic,
  MicOff,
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
  abort: () => void;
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
const micToggleButton = document.querySelector<HTMLButtonElement>("#micToggleButton");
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
let currentRecognition: BrowserSpeechRecognition | null = null;
let captureCount = 0;
let requestCount = 0;
let micEnabled = false;
let speechEnabled = true;
let recognitionActive = false;
let awaitingModel = false;
let speakingActive = false;
let lastRequestAt = 0;
let inputDebounceTimer: number | null = null;
let restartTimer: number | null = null;
let conversationHistory: ConversationTurn[] = [];

const requestCooldownMs = 2500;
const inputDebounceMs = 700;
const listenRestartDelayMs = 500;
const appIcons = {
  Camera,
  Circle,
  Image,
  LoaderCircle,
  Mic,
  MicOff,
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
  micToggleButton,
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

function renderSensorButtons() {
  micToggleButton!.innerHTML = `<i data-lucide="${micEnabled ? "mic" : "mic-off"}"></i>`;
  micToggleButton!.setAttribute("aria-pressed", String(micEnabled));
  micToggleButton!.setAttribute("aria-label", micEnabled ? "关闭麦克风" : "打开麦克风");

  speakToggleButton!.innerHTML = `<i data-lucide="${speechEnabled ? "volume-2" : "volume-x"}"></i>`;
  speakToggleButton!.setAttribute("aria-pressed", String(speechEnabled));
  speakToggleButton!.setAttribute("aria-label", speechEnabled ? "关闭语音播报" : "打开语音播报");
  createIcons({ icons: appIcons });
}

function clearTimers() {
  if (inputDebounceTimer) {
    window.clearTimeout(inputDebounceTimer);
    inputDebounceTimer = null;
  }

  if (restartTimer) {
    window.clearTimeout(restartTimer);
    restartTimer = null;
  }
}

function stopSpeechPlayback() {
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  speakingActive = false;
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

function stopCamera() {
  clearTimers();
  stopRecognition();
  stopSpeechPlayback();
  micEnabled = false;
  mediaStream?.getTracks().forEach((track) => track.stop());
  mediaStream = null;
  cameraPreview!.srcObject = null;
  questionText!.textContent = "";
  assistantText!.textContent = "";
  userLine!.classList.add("is-empty");
  assistantLine!.classList.add("is-empty");
  setStatus("待机", "idle");
  renderSensorButtons();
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
    scheduleListening();
    return;
  }

  stopRecognition();
  stopSpeechPlayback();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = "zh-CN";
  utterance.rate = 1;
  utterance.onstart = () => {
    speakingActive = true;
  };
  utterance.onend = () => {
    speakingActive = false;
    scheduleListening();
  };
  utterance.onerror = () => {
    speakingActive = false;
    scheduleListening();
  };
  window.speechSynthesis.speak(utterance);
}

function stopRecognition() {
  currentRecognition?.abort();
  currentRecognition = null;
  recognitionActive = false;
}

function scheduleListening() {
  if (!micEnabled || !mediaStream || awaitingModel || recognitionActive || speakingActive) {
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

function submitRecognizedText(transcript: string) {
  if (!transcript) {
    return;
  }

  questionText!.textContent = transcript;
  userLine!.classList.remove("is-empty");

  if (inputDebounceTimer) {
    window.clearTimeout(inputDebounceTimer);
  }

  inputDebounceTimer = window.setTimeout(() => {
    inputDebounceTimer = null;
    void sendQuestion(transcript);
  }, inputDebounceMs);
}

function startSpeechRecognition() {
  if (!micEnabled || recognitionActive || awaitingModel || speakingActive) {
    return;
  }

  const SpeechRecognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;

  if (!SpeechRecognition) {
    setStatus("不支持语音识别", "live");
    return;
  }

  stopSpeechPlayback();

  const recognition = new SpeechRecognition();
  currentRecognition = recognition;
  recognition.lang = "zh-CN";
  recognition.interimResults = false;
  recognition.continuous = false;

  recognition.onstart = () => {
    recognitionActive = true;
    setStatus("聆听中", "listening");
  };
  recognition.onerror = () => {
    recognitionActive = false;
    currentRecognition = null;
    setStatus("识别失败", mediaStream ? "live" : "idle");
    scheduleListening();
  };
  recognition.onend = () => {
    recognitionActive = false;
    currentRecognition = null;
    if (!awaitingModel && mediaStream) {
      setStatus("已就绪", "live");
      scheduleListening();
    }
  };
  recognition.onresult = (event: BrowserSpeechRecognitionEvent) => {
    const transcript = event.results[0]?.[0]?.transcript?.trim() ?? "";
    submitRecognizedText(transcript);
  };

  recognition.start();
}

async function sendQuestion(question: string) {
  if (!mediaStream || awaitingModel) {
    return;
  }

  const now = Date.now();
  if (now - lastRequestAt < requestCooldownMs) {
    setStatus("稍后再问", "live");
    return;
  }

  lastRequestAt = now;
  awaitingModel = true;
  stopRecognition();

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
      throw new Error("没有听清，我再看一眼。");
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

async function toggleCamera() {
  if (mediaStream) {
    stopCamera();
    return;
  }

  await startCamera();
}

function toggleMicrophone() {
  if (!mediaStream) {
    setStatus("先开摄像头", "idle");
    return;
  }

  micEnabled = !micEnabled;
  if (micEnabled) {
    stopSpeechPlayback();
  }
  renderSensorButtons();

  if (!micEnabled) {
    clearTimers();
    stopRecognition();
    setStatus("麦克风关闭", "live");
    return;
  }

  startSpeechRecognition();
}

lensSurface!.addEventListener("click", () => {
  void toggleCamera().catch((error) => {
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

micToggleButton!.addEventListener("click", (event) => {
  event.stopPropagation();
  toggleMicrophone();
});

speakToggleButton!.addEventListener("click", (event) => {
  event.stopPropagation();
  speechEnabled = !speechEnabled;
  if (!speechEnabled) {
    stopSpeechPlayback();
  }
  renderSensorButtons();
});

renderSensorButtons();

declare global {
  interface Window {
    SpeechRecognition?: BrowserSpeechRecognitionConstructor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
  }
}

export {};
