const DELAY_S = 0.36;
const LENGTH_S = 0.16;
const VOLUME = 0.35;

export function playCrack(): void {
  if (typeof AudioContext === "undefined") {
    return;
  }
  const context = new AudioContext();
  const size = Math.ceil(context.sampleRate * LENGTH_S);
  const buffer = context.createBuffer(1, size, context.sampleRate);
  const samples = Float32Array.from({ length: size }, (_, index) => (Math.random() * 2 - 1) * Math.exp((-40 * index) / size));
  buffer.copyToChannel(samples, 0);
  const noise = new AudioBufferSourceNode(context, { buffer });
  const filter = new BiquadFilterNode(context, { type: "highpass", frequency: 1800 });
  const gain = new GainNode(context, { gain: VOLUME });
  noise.connect(filter).connect(gain).connect(context.destination);
  noise.addEventListener("ended", () => void context.close());
  noise.start(context.currentTime + DELAY_S);
}
