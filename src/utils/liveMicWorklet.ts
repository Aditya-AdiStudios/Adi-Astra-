// Low-latency microphone capture helper using AudioWorklet with a safe
// ScriptProcessorNode fallback for older browsers or restricted environments.

const WORKLET_PROCESSOR_NAME = "adi-live-mic-processor";
const WORKLET_CHUNK_SIZE = 1024; // ~64ms at 16 kHz (4x snappier than 4096)

const WORKLET_SOURCE = `
class AdiLiveMicProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = new Float32Array(${WORKLET_CHUNK_SIZE});
    this._offset = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const channel = input[0];
    let i = 0;
    while (i < channel.length) {
      const remaining = this._buffer.length - this._offset;
      const toCopy = Math.min(remaining, channel.length - i);
      this._buffer.set(channel.subarray(i, i + toCopy), this._offset);
      this._offset += toCopy;
      i += toCopy;
      if (this._offset >= this._buffer.length) {
        const out = this._buffer;
        this.port.postMessage(out, [out.buffer]);
        this._buffer = new Float32Array(${WORKLET_CHUNK_SIZE});
        this._offset = 0;
      }
    }
    return true;
  }
}

registerProcessor("${WORKLET_PROCESSOR_NAME}", AdiLiveMicProcessor);
`;

const registeredContexts = new WeakSet<BaseAudioContext>();

export interface LiveMicCaptureHandle {
  mode: "worklet" | "script-processor";
  disconnect: () => void;
}

export async function createLiveMicCaptureNode(
  inputCtx: AudioContext,
  source: MediaStreamAudioSourceNode,
  silentSink: GainNode,
  onChunk: (samples: Float32Array) => void
): Promise<LiveMicCaptureHandle> {
  if (typeof AudioWorkletNode !== "undefined" && inputCtx.audioWorklet?.addModule) {
    let blobUrl: string | null = null;
    try {
      if (!registeredContexts.has(inputCtx)) {
        const blob = new Blob([WORKLET_SOURCE], { type: "application/javascript" });
        blobUrl = URL.createObjectURL(blob);
        await inputCtx.audioWorklet.addModule(blobUrl);
        registeredContexts.add(inputCtx);
      }

      const workletNode = new AudioWorkletNode(inputCtx, WORKLET_PROCESSOR_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });

      workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
        const data = event.data;
        if (data && data.length > 0) {
          onChunk(data);
        }
      };

      source.connect(workletNode);
      workletNode.connect(silentSink);
      silentSink.connect(inputCtx.destination);

      return {
        mode: "worklet",
        disconnect: () => {
          try {
            workletNode.port.onmessage = null;
            workletNode.port.close();
          } catch {}
          try {
            workletNode.disconnect();
          } catch {}
          if (blobUrl) {
            try {
              URL.revokeObjectURL(blobUrl);
            } catch {}
          }
        },
      };
    } catch (err) {
      if (blobUrl) {
        try {
          URL.revokeObjectURL(blobUrl);
        } catch {}
      }
      console.warn("[LiveMic] AudioWorklet unavailable, falling back to ScriptProcessor:", err);
    }
  }

  const processor = inputCtx.createScriptProcessor(2048, 1, 1);
  processor.onaudioprocess = (e) => {
    const channelData = e.inputBuffer.getChannelData(0);
    if (channelData && channelData.length > 0) {
      onChunk(channelData);
    }
  };
  source.connect(processor);
  processor.connect(silentSink);
  silentSink.connect(inputCtx.destination);

  return {
    mode: "script-processor",
    disconnect: () => {
      try {
        processor.disconnect();
        processor.onaudioprocess = null;
      } catch {}
    },
  };
}
