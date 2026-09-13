import { Camera, Circle, LoaderCircle, Mic, MicOff, Volume2, VolumeX, createIcons } from "lucide";

type OmniMessage = {
  type?: string;
  message?: string;
  delta?: string;
  transcript?: string;
  text?: string;
  stash?: string;
  inputSampleRate?: number;
  outputSampleRate?: number;
  name?: string;
  status?: string;
};

const lensSurface = requireElement<HTMLDivElement>("#lensSurface");
const cameraPreview = requireElement<HTMLVideoElement>("#cameraPreview");
const captureCanvas = requireElement<HTMLCanvasElement>("#captureCanvas");
const micToggleButton = requireElement<HTMLButtonElement>("#micToggleButton");
const speakToggleButton = requireElement<HTMLButtonElement>("#speakToggleButton");
const captionStack = requireElement<HTMLDivElement>("#captionStack");
const messages = requireElement<HTMLDivElement>("#messages");
const connectionStatus = requireElement<HTMLDivElement>("#connectionStatus");

const icons = { Camera, Circle, LoaderCircle, Mic, MicOff, Volume2, VolumeX };
const videoFrameIntervalMs = 1000;

let socket: WebSocket | null = null;
let cameraStream: MediaStream | null = null;
let micStream: MediaStream | null = null;
let micContext: AudioContext | null = null;
let micSource: MediaStreamAudioSourceNode | null = null;
let micProcessor: ScriptProcessorNode | null = null;
let micSilentSink: GainNode | null = null;
let outputContext: AudioContext | null = null;
let nextOutputTime = 0;
let frameTimer: number | null = null;
let sessionActive = false;
let sessionReady = false;
let micEnabled = false;
let speakerEnabled = true;
let inputSampleRate = 16000;
let outputSampleRate = 24000;
let currentUserText = "";
let currentAssistantText = "";
let activeResponseId = "";
let captionPairElement: HTMLDivElement | null = null;
let userCaptionElement: HTMLParagraphElement | null = null;
let assistantCaptionElement: HTMLParagraphElement | null = null;

createIcons({ icons });
renderControls();
renderCaptions();
setStatus("待机", "idle");

lensSurface.addEventListener("click", () => {
  void (sessionActive ? stopSession() : startSession());
});

lensSurface.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    void (sessionActive ? stopSession() : startSession());
  }
});

micToggleButton.addEventListener("click", (event) => {
  event.stopPropagation();
  void toggleMic();
});

speakToggleButton.addEventListener("click", (event) => {
  event.stopPropagation();
  speakerEnabled = !speakerEnabled;
  if (!speakerEnabled) {
    resetPlayback();
  }
  renderControls();
});

async function startSession() {
  if (sessionActive) return;

  sessionActive = true;
  micEnabled = true;
  currentUserText = "";
  currentAssistantText = "";
  activeResponseId = "";
  renderControls();
  renderCaptions();
  setStatus("启动中", "starting");

  await unlockOutputAudio();
  await startCameraIfAvailable();
  connectOmni();
}

async function stopSession() {
  sessionActive = false;
  sessionReady = false;
  micEnabled = false;
  socket?.close(1000, "client stop");
  socket = null;
  stopMic();
  stopCamera();
  stopFrameLoop();
  resetPlayback();
  currentUserText = "";
  currentAssistantText = "";
  activeResponseId = "";
  renderControls();
  renderCaptions();
  setStatus("待机", "idle");
}

async function toggleMic() {
  if (!sessionActive) return;

  micEnabled = !micEnabled;
  renderControls();

  if (micEnabled) {
    await startMic();
    setStatus("聆听中", "listening");
    return;
  }

  stopMic();
  setStatus("麦克风关闭", "live");
}

function connectOmni() {
  const ws = createAppWebSocket("/ws/omni");
  socket = ws;

  ws.onopen = () => setStatus("连接中", "starting");
  ws.onerror = () => setStatus("连接失败", "live");
  ws.onclose = () => {
    sessionReady = false;
    stopMic();
    stopFrameLoop();
    if (socket === ws) socket = null;
    if (sessionActive) setStatus("连接已断开", "live");
  };
  ws.onmessage = (event) => {
    const message = parseJson<OmniMessage>(event.data);
    if (message) handleOmniMessage(message);
  };
}

function handleOmniMessage(message: OmniMessage) {
  switch (message.type) {
    case "ready":
      sessionReady = true;
      inputSampleRate = message.inputSampleRate ?? inputSampleRate;
      outputSampleRate = message.outputSampleRate ?? outputSampleRate;
      void startMic().catch(() => {
        micEnabled = false;
        renderControls();
        setStatus("麦克风不可用", "live");
      });
      startFrameLoop();
      setStatus("聆听中", "listening");
      return;

    case "input_audio_buffer.speech_started":
      // 不控制百炼轮次，只清掉本地还没播完的旧声音，避免和用户说话叠在一起。
      resetPlayback();
      setStatus("听着呢", "listening");
      return;

    case "conversation.item.input_audio_transcription.delta": {
      const preview = `${message.text ?? ""}${message.stash ?? ""}`.trim() || message.transcript?.trim() || "";
      if (preview) {
        currentUserText = preview;
        renderCaptions();
      }
      return;
    }

    case "conversation.item.input_audio_transcription.completed":
      if (message.transcript?.trim()) {
        currentUserText = message.transcript.trim();
        currentAssistantText = "";
        renderCaptions();
        appendMessage("user", currentUserText);
      }
      return;

    case "response.created":
      currentAssistantText = "";
      setStatus("思考中", "thinking");
      return;

    case "response.audio_transcript.delta":
    case "response.text.delta":
      if (message.delta) {
        currentAssistantText += message.delta;
        renderCaptions();
      }
      return;

    case "response.audio_transcript.done":
    case "response.text.done":
      if (message.transcript) currentAssistantText = message.transcript;
      renderCaptions();
      if (currentAssistantText.trim() && currentAssistantText !== activeResponseId) {
        activeResponseId = currentAssistantText;
        appendMessage("assistant", currentAssistantText.trim());
      }
      return;

    case "response.audio.delta":
      if (message.delta) playPcm16(decodeBase64(message.delta));
      return;

    case "response.done":
      setStatus(micEnabled ? "聆听中" : "已就绪", micEnabled ? "listening" : "live");
      return;

    case "tool":
      if (message.status === "running" && message.name) setStatus(`工具 ${message.name}`, "thinking");
      return;

    case "error":
      setStatus(message.message ?? "会话异常", "live");
      return;
  }
}

async function startCameraIfAvailable() {
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    cameraPreview.srcObject = cameraStream;
    await cameraPreview.play();
  } catch {
    cameraStream = null;
  }
}

function stopCamera() {
  cameraStream?.getTracks().forEach((track) => track.stop());
  cameraStream = null;
  cameraPreview.srcObject = null;
}

function startFrameLoop() {
  stopFrameLoop();
  frameTimer = window.setInterval(() => {
    if (!sessionReady || socket?.readyState !== WebSocket.OPEN || !cameraStream) return;
    const image = captureJpegFrame();
    if (image) socket.send(JSON.stringify({ type: "image", image }));
  }, videoFrameIntervalMs);
}

function stopFrameLoop() {
  if (frameTimer) window.clearInterval(frameTimer);
  frameTimer = null;
}

function captureJpegFrame() {
  if (!cameraPreview.videoWidth) return null;

  const maxWidth = 640;
  const ratio = Math.min(1, maxWidth / cameraPreview.videoWidth);
  captureCanvas.width = Math.round(cameraPreview.videoWidth * ratio);
  captureCanvas.height = Math.round(cameraPreview.videoHeight * ratio);
  const context = captureCanvas.getContext("2d");
  if (!context) return null;

  context.drawImage(cameraPreview, 0, 0, captureCanvas.width, captureCanvas.height);
  const dataUrl = captureCanvas.toDataURL("image/jpeg", 0.72);
  return dataUrl.slice(dataUrl.indexOf("base64,") + "base64,".length);
}

async function startMic() {
  if (!micEnabled || !sessionReady || socket?.readyState !== WebSocket.OPEN) return;

  stopMic();
  micStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      channelCount: 1,
    },
    video: false,
  });

  micContext = new AudioContext();
  if (micContext.state === "suspended") await micContext.resume();

  micSource = micContext.createMediaStreamSource(micStream);
  micProcessor = micContext.createScriptProcessor(4096, 1, 1);
  micSilentSink = micContext.createGain();
  micSilentSink.gain.value = 0;

  const ws = socket;
  micProcessor.onaudioprocess = (event) => {
    if (!micEnabled || ws.readyState !== WebSocket.OPEN) return;
    const pcm = toPcm16(event.inputBuffer.getChannelData(0), micContext!.sampleRate, inputSampleRate);
    ws.send(pcm.buffer);
  };

  micSource.connect(micProcessor);
  micProcessor.connect(micSilentSink);
  micSilentSink.connect(micContext.destination);
}

function stopMic() {
  micProcessor?.disconnect();
  micSilentSink?.disconnect();
  micSource?.disconnect();
  micProcessor = null;
  micSilentSink = null;
  micSource = null;
  if (micContext) void micContext.close();
  micContext = null;
  micStream?.getTracks().forEach((track) => track.stop());
  micStream = null;
}

async function unlockOutputAudio() {
  outputContext ??= new AudioContext();
  if (outputContext.state === "suspended") await outputContext.resume();
  nextOutputTime = outputContext.currentTime;
}

function resetPlayback() {
  if (outputContext) void outputContext.close();
  outputContext = null;
  nextOutputTime = 0;
}

function playPcm16(buffer: ArrayBuffer) {
  if (!speakerEnabled) return;

  outputContext ??= new AudioContext();
  if (outputContext.state === "suspended") void outputContext.resume();

  const samples = new Int16Array(buffer);
  if (!samples.length) return;

  const audioBuffer = outputContext.createBuffer(1, samples.length, outputSampleRate);
  const channel = audioBuffer.getChannelData(0);
  for (let index = 0; index < samples.length; index += 1) {
    channel[index] = Math.max(-1, Math.min(1, samples[index] / 32768));
  }

  const source = outputContext.createBufferSource();
  source.buffer = audioBuffer;
  source.connect(outputContext.destination);

  const startAt = Math.max(outputContext.currentTime + 0.02, nextOutputTime);
  source.start(startAt);
  nextOutputTime = startAt + audioBuffer.duration;
  setStatus("播报中", "live");
}

function toPcm16(input: Float32Array, sourceRate: number, targetRate: number) {
  if (sourceRate === targetRate) return floatToPcm16(input);

  const ratio = sourceRate / targetRate;
  const length = Math.floor(input.length / ratio);
  const output = new Int16Array(length);

  for (let out = 0; out < length; out += 1) {
    const start = Math.floor(out * ratio);
    const end = Math.min(Math.floor((out + 1) * ratio), input.length);
    let sum = 0;
    for (let index = start; index < end; index += 1) sum += input[index];
    output[out] = clampPcm16(sum / Math.max(1, end - start));
  }

  return output;
}

function floatToPcm16(input: Float32Array) {
  const output = new Int16Array(input.length);
  for (let index = 0; index < input.length; index += 1) output[index] = clampPcm16(input[index]);
  return output;
}

function clampPcm16(value: number) {
  const sample = Math.max(-1, Math.min(1, value));
  return sample < 0 ? sample * 0x8000 : sample * 0x7fff;
}

function decodeBase64(base64: string) {
  const binary = atob(base64);
  const length = binary.length - (binary.length % 2);
  const bytes = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

function renderCaptions() {
  captionStack.classList.toggle("is-empty", !currentUserText && !currentAssistantText);

  if (!captionPairElement) {
    captionPairElement = document.createElement("div");
    captionPairElement.className = "caption-pair is-current";
    captionStack.append(captionPairElement);
  }

  if (!userCaptionElement) {
    userCaptionElement = document.createElement("p");
    userCaptionElement.className = "caption-line question";
    captionPairElement.append(userCaptionElement);
  }

  if (!assistantCaptionElement) {
    assistantCaptionElement = document.createElement("p");
    assistantCaptionElement.className = "caption-line answer";
    captionPairElement.append(assistantCaptionElement);
  }

  userCaptionElement.hidden = !currentUserText;
  assistantCaptionElement.hidden = !currentAssistantText;

  if (userCaptionElement.textContent !== currentUserText) {
    userCaptionElement.textContent = currentUserText;
  }

  if (assistantCaptionElement.textContent !== currentAssistantText) {
    assistantCaptionElement.textContent = currentAssistantText;
  }
}

function appendMessage(role: "user" | "assistant", text: string) {
  const item = document.createElement("div");
  item.className = `message ${role}`;
  item.textContent = text;
  messages.prepend(item);
}

function renderControls() {
  micToggleButton.innerHTML = `<i data-lucide="${micEnabled ? "mic" : "mic-off"}"></i>`;
  micToggleButton.setAttribute("aria-pressed", String(micEnabled));
  micToggleButton.setAttribute("aria-label", micEnabled ? "关闭麦克风" : "打开麦克风");

  speakToggleButton.innerHTML = `<i data-lucide="${speakerEnabled ? "volume-2" : "volume-x"}"></i>`;
  speakToggleButton.setAttribute("aria-pressed", String(speakerEnabled));
  speakToggleButton.setAttribute("aria-label", speakerEnabled ? "关闭语音播报" : "打开语音播报");
  createIcons({ icons });
}

function setStatus(text: string, state: "idle" | "starting" | "live" | "listening" | "thinking") {
  const iconName = state === "listening" ? "mic" : state === "thinking" || state === "starting" ? "loader-circle" : "circle";
  connectionStatus.innerHTML = `<i data-lucide="${iconName}"></i><em></em>`;
  connectionStatus.querySelector("em")!.textContent = text;
  createIcons({ icons });
  lensSurface.classList.toggle("is-starting", state === "starting");
  lensSurface.classList.toggle("is-live", state !== "idle" && state !== "starting");
  lensSurface.classList.toggle("is-listening", state === "listening");
  lensSurface.classList.toggle("is-thinking", state === "thinking");
  lensSurface.classList.toggle("is-speaking", text === "播报中");
}

function createAppWebSocket(path: string) {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return new WebSocket(`${protocol}//${window.location.host}${path}`);
}

function parseJson<T>(data: unknown) {
  if (typeof data !== "string") return null;
  try {
    return JSON.parse(data) as T;
  } catch {
    return null;
  }
}

function requireElement<T extends Element>(selector: string) {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`缺少页面元素：${selector}`);
  return element;
}
