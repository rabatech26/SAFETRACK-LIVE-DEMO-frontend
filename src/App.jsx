import { useState, useRef, useEffect } from "react";
import "./App.css";

const API_URL = import.meta.env.VITE_API_URL || "http://127.0.0.1:8000";
const ANALYSIS_INTERVAL = 90 * 1000;

function App() {
  const [isListening, setIsListening] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);

  const [message, setMessage] = useState("Microphone is inactive.");
  const [systemStatus, setSystemStatus] = useState("NORMAL");
  const [alert, setAlert] = useState(null);

  const shouldContinueRef = useRef(false);

  const recognitionRef = useRef(null);
  const transcriptBufferRef = useRef("");
  const analysisQueueRef = useRef([]);
  const isAnalyzingRef = useRef(false);

  const intervalRef = useRef(null);
  const restartTimerRef = useRef(null);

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
  // TEXT ANALYSIS QUEUE
  // ==========================================

  const processTranscriptQueue = async () => {
    if (isAnalyzingRef.current) return;

    isAnalyzingRef.current = true;
    setIsProcessing(true);

    try {
      while (analysisQueueRef.current.length > 0) {
        const transcript = analysisQueueRef.current.shift();

        if (!transcript || !transcript.trim()) continue;

        console.log(
          "SAFETRACK: Sending 90-second transcript for analysis."
        );

        try {
          const response = await fetch(`${API_URL}/analyze-text`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              conversation: transcript
            })
          });

          const result = await response.json();

          if (!response.ok) {
            throw new Error(
              result.detail || "Text analysis failed"
            );
          }

          if (!result.success || !result.system_status) {
            throw new Error("Invalid text analysis response");
          }

          // /analyze-text returns analysis fields directly.
          updateRiskStatus(result);

          console.log("SAFETRACK TEXT ANALYSIS:", {
            status: result.system_status,
            prediction: result.ml_prediction,
            contextualRisk: result.contextual_risk,
            alert: result.alert
          });

          if (shouldContinueRef.current) {
            setMessage(
              "Analysis complete. Monitoring conversation."
            );
          }

        } catch (error) {
          console.error("TEXT ANALYSIS ERROR:", error);

          setSystemStatus("TRANSCRIPTION UNCERTAIN");
          setAlert(null);

          previousRiskRef.current = "TRANSCRIPTION UNCERTAIN";

          if (shouldContinueRef.current) {
            setMessage(
              "Text analysis failed. Monitoring continues."
            );
          }
        }
      }
    } finally {
      isAnalyzingRef.current = false;
      setIsProcessing(false);

      // Handle anything queued while the previous request was running.
      if (analysisQueueRef.current.length > 0) {
        processTranscriptQueue();
      } else if (shouldContinueRef.current) {
        setMessage("Protection is active. Listening...");
      }
    }
  };

  // ==========================================
  // SUBMIT ONE TRANSCRIPT WINDOW
  // ==========================================

  const submitTranscriptWindow = () => {
    const transcript = transcriptBufferRef.current.trim();

    // Clear the current window before processing.
    transcriptBufferRef.current = "";

    if (!transcript) {
      console.log(
        "SAFETRACK: No recognized speech in this 90-second window."
      );
      return;
    }

    console.log(
      "SAFETRACK: 90-second transcript collected:",
      transcript.length,
      "characters"
    );

    analysisQueueRef.current.push(transcript);

    processTranscriptQueue();
  };

  // ==========================================
  // WEB SPEECH API
  // ==========================================

  const startSpeechRecognition = () => {
    if (
      !shouldContinueRef.current ||
      !recognitionRef.current
    ) {
      return;
    }

    try {
      recognitionRef.current.start();
    } catch (error) {
      console.warn(
        "Speech recognition restart scheduled:",
        error.message
      );

      if (shouldContinueRef.current) {
        clearTimeout(restartTimerRef.current);

        restartTimerRef.current = setTimeout(() => {
          startSpeechRecognition();
        }, 1000);
      }
    }
  };

  // ==========================================
  // START PROTECTION
  // ==========================================

  const startProtection = async () => {
    try {
      const SpeechRecognition =
        window.SpeechRecognition ||
        window.webkitSpeechRecognition;

      if (!SpeechRecognition) {
        throw new Error(
          "Web Speech API is not supported by this browser."
        );
      }

      if (shouldContinueRef.current) return;

      // Unlock warning sound audio.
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

      // Create a fresh recognition instance.
      const recognition = new SpeechRecognition();

      recognition.lang = "sw-TZ";
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        console.log("SAFETRACK: Speech recognition started.");
        setMessage("Protection is active. Listening...");
      };

      recognition.onresult = (event) => {
        // Only append final results, never interim fragments.
        for (
          let index = event.resultIndex;
          index < event.results.length;
          index++
        ) {
          const speechResult = event.results[index];

          if (speechResult.isFinal) {
            const recognizedText =
              speechResult[0].transcript.trim();

            if (
              recognizedText &&
              shouldContinueRef.current
            ) {
              transcriptBufferRef.current +=
                recognizedText + " ";

              console.log(
                "SAFETRACK FINAL SPEECH:",
                recognizedText
              );
            }
          }
        }
      };

      recognition.onerror = (event) => {
        console.error(
          "SPEECH RECOGNITION ERROR:",
          event.error
        );

        if (
          event.error === "not-allowed" ||
          event.error === "service-not-allowed" ||
          event.error === "audio-capture"
        ) {
          setMessage(
            `Speech recognition error: ${event.error}`
          );

          stopProtection();
        }
      };

      recognition.onend = () => {
        console.log("SAFETRACK: Speech recognition ended.");

        // Some browsers stop recognition automatically.
        // Restart it while monitoring remains active.
        if (shouldContinueRef.current) {
          clearTimeout(restartTimerRef.current);

          restartTimerRef.current = setTimeout(() => {
            startSpeechRecognition();
          }, 700);
        }
      };

      recognitionRef.current = recognition;

      shouldContinueRef.current = true;

      transcriptBufferRef.current = "";
      analysisQueueRef.current = [];

      previousRiskRef.current = "NORMAL";

      setIsListening(true);
      setIsProcessing(false);

      setSystemStatus("NORMAL");
      setAlert(null);

      setMessage("Starting speech recognition...");

      // Start recognition.
      startSpeechRecognition();

      // Analyze one accumulated transcript every 90 seconds.
      intervalRef.current = setInterval(() => {
        if (shouldContinueRef.current) {
          submitTranscriptWindow();
        }
      }, ANALYSIS_INTERVAL);

      console.log(
        "SAFETRACK: 90-second monitoring windows activated."
      );

    } catch (error) {
      console.error("START PROTECTION ERROR:", error);

      shouldContinueRef.current = false;

      setIsListening(false);

      setMessage(
        error.message || "Unable to start speech recognition."
      );
    }
  };

  // ==========================================
  // STOP PROTECTION
  // ==========================================

  const stopProtection = () => {
    // Stop collecting new speech.
    shouldContinueRef.current = false;

    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }

    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }

    // Stop browser speech recognition.
    if (recognitionRef.current) {
      const recognition = recognitionRef.current;

      recognitionRef.current = null;

      recognition.onresult = null;
      recognition.onend = null;
      recognition.onerror = null;

      try {
        recognition.stop();
      } catch (error) {
        console.warn(
          "Speech recognition already stopped:",
          error.message
        );
      }
    }

    // Analyze the remaining transcript instead of discarding it.
    submitTranscriptWindow();

    setIsListening(false);
    setMessage("Microphone monitoring stopped.");
  };

  // ==========================================
  // CLEANUP
  // ==========================================

  useEffect(() => {
    return () => {
      shouldContinueRef.current = false;

      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }

      if (restartTimerRef.current) {
        clearTimeout(restartTimerRef.current);
      }

      if (recognitionRef.current) {
        const recognition = recognitionRef.current;

        recognition.onresult = null;
        recognition.onend = null;
        recognition.onerror = null;

        try {
          recognition.stop();
        } catch (error) {
          console.warn("Recognition cleanup:", error.message);
        }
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