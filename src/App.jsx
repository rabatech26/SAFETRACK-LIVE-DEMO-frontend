import { useState, useRef, useEffect } from "react";
import "./App.css";

const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000";
const RECORDING_DURATION = 35000;

function App() {
  const [isListening, setIsListening] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);

  const [message, setMessage] = useState("Microphone is inactive.");
  const [systemStatus, setSystemStatus] = useState("NORMAL");
  const [alert, setAlert] = useState(null);

  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const shouldContinueRef = useRef(false);
  const recordingTimerRef = useRef(null);

  const audioContextRef = useRef(null);
  const previousRiskRef = useRef("NORMAL");

  // ==========================================
  // WARNING SOUND
  // ==========================================

  const playWarningSound = async (level = "CAUTION") => {
    try {
      const AudioContext =
        window.AudioContext || window.webkitAudioContext;

      if (!AudioContext) return;

      if (!audioContextRef.current) {
        audioContextRef.current = new AudioContext();
      }

      const context = audioContextRef.current;

      if (context.state === "suspended") {
        await context.resume();
      }

      const frequencies =
        level === "HIGH ATTENTION" || level === "SUSPICIOUS"
          ? [880, 660, 880]
          : [660, 660];

      frequencies.forEach((frequency, index) => {
        const oscillator = context.createOscillator();
        const gain = context.createGain();

        oscillator.type = "sine";
        oscillator.frequency.value = frequency;

        const startTime = context.currentTime + index * 0.22;

        gain.gain.setValueAtTime(0, startTime);
        gain.gain.linearRampToValueAtTime(0.25, startTime + 0.03);
        gain.gain.exponentialRampToValueAtTime(
          0.001,
          startTime + 0.17
        );

        oscillator.connect(gain);
        gain.connect(context.destination);

        oscillator.start(startTime);
        oscillator.stop(startTime + 0.18);
      });
    } catch (error) {
      console.error("WARNING SOUND ERROR:", error);
    }
  };

  // ==========================================
  // RISK STATUS HANDLING
  // ==========================================

  const updateRiskStatus = (analysis) => {
    const status = (
      analysis.system_status || "NORMAL"
    ).toUpperCase();

    setSystemStatus(status);

    const riskyStatuses = [
      "CAUTION",
      "HIGH ATTENTION",
      "SUSPICIOUS"
    ];

    const isRisky = riskyStatuses.includes(status);

    if (isRisky) {
      setAlert({
        status,
        message:
          analysis.alert ||
          "Potential security risk detected. Please verify this conversation."
      });

      // Play sound only when entering a new risk state
      if (previousRiskRef.current !== status) {
        playWarningSound(status);
      }
    } else {
      setAlert(null);
    }

    previousRiskRef.current = status;
  };

  // ==========================================
  // AUDIO UPLOAD + AI ANALYSIS
  // ==========================================

  const uploadAudio = async (audioBlob) => {
    if (!audioBlob || audioBlob.size < 1000) {
      console.log("Audio segment too small. Skipping.");
      return;
    }

    try {
      setIsProcessing(true);
      setMessage("AI is analyzing the conversation...");

      const formData = new FormData();

      formData.append(
        "audio",
        audioBlob,
        "conversation.webm"
      );

      const response = await fetch(
        `${API_URL}/upload-audio`,
        {
          method: "POST",
          body: formData
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.detail || "Audio processing failed"
        );
      }

      if (!result.success || !result.analysis) {
        throw new Error("Invalid analysis response");
      }

      // Transcript remains hidden from the user.
      // Backend still uses it for AI analysis.
      updateRiskStatus(result.analysis);

      console.log("SAFETRACK RISK ANALYSIS:", {
        status: result.analysis.system_status,
        alert: result.analysis.alert
      });

      setMessage("Protection is active. Monitoring conversation.");

    } catch (error) {
      console.error("AUDIO PROCESSING ERROR:", error);

      setSystemStatus("TRANSCRIPTION UNCERTAIN");
      setAlert(null);

      // Do not classify failed transcription as NORMAL.
      previousRiskRef.current = "TRANSCRIPTION UNCERTAIN";

      setMessage(
        "Unable to analyze audio. Please check the connection."
      );

    } finally {
      setIsProcessing(false);
    }
  };

  // ==========================================
  // RECORD NEXT AUDIO SEGMENT
  // ==========================================

  const startNextRecording = () => {
    if (
      !shouldContinueRef.current ||
      !streamRef.current
    ) {
      return;
    }

    try {
      const chunks = [];

      const mimeType = MediaRecorder.isTypeSupported(
        "audio/webm;codecs=opus"
      )
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : "";

      if (!mimeType) {
        throw new Error(
          "This browser does not support WebM audio recording."
        );
      }

      const recorder = new MediaRecorder(
        streamRef.current,
        { mimeType }
      );

      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      recorder.onstop = async () => {
        const audioBlob = new Blob(chunks, {
          type: recorder.mimeType || mimeType
        });

        console.log(
          "Audio segment captured:",
          audioBlob.size,
          "bytes"
        );

        if (!shouldContinueRef.current) {
          return;
        }

        await uploadAudio(audioBlob);

        if (shouldContinueRef.current) {
          startNextRecording();
        }
      };

      recorder.onerror = (event) => {
        console.error("RECORDER ERROR:", event.error);

        setMessage("Microphone recording error.");

        stopProtection();
      };

      recorder.start();

      console.log("Audio recording started.");

      recordingTimerRef.current = setTimeout(() => {
        if (recorder.state === "recording") {
          recorder.stop();
        }
      }, RECORDING_DURATION);

    } catch (error) {
      console.error("RECORDING ERROR:", error);

      setMessage(
        `Unable to start recording: ${error.message}`
      );

      stopProtection();
    }
  };

  // ==========================================
  // START PROTECTION
  // ==========================================

  const startProtection = async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error(
          "Browser microphone access is unavailable."
        );
      }

      // Unlock browser audio while the user clicks START.
      const AudioContext =
        window.AudioContext || window.webkitAudioContext;

      if (AudioContext) {
        if (!audioContextRef.current) {
          audioContextRef.current = new AudioContext();
        }

        if (audioContextRef.current.state === "suspended") {
          await audioContextRef.current.resume();
        }
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });

      streamRef.current = stream;
      shouldContinueRef.current = true;

      previousRiskRef.current = "NORMAL";

      setIsListening(true);
      setIsProcessing(false);
      setMessage("Protection is active. Listening...");

      setSystemStatus("NORMAL");
      setAlert(null);

      startNextRecording();

    } catch (error) {
      console.error("MICROPHONE ERROR:", error);

      setMessage(
        error.message ||
        "Microphone permission denied or unavailable."
      );

      setIsListening(false);
    }
  };

  // ==========================================
  // STOP PROTECTION
  // ==========================================

  const stopProtection = () => {
    shouldContinueRef.current = false;

    if (recordingTimerRef.current) {
      clearTimeout(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }

    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state === "recording"
    ) {
      mediaRecorderRef.current.stop();
    }

    if (streamRef.current) {
      streamRef.current
        .getTracks()
        .forEach((track) => track.stop());

      streamRef.current = null;
    }

    setIsListening(false);
    setIsProcessing(false);
    setMessage("Microphone is inactive.");
  };

  // ==========================================
  // CLEANUP
  // ==========================================

  useEffect(() => {
    return () => {
      shouldContinueRef.current = false;

      if (recordingTimerRef.current) {
        clearTimeout(recordingTimerRef.current);
      }

      if (
        mediaRecorderRef.current?.state === "recording"
      ) {
        mediaRecorderRef.current.stop();
      }

      if (streamRef.current) {
        streamRef.current
          .getTracks()
          .forEach((track) => track.stop());
      }

      if (audioContextRef.current) {
        audioContextRef.current.close();
      }
    };
  }, []);

  // ==========================================
  // STATUS CSS CLASS
  // ==========================================

  const getStatusClass = () => {
    switch (systemStatus) {
      case "NORMAL":
        return "status-normal";

      case "INFORMATION":
        return "status-information";

      case "CAUTION":
        return "status-caution";

      case "HIGH ATTENTION":
      case "SUSPICIOUS":
        return "status-danger";

      case "TRANSCRIPTION UNCERTAIN":
        return "status-uncertain";

      default:
        return "status-normal";
    }
  };

  // ==========================================
  // USER INTERFACE
  // ==========================================

  return (
    <div className="app">

      <header className="header">
        <h1>SAFETRACK</h1>
        <p>WAKALA GUARD</p>
        <span className="header-label">
          AI-POWERED SECURITY MONITORING
        </span>
      </header>

      <main>

        <h2>Live Conversation Protection</h2>

        <p className="subtitle">
          Intelligent monitoring for potential conversation risks.
        </p>

        <div className="monitor">

          <div className="monitor-heading">
            <span className="monitor-dot"></span>
            <h3>Security Monitoring</h3>
          </div>

          <p className="monitor-message">
            {message}
          </p>

          <div className={`status-card ${getStatusClass()}`}>

            <span className="status-label">
              CURRENT SECURITY STATUS
            </span>

            <h2>{systemStatus}</h2>

            <p>
              {systemStatus === "NORMAL"
                ? "No potential risk detected."
                : systemStatus === "INFORMATION"
                ? "Informational event detected."
                : systemStatus === "CAUTION"
                ? "Potentially suspicious activity detected."
                : systemStatus === "HIGH ATTENTION" ||
                  systemStatus === "SUSPICIOUS"
                ? "Warning: Please verify this conversation."
                : "Audio analysis could not be completed reliably."}
            </p>

          </div>

          {isProcessing && (
            <div className="processing">
              <span className="loader"></span>
              AI is analyzing audio...
            </div>
          )}

          <div className="control-area">

            {!isListening ? (
              <button
                className="start-button"
                onClick={startProtection}
              >
                START PROTECTION
              </button>
            ) : (
              <button
                className="stop-button"
                onClick={stopProtection}
              >
                STOP PROTECTION
              </button>
            )}

          </div>

          <div className="monitor-footer">
            <span>
              Microphone: {isListening ? "ACTIVE" : "INACTIVE"}
            </span>

            <span>
              AI Engine: {isProcessing ? "PROCESSING" : "READY"}
            </span>
          </div>

        </div>

        {alert && (
          <div className={`risk-alert ${getStatusClass()}`}>

            <h2>⚠ SECURITY WARNING</h2>

            <h3>{alert.status}</h3>

            <p>{alert.message}</p>

            <p className="alert-advice">
              Do not share OTP, PIN or sensitive financial information
              until the situation has been verified.
            </p>

            <button
              className="dismiss-button"
              onClick={() => setAlert(null)}
            >
              DISMISS ALERT
            </button>

          </div>
        )}

        <div className="privacy-note">
          <span>🔒</span>
          <p>
            Conversation transcription is processed by the AI engine
            and is not displayed on this dashboard.
          </p>
        </div>

      </main>

      <footer>
        SAFETRACK Technologies | Proof of Concept
      </footer>

    </div>
  );
}

export default App;