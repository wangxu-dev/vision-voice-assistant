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

type ChatErrorResponse = {
  error?: string;
};

type ConversationTurn = {
  role: "user" | "assistant";
  content: string;
};

type BrowserSpeechRecognitionEvent = {
  resultIndex: number;
  results: ArrayLike<
    ArrayLike<{ transcript: string }> & {
      isFinal: boolean;
    }
  >;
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

type CaptionPair = {
  id: number;
  question: string;
  answer?: string;
  targetAnswer?: string;
  leaving?: boolean;
  listening?: boolean;
};

type CloudAsrMessage = {
  type?: "ready" | "asr" | "done" | "closed" | "error";
  text?: string;
  isFinal?: boolean;
  message?: string;
  sampleRate?: number;
};

type CloudTtsMessage = {
  type?: "ready" | "response.done" | "session.finished" | "closed" | "error";
  message?: string;
  sampleRate?: number;
};

type SpeechSegment = {
  text: string;
  revealed: boolean;
};

const lensSurface = document.querySelector<HTMLDivElement>("#lensSurface");
const cameraPreview = document.querySelector<HTMLVideoElement>("#cameraPreview");
const captureCanvas = document.querySelector<HTMLCanvasElement>("#captureCanvas");
const micToggleButton = document.querySelector<HTMLButtonElement>("#micToggleButton");
const speakToggleButton = document.querySelector<HTMLButtonElement>("#speakToggleButton");
const captionStack = document.querySelector<HTMLDivElement>("#captionStack");
const messages = document.querySelector<HTMLDivElement>("#messages");
const connectionStatus = document.querySelector<HTMLDivElement>("#connectionStatus");

let mediaStream: MediaStream | null = null;
let micStream: MediaStream | null = null;
let currentRecognition: BrowserSpeechRecognition | null = null;
let cloudAsrSocket: WebSocket | null = null;
let micAudioContext: AudioContext | null = null;
let micAudioSource: MediaStreamAudioSourceNode | null = null;
let micProcessor: ScriptProcessorNode | null = null;
let cloudTtsSocket: WebSocket | null = null;
let ttsAudioContext: AudioContext | null = null;
let ttsPlaybackTime = 0;
let ttsOutputSampleRate: number | null = null;
let cloudTtsReady = false;
let cloudTtsActive = false;
let pendingCloudRevealSegments: SpeechSegment[] = [];
let usingCloudAsr = false;
let usingCloudTts = false;
let micEnabled = false;
let speechEnabled = true;
let cameraStarting = false;
let recognitionActive = false;
let awaitingModel = false;
let speakingActive = false;
let speechStreamOpen = false;
let lastRequestAt = 0;
let lastSubmittedTranscript = "";
let lastSubmittedAt = 0;
let inputDebounceTimer: number | null = null;
let restartTimer: number | null = null;
let cameraStopTimer: number | null = null;
let captionTypingTimer: number | null = null;
let conversationHistory: ConversationTurn[] = [];
let captionEntries: CaptionPair[] = [];
let captionId = 0;
let activeCaptionId: number | null = null;
let listeningCaptionId: number | null = null;
let lastInterimTranscript = "";
let lastInterimAt = 0;
let revealedAnswerText = "";
let speechSegments: SpeechSegment[] = [];

const requestCooldownMs = 1600;
const inputDebounceMs = 760;
const listenRestartDelayMs = 260;
const captionExitMs = 980;
const minSpeechSegmentLength = 10;
const duplicateTranscriptWindowMs = 5000;
const captionTypingIntervalMs = 24;
const captionTypingCharsPerTick = 2;
const interimCaptionThrottleMs = 120;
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
  captionStack,
  messages,
  connectionStatus,
];

if (requiredElements.some((element) => !element)) {
  throw new Error("页面结构不完整，无法启动应用。");
}

function setStatus(
  text: string,
  state: "idle" | "starting" | "live" | "listening" | "thinking" = "idle",
) {
  const iconName =
    state === "listening" ? "mic" : state === "thinking" || state === "starting" ? "loader-circle" : "circle";
  connectionStatus!.innerHTML = `<i data-lucide="${iconName}"></i><em></em>`;
  connectionStatus!.querySelector("em")!.textContent = text;
  createIcons({ icons: appIcons });
  lensSurface!.classList.toggle("is-starting", state === "starting");
  lensSurface!.classList.toggle("is-live", state !== "idle" && state !== "starting");
  lensSurface!.classList.toggle("is-listening", state === "listening");
  lensSurface!.classList.toggle("is-thinking", state === "thinking");
  lensSurface!.classList.toggle("is-speaking", text === "播报中");
}

function renderCaptions() {
  captionStack!.innerHTML = "";

  const visibleEntries = captionEntries
    .filter((entry) => entry.leaving || entry.id === activeCaptionId)
    .slice(-2);

  captionStack!.classList.toggle("is-empty", visibleEntries.length === 0);

  visibleEntries.forEach((entry, index, entries) => {
    const pair = document.createElement("div");
    pair.className = "caption-pair";
    pair.dataset.captionId = String(entry.id);
    pair.classList.toggle("is-current", entry.id === activeCaptionId && !entry.leaving);
    pair.classList.toggle("is-listening-draft", entry.listening ?? false);
    pair.classList.toggle("is-old", index < entries.length - 1 || entry.leaving);
    pair.classList.toggle("is-leaving", entry.leaving ?? false);

    if (entry.question) {
      const question = document.createElement("p");
      question.className = "caption-line question";
      question.textContent = entry.question;
      pair.append(question);
    }

    if (entry.answer !== undefined) {
      const answer = document.createElement("p");
      answer.className = "caption-line answer";
      answer.textContent = entry.answer;
      pair.append(answer);
    }

    captionStack!.append(pair);
  });
}

function exitCaptionPair(id: number) {
  const entry = captionEntries.find((item) => item.id === id);
  if (!entry || entry.leaving) {
    return;
  }

  entry.leaving = true;
  renderCaptions();

  window.setTimeout(() => {
    captionEntries = captionEntries.filter((item) => item.id !== id);
    renderCaptions();
  }, captionExitMs);
}

function pushCaptionQuestion(text: string) {
  const leavingIds = captionEntries
    .filter((entry) => !entry.leaving)
    .map((entry) => entry.id);
  const entry: CaptionPair = { id: captionId, question: text };
  captionId += 1;
  activeCaptionId = entry.id;
  captionEntries = [...captionEntries, entry].slice(-3);
  renderCaptions();
  leavingIds.forEach((id) => exitCaptionPair(id));
}

function updateListeningCaption(text: string) {
  const trimmedText = text.trim();
  if (!trimmedText || !isMeaningfulTranscript(trimmedText)) {
    return;
  }

  if (inputDebounceTimer) {
    window.clearTimeout(inputDebounceTimer);
    inputDebounceTimer = null;
  }

  const now = Date.now();
  const normalized = normalizeTranscript(trimmedText);
  if (normalized === lastInterimTranscript || now - lastInterimAt < interimCaptionThrottleMs) {
    return;
  }

  lastInterimTranscript = normalized;
  lastInterimAt = now;

  const current = captionEntries.find((entry) => entry.id === listeningCaptionId && !entry.leaving);
  if (current) {
    setCaptionQuestionText(current, trimmedText);
    return;
  }

  const entry: CaptionPair = { id: captionId, question: trimmedText, listening: true };
  captionId += 1;
  listeningCaptionId = entry.id;
  activeCaptionId = entry.id;
  captionEntries = [...captionEntries, entry].slice(-3);
  renderCaptions();
}

function commitCaptionQuestion(text: string) {
  const current = captionEntries.find((entry) => entry.id === listeningCaptionId && !entry.leaving);

  if (current) {
    current.listening = false;
    setCaptionQuestionText(current, text);
    activeCaptionId = current.id;
    listeningCaptionId = null;
    lastInterimTranscript = "";

    captionEntries
      .filter((entry) => entry.id !== current.id && !entry.leaving)
      .forEach((entry) => exitCaptionPair(entry.id));
    return;
  }

  listeningCaptionId = null;
  lastInterimTranscript = "";
  pushCaptionQuestion(text);
}

function pushCaptionAnswer(text: string) {
  const current = [...captionEntries].reverse().find((entry) => !entry.leaving && !entry.answer);

  if (current) {
    current.answer = text;
    current.targetAnswer = text;
    renderCaptions();
    return;
  }

  const entry: CaptionPair = { id: captionId, question: "", answer: text, targetAnswer: text };
  captionId += 1;
  activeCaptionId = entry.id;
  captionEntries = [...captionEntries, entry].slice(-3);
  renderCaptions();
}

function getCaptionAnswerElement(id: number) {
  return captionStack!.querySelector<HTMLParagraphElement>(`[data-caption-id="${id}"] .caption-line.answer`);
}

function getCaptionQuestionElement(id: number) {
  return captionStack!.querySelector<HTMLParagraphElement>(`[data-caption-id="${id}"] .caption-line.question`);
}

function syncCaptionPairClass(entry: CaptionPair) {
  const pairElement = captionStack!.querySelector<HTMLDivElement>(`[data-caption-id="${entry.id}"]`);
  if (!pairElement) {
    return;
  }

  pairElement.classList.toggle("is-current", entry.id === activeCaptionId && !entry.leaving);
  pairElement.classList.toggle("is-listening-draft", entry.listening ?? false);
  pairElement.classList.toggle("is-leaving", entry.leaving ?? false);
}

function setCaptionQuestionText(entry: CaptionPair, text: string) {
  entry.question = text;
  const questionElement = getCaptionQuestionElement(entry.id);

  if (questionElement) {
    questionElement.textContent = text;
    syncCaptionPairClass(entry);
    return;
  }

  renderCaptions();
}

function setCaptionAnswerText(entry: CaptionPair, text: string) {
  entry.answer = text;
  const answerElement = getCaptionAnswerElement(entry.id);

  if (answerElement) {
    answerElement.textContent = text;
    return;
  }

  renderCaptions();
}

function scheduleCaptionTyping() {
  if (captionTypingTimer) {
    return;
  }

  captionTypingTimer = window.setTimeout(() => {
    captionTypingTimer = null;
    stepCaptionTyping();
  }, captionTypingIntervalMs);
}

function stepCaptionTyping() {
  const current = captionEntries.find((entry) => entry.id === activeCaptionId && !entry.leaving);

  if (!current?.targetAnswer) {
    return;
  }

  const visibleAnswer = current.answer ?? "";

  if (visibleAnswer.length >= current.targetAnswer.length) {
    return;
  }

  const nextLength = Math.min(visibleAnswer.length + captionTypingCharsPerTick, current.targetAnswer.length);
  setCaptionAnswerText(current, current.targetAnswer.slice(0, nextLength));

  if ((current.answer ?? "").length < current.targetAnswer.length) {
    scheduleCaptionTyping();
  }
}

function updateCaptionAnswer(text: string) {
  const current = captionEntries.find((entry) => entry.id === activeCaptionId && !entry.leaving);

  if (current) {
    current.targetAnswer = text;

    if (current.answer === undefined) {
      current.answer = "";
      renderCaptions();
    }

    scheduleCaptionTyping();
    return;
  }

  const entry: CaptionPair = { id: captionId, question: "", answer: "", targetAnswer: text };
  captionId += 1;
  activeCaptionId = entry.id;
  captionEntries = [...captionEntries, entry].slice(-3);
  renderCaptions();
  scheduleCaptionTyping();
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

  if (cameraStopTimer) {
    window.clearTimeout(cameraStopTimer);
    cameraStopTimer = null;
  }

  if (captionTypingTimer) {
    window.clearTimeout(captionTypingTimer);
    captionTypingTimer = null;
  }
}

function stopSpeechPlayback() {
  cloudTtsSocket?.close(1000, "stop playback");
  cloudTtsSocket = null;
  cloudTtsReady = false;
  cloudTtsActive = false;
  pendingCloudRevealSegments = [];

  if (ttsAudioContext) {
    void ttsAudioContext.close();
    ttsAudioContext = null;
  }

  ttsPlaybackTime = 0;
  ttsOutputSampleRate = null;

  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  speechSegments = [];
  revealedAnswerText = "";
  speechStreamOpen = false;
  speakingActive = false;
}

function addMessage(role: "user" | "assistant", text: string) {
  if (role === "user") {
    commitCaptionQuestion(text);
  } else {
    pushCaptionAnswer(text);
  }

  appendMessage(role, text);
}

function appendMessage(role: "user" | "assistant", text: string) {
  const item = document.createElement("div");
  item.className = `message ${role}`;
  item.textContent = text;
  messages!.prepend(item);
}

async function startCamera() {
  if (cameraStopTimer) {
    window.clearTimeout(cameraStopTimer);
    cameraStopTimer = null;
  }

  setStatus("启动中", "starting");
  mediaStream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  });

  cameraPreview!.srcObject = mediaStream;
  await cameraPreview!.play();
  await new Promise((resolve) => window.requestAnimationFrame(resolve));
  setStatus("已就绪", "live");
}

function stopCamera() {
  clearTimers();
  stopRecognition();
  stopSpeechPlayback();
  micEnabled = false;
  captionEntries = [];
  activeCaptionId = null;
  listeningCaptionId = null;
  revealedAnswerText = "";
  renderCaptions();
  setStatus("待机", "idle");
  renderSensorButtons();

  const streamToStop = mediaStream;
  mediaStream = null;
  cameraStopTimer = window.setTimeout(() => {
    streamToStop?.getTracks().forEach((track) => track.stop());
    if (!mediaStream) {
      cameraPreview!.srcObject = null;
    }
    cameraStopTimer = null;
  }, 420);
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

  return captureCanvas.toDataURL("image/jpeg", 0.72);
}

function beginSpeechStream() {
  if (!speechEnabled) {
    return;
  }

  stopRecognition();
  stopSpeechPlayback();
  speakingActive = true;
  speechStreamOpen = true;
  setStatus("播报中", "live");

  cloudTtsSocket = createAppWebSocket("/ws/tts");
  cloudTtsSocket.binaryType = "arraybuffer";
  cloudTtsSocket.onmessage = (event) => {
    if (event.data instanceof ArrayBuffer) {
      revealPendingCloudSegment();
      playPcmAudio(event.data);
      return;
    }

    const message = parseClientJson<CloudTtsMessage>(event.data);
    if (message?.type === "ready") {
      usingCloudTts = true;
      cloudTtsReady = true;
      ensureTtsAudioContext(message.sampleRate);
      flushSpeechSegments();
      return;
    }

    if (message?.type === "error") {
      usingCloudTts = false;
      cloudTtsReady = false;
      playNextBrowserSpeechSegment();
    }
  };
  cloudTtsSocket.onerror = () => {
    usingCloudTts = false;
    cloudTtsReady = false;
    playNextBrowserSpeechSegment();
  };
}

function enqueueSpeechSegment(text: string) {
  if (!speechEnabled) {
    return;
  }

  const segment = text.trim();
  if (!segment) {
    return;
  }

  speechSegments.push({ text: segment, revealed: false });
  flushSpeechSegments();
}

function revealSpeechSegment(segment: SpeechSegment) {
  if (segment.revealed) {
    return;
  }

  segment.revealed = true;
  revealedAnswerText = `${revealedAnswerText}${segment.text}`;
  updateCaptionAnswer(revealedAnswerText);
}

function revealPendingCloudSegment() {
  const nextSegment = pendingCloudRevealSegments.shift();
  if (nextSegment) {
    revealSpeechSegment(nextSegment);
  }
}

function flushSpeechSegments() {
  if (!speechEnabled) {
    return;
  }

  if (cloudTtsSocket?.readyState === WebSocket.OPEN && cloudTtsReady) {
    while (speechSegments.length > 0) {
      const nextSegment = speechSegments.shift();
      if (nextSegment) {
        cloudTtsSocket.send(JSON.stringify({ type: "text", text: nextSegment.text }));
        pendingCloudRevealSegments.push(nextSegment);
      }
    }
    return;
  }

  if (!cloudTtsSocket || cloudTtsSocket.readyState === WebSocket.CLOSED) {
    playNextBrowserSpeechSegment();
  }
}

function playNextBrowserSpeechSegment() {
  if (!speechEnabled || !("speechSynthesis" in window)) {
    return;
  }

  if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
    return;
  }

  const nextSegment = speechSegments.shift();
  if (!nextSegment) {
    if (!speechStreamOpen) {
      speakingActive = false;
      setStatus("已就绪", "live");
      scheduleListening();
    }
    return;
  }

  speakingActive = true;
  setStatus("播报中", "live");
  const utterance = new SpeechSynthesisUtterance(nextSegment.text);
  utterance.lang = "zh-CN";
  utterance.rate = 1.06;
  utterance.pitch = 1;
  utterance.onstart = () => {
    speakingActive = true;
    setStatus("播报中", "live");
    revealSpeechSegment(nextSegment);
  };
  utterance.onend = () => {
    playNextBrowserSpeechSegment();
  };
  utterance.onerror = () => {
    playNextBrowserSpeechSegment();
  };
  window.speechSynthesis.speak(utterance);
}

function finishSpeechStream() {
  if (!speechEnabled) {
    speakingActive = false;
    setStatus("已就绪", "live");
    scheduleListening();
    return;
  }

  speechStreamOpen = false;
  flushSpeechSegments();

  if (cloudTtsSocket?.readyState === WebSocket.OPEN) {
    cloudTtsSocket.send(JSON.stringify({ type: "finish" }));
  }
}

function ensureTtsAudioContext(sampleRate?: number) {
  if (sampleRate && !ttsOutputSampleRate) {
    ttsOutputSampleRate = sampleRate;
  }

  if (ttsAudioContext) {
    return ttsAudioContext;
  }

  const options = ttsOutputSampleRate ? { sampleRate: ttsOutputSampleRate } : undefined;
  ttsAudioContext = new AudioContext(options);
  ttsPlaybackTime = ttsAudioContext.currentTime;
  return ttsAudioContext;
}

function playPcmAudio(buffer: ArrayBuffer) {
  const context = ensureTtsAudioContext();
  const input = new Int16Array(buffer);
  const audioBuffer = context.createBuffer(1, input.length, ttsOutputSampleRate ?? context.sampleRate);
  const channel = audioBuffer.getChannelData(0);

  for (let index = 0; index < input.length; index += 1) {
    channel[index] = Math.max(-1, Math.min(1, input[index] / 32768));
  }

  const source = context.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(context.destination);

  const startAt = Math.max(context.currentTime + 0.03, ttsPlaybackTime);
  source.start(startAt);
  ttsPlaybackTime = startAt + audioBuffer.duration;
  speakingActive = true;
  cloudTtsActive = true;
  setStatus("播报中", "live");

  source.onended = () => {
    if (!speechStreamOpen && context.currentTime >= ttsPlaybackTime - 0.05) {
      cloudTtsActive = false;
      speakingActive = false;
      setStatus("已就绪", "live");
      scheduleListening();
    }
  };
}

function takeSpeakableSegments(text: string, force = false) {
  const segments: string[] = [];
  let startIndex = 0;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const segment = text.slice(startIndex, index + 1).trim();
    const isSentenceBreak = "。！？!?；;".includes(char);
    const isSoftBreak = "，,、".includes(char) && segment.length >= 30;

    if ((isSentenceBreak || isSoftBreak) && segment.length >= minSpeechSegmentLength) {
      segments.push(segment);
      startIndex = index + 1;
    }
  }

  const rest = text.slice(startIndex);
  if (force && rest.trim()) {
    segments.push(rest.trim());
    return { segments, rest: "" };
  }

  return { segments, rest };
}

function stopRecognition() {
  cloudAsrSocket?.close(1000, "stop recognition");
  cloudAsrSocket = null;
  usingCloudAsr = false;
  stopMicCapture();
  currentRecognition?.abort();
  currentRecognition = null;
  recognitionActive = false;
}

function stopMicCapture() {
  micProcessor?.disconnect();
  micProcessor = null;
  micAudioSource?.disconnect();
  micAudioSource = null;

  if (micAudioContext) {
    void micAudioContext.close();
    micAudioContext = null;
  }

  micStream?.getTracks().forEach((track) => track.stop());
  micStream = null;
}

async function startMicCapture(socket: WebSocket, targetSampleRate?: number) {
  if (!targetSampleRate) {
    throw new Error("云端语音识别没有返回采样率。");
  }

  micStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
    video: false,
  });

  micAudioContext = new AudioContext();
  micAudioSource = micAudioContext.createMediaStreamSource(micStream);
  micProcessor = micAudioContext.createScriptProcessor(4096, 1, 1);

  micProcessor.onaudioprocess = (event) => {
    if (socket.readyState !== WebSocket.OPEN || awaitingModel || speakingActive) {
      return;
    }

    const input = event.inputBuffer.getChannelData(0);
    const pcm = downsampleToPcm16(input, micAudioContext!.sampleRate, targetSampleRate);
    if (pcm.byteLength > 0) {
      socket.send(pcm.buffer);
    }
  };

  micAudioSource.connect(micProcessor);
  micProcessor.connect(micAudioContext.destination);
}

function downsampleToPcm16(input: Float32Array, sourceSampleRate: number, targetSampleRate: number) {
  if (targetSampleRate >= sourceSampleRate) {
    return floatToPcm16(input);
  }

  const ratio = sourceSampleRate / targetSampleRate;
  const outputLength = Math.floor(input.length / ratio);
  const output = new Int16Array(outputLength);

  for (let outputIndex = 0; outputIndex < outputLength; outputIndex += 1) {
    const start = Math.floor(outputIndex * ratio);
    const end = Math.min(Math.floor((outputIndex + 1) * ratio), input.length);
    let sum = 0;

    for (let inputIndex = start; inputIndex < end; inputIndex += 1) {
      sum += input[inputIndex];
    }

    const sample = sum / Math.max(1, end - start);
    output[outputIndex] = clampPcm16(sample);
  }

  return output;
}

function floatToPcm16(input: Float32Array) {
  const output = new Int16Array(input.length);
  for (let index = 0; index < input.length; index += 1) {
    output[index] = clampPcm16(input[index]);
  }
  return output;
}

function clampPcm16(sample: number) {
  const clamped = Math.max(-1, Math.min(1, sample));
  return clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
}

function createAppWebSocket(path: string) {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return new WebSocket(`${protocol}//${window.location.host}${path}`);
}

function parseClientJson<T>(data: unknown) {
  if (typeof data !== "string") {
    return null;
  }

  try {
    return JSON.parse(data) as T;
  } catch {
    return null;
  }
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

function normalizeTranscript(transcript: string) {
  return transcript
    .replace(/[，。！？!?、,.;\s]/g, "")
    .trim();
}

function isMeaningfulTranscript(transcript: string) {
  const normalized = normalizeTranscript(transcript);

  if (normalized.length < 2) {
    return false;
  }

  return !["啊", "嗯", "额", "呃", "哦", "噢", "喂"].includes(normalized);
}

function submitRecognizedText(transcript: string) {
  const trimmedTranscript = transcript.trim();

  if (!trimmedTranscript || !isMeaningfulTranscript(trimmedTranscript)) {
    return;
  }

  if (inputDebounceTimer) {
    window.clearTimeout(inputDebounceTimer);
  }

  inputDebounceTimer = window.setTimeout(() => {
    inputDebounceTimer = null;
    const now = Date.now();
    const normalized = normalizeTranscript(trimmedTranscript);

    if (normalized === lastSubmittedTranscript && now - lastSubmittedAt < duplicateTranscriptWindowMs) {
      return;
    }

    lastSubmittedTranscript = normalized;
    lastSubmittedAt = now;
    void sendQuestion(trimmedTranscript);
  }, inputDebounceMs);
}

function startSpeechRecognition() {
  if (!micEnabled || recognitionActive || awaitingModel || speakingActive) {
    return;
  }

  startCloudSpeechRecognition().catch(() => {
    stopRecognition();
    startBrowserSpeechRecognition();
  });
}

async function startCloudSpeechRecognition() {
  if (!micEnabled || recognitionActive || awaitingModel || speakingActive) {
    return;
  }

  stopSpeechPlayback();
  recognitionActive = true;
  setStatus("连接麦克风", "listening");

  const socket = createAppWebSocket("/ws/asr");
  cloudAsrSocket = socket;
  socket.binaryType = "arraybuffer";

  await new Promise<void>((resolve, reject) => {
    let settled = false;

    socket.onmessage = (event) => {
      const message = parseClientJson<CloudAsrMessage>(event.data);
      if (!message) {
        return;
      }

      if (message.type === "ready") {
        usingCloudAsr = true;
        setStatus("聆听中", "listening");
        startMicCapture(socket, message.sampleRate)
          .then(() => {
            if (!settled) {
              settled = true;
              resolve();
            }
          })
          .catch((error) => {
            if (!settled) {
              settled = true;
              reject(error);
            }
          });
        return;
      }

      if (message.type === "asr" && message.text) {
        updateListeningCaption(message.text);
        if (message.isFinal) {
          submitRecognizedText(message.text);
        } else {
          setStatus("听着呢", "listening");
        }
        return;
      }

      if (message.type === "error") {
        if (!settled) {
          settled = true;
          reject(new Error(message.message ?? "云端语音识别不可用。"));
          return;
        }
        setStatus("语音识别异常", "live");
      }
    };

    socket.onerror = () => {
      if (!settled) {
        settled = true;
        reject(new Error("云端语音识别连接失败。"));
      }
    };

    socket.onclose = () => {
      stopMicCapture();
      recognitionActive = false;
      cloudAsrSocket = null;
      if (!awaitingModel && mediaStream) {
        setStatus("已就绪", "live");
        scheduleListening();
      }
    };
  });
}

function startBrowserSpeechRecognition() {
  if (!micEnabled || recognitionActive || awaitingModel || speakingActive) {
    return;
  }

  const SpeechRecognition =
    window.SpeechRecognition || window.webkitSpeechRecognition;

  if (!SpeechRecognition) {
    setStatus("不支持语音识别", "live");
    return;
  }

  usingCloudAsr = false;
  stopSpeechPlayback();

  const recognition = new SpeechRecognition();
  currentRecognition = recognition;
  recognition.lang = "zh-CN";
  recognition.interimResults = true;
  recognition.continuous = true;

  recognition.onstart = () => {
    recognitionActive = true;
    setStatus("聆听中", "listening");
  };
  recognition.onerror = () => {
    recognitionActive = false;
    currentRecognition = null;
    setStatus(micEnabled ? "已就绪" : "安静", mediaStream ? "live" : "idle");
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
    let finalTranscript = "";
    let interimTranscript = "";

    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const result = event.results[index];
      const transcript = result[0]?.transcript?.trim() ?? "";

      if (!transcript) {
        continue;
      }

      if (result.isFinal) {
        finalTranscript += transcript;
      } else {
        interimTranscript += transcript;
      }
    }

    if (interimTranscript) {
      updateListeningCaption(interimTranscript);
      setStatus("听着呢", "listening");
    }

    submitRecognizedText(finalTranscript);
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

    if (!response.ok) {
      const contentType = response.headers.get("Content-Type") ?? "";
      const data = contentType.includes("application/json")
        ? ((await response.json().catch(() => null)) as ChatErrorResponse | null)
        : null;
      const responseText = await response.text().catch(() => "");
      const message = (data?.error ?? responseText) || `请求失败：${response.status}`;
      throw new Error(message);
    }

    if (!response.body) {
      throw new Error("模型没有返回可读取的内容。");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let reply = "";
    let speechBuffer = "";

    if (speechEnabled) {
      beginSpeechStream();
    }

    while (true) {
      const { value, done } = await reader.read();
      const chunk = decoder.decode(value ?? new Uint8Array(), { stream: !done });

      if (chunk) {
        reply += chunk;
        speechBuffer += chunk;

        if (!speechEnabled) {
          updateCaptionAnswer(reply);
        }

        const result = takeSpeakableSegments(speechBuffer);
        speechBuffer = result.rest;
        result.segments.forEach((segment) => enqueueSpeechSegment(segment));
      }

      if (done) {
        break;
      }
    }

    const tail = decoder.decode();
    if (tail) {
      reply += tail;
      speechBuffer += tail;
      if (!speechEnabled) {
        updateCaptionAnswer(reply);
      }
    }

    const finalSegments = takeSpeakableSegments(speechBuffer, true);
    finalSegments.segments.forEach((segment) => enqueueSpeechSegment(segment));

    reply = reply.trim();
    if (!reply) {
      throw new Error("没有听清，我再看一眼。");
    }

    const newTurns: ConversationTurn[] = [
      { role: "user", content: question },
      { role: "assistant", content: reply },
    ];
    conversationHistory = [...conversationHistory, ...newTurns].slice(-8);
    appendMessage("assistant", reply);
    finishSpeechStream();
    setStatus(speakingActive ? "播报中" : "已回复", "live");
  } catch (error) {
    stopSpeechPlayback();
    const message = error instanceof Error ? error.message : "未知错误";
    addMessage("assistant", `处理失败：${message}`);
    setStatus("处理失败", "live");
  } finally {
    awaitingModel = false;
    scheduleListening();
  }
}

async function toggleCamera() {
  if (cameraStarting) {
    return;
  }

  if (mediaStream) {
    stopCamera();
    return;
  }

  cameraStarting = true;
  micEnabled = true;
  renderSensorButtons();

  try {
    await startCamera();
    startSpeechRecognition();
  } catch (error) {
    micEnabled = false;
    renderSensorButtons();
    setStatus("启动失败", "idle");
    throw error;
  } finally {
    cameraStarting = false;
  }
}

function toggleMicrophone() {
  if (!mediaStream) {
    setStatus("待机", "idle");
    return;
  }

  if (micEnabled && speakingActive) {
    stopSpeechPlayback();
    renderSensorButtons();
    setStatus("聆听中", "listening");
    startSpeechRecognition();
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
    setStatus("安静", "live");
    return;
  }

  startSpeechRecognition();
}

lensSurface!.addEventListener("click", () => {
  void toggleCamera().catch((error) => {
    const message = error instanceof Error ? error.message : "启动失败";
    setStatus(message, mediaStream ? "live" : "idle");
    renderSensorButtons();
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
