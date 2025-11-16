// DOM Elements
const transcribeLangSelector = document.getElementById('transcribeLangSelector');
const translateLangSelector = document.getElementById('translateLangSelector');
const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const sourceBox = document.getElementById('sourceBox');
const targetBox = document.getElementById('targetBox');
const statusBox = document.getElementById('statusBox');

// WebSocket and Audio
let ws;
let audioContext;
let audioWorkletNode;
let mediaStreamSource;
let userMediaStream;
let isTranscribing = false;

// NEW: Audio playback queue
let audioQueue = [];
let isPlayingAudio = false;

const TARGET_SAMPLE_RATE = 16000;

startBtn.onclick = startTranscription;
stopBtn.onclick = stopTranscription;

function logStatus(message) {
    console.log(message);
    statusBox.textContent = message;
}

async function startTranscription() {
    if (isTranscribing) return;
    isTranscribing = true;
    logStatus("Starting transcription...");

    startBtn.disabled = true;
    stopBtn.disabled = false;
    transcribeLangSelector.disabled = true;
    translateLangSelector.disabled = true;
    sourceBox.innerHTML = '';
    targetBox.innerHTML = '';
    
    // NEW: Clear audio queue
    audioQueue = [];
    isPlayingAudio = false;

    const sourceLangCode = transcribeLangSelector.value;
    const targetLangCode = translateLangSelector.value;
    const wsUrl = `ws://localhost:8000/ws/transcribe/${sourceLangCode}/${targetLangCode}`;

    try {
        logStatus("Connecting to server...");
        ws = new WebSocket(wsUrl);

        ws.onopen = () => {
            logStatus("Connected. Initializing audio...");
            startAudioCapture();
        };

        ws.onmessage = (event) => {
            try {
                const data = JSON.parse(event.data);
                
                // Display transcription
                if (data.source) {
                    sourceBox.innerHTML += data.source + "\n";
                    sourceBox.scrollTop = sourceBox.scrollHeight;
                }
                
                // Display translation
                if (data.target) {
                    targetBox.innerHTML += data.target + "\n";
                    targetBox.scrollTop = targetBox.scrollHeight;
                }
                
                // NEW: Handle audio playback
                if (data.audio) {
                    console.log("Received audio data");
                    audioQueue.push(data.audio);
                    if (!isPlayingAudio) {
                        playNextAudio();
                    }
                }
                
            } catch (e) {
                console.error("Error parsing message:", e);
            }
        };

        ws.onclose = (event) => {
            logStatus("Connection closed. Press 'Start' to begin.");
            stopTranscription(false);
        };

        ws.onerror = (err) => {
            logStatus("Error: Could not connect to server.");
            stopTranscription(false);
        };

    } catch (err) {
        logStatus("Error: Failed to create WebSocket.");
        isTranscribing = false;
        updateUIAfterStop();
    }
}

// NEW: Function to play audio from queue
function playNextAudio() {
    if (audioQueue.length === 0) {
        isPlayingAudio = false;
        return;
    }

    isPlayingAudio = true;
    const base64Audio = audioQueue.shift();

    try {
        // Decode base64 to binary
        const binaryString = atob(base64Audio);
        const len = binaryString.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }

        // Create blob and play
        const audioBlob = new Blob([bytes], { type: 'audio/mpeg' });
        const audioUrl = URL.createObjectURL(audioBlob);
        const audio = new Audio(audioUrl);

        audio.onended = () => {
            URL.revokeObjectURL(audioUrl);
            playNextAudio(); // Play next in queue
        };

        audio.onerror = (e) => {
            console.error("Error playing audio:", e);
            URL.revokeObjectURL(audioUrl);
            playNextAudio(); // Try next
        };

        audio.play().catch(e => {
            console.error("Play failed:", e);
            playNextAudio();
        });

    } catch (e) {
        console.error("Error decoding audio:", e);
        playNextAudio();
    }
}

async function startAudioCapture() {
    try {
        logStatus("Requesting microphone permission...");
        userMediaStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        
        logStatus("Audio permission granted. Setting up audio processor...");
        audioContext = new (window.AudioContext || window.webkitAudioContext)();
        
        logStatus("Loading audio processor module...");
        await audioContext.audioWorklet.addModule('audio-processor.js');
        logStatus("Audio processor module loaded.");

        audioWorkletNode = new AudioWorkletNode(audioContext, 'audio-processor', {
            processorOptions: {
                outputSampleRate: TARGET_SAMPLE_RATE,
                inputSampleRate: audioContext.sampleRate
            }
        });

        mediaStreamSource = audioContext.createMediaStreamSource(userMediaStream);
        mediaStreamSource.connect(audioWorkletNode);

        audioWorkletNode.port.onmessage = (event) => {
            if (ws && ws.readyState === WebSocket.OPEN) {
                ws.send(event.data);
            }
        };
        
        logStatus("Listening... Speak now.");

    } catch (err) {
        console.error('Error getting audio stream:', err);
        if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
            logStatus('Error: Microphone permission denied.');
        } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
            logStatus('Error: No microphone found.');
        } else {
            logStatus(`Error: ${err.message}`);
        }
        stopTranscription();
    }
}

function stopTranscription(closeWs = true) {
    if (!isTranscribing) return;
    isTranscribing = false;
    console.log("Stopping transcription...");

    if (closeWs && ws && ws.readyState === WebSocket.OPEN) {
        ws.close(1000, "Client initiated stop");
    }
    ws = null;

    if (audioWorkletNode) {
        audioWorkletNode.port.onmessage = null;
        audioWorkletNode.disconnect();
        audioWorkletNode = null;
    }
    
    if (mediaStreamSource) {
        mediaStreamSource.disconnect();
        mediaStreamSource = null;
    }

    if (userMediaStream) {
        userMediaStream.getTracks().forEach(track => track.stop());
        userMediaStream = null;
    }

    if (audioContext) {
        audioContext.close().catch(e => console.error("Error closing AudioContext:", e));
        audioContext = null;
    }

    updateUIAfterStop();
}

function updateUIAfterStop() {
    startBtn.disabled = false;
    stopBtn.disabled = true;
    transcribeLangSelector.disabled = false;
    translateLangSelector.disabled = false;
    
    if (!statusBox.textContent.startsWith('Error:')) {
         logStatus("Press 'Start' to begin...");
    }
}