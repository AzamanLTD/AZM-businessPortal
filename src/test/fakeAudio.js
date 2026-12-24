// A browser's audio, as far as the order sound uses it: it stays suspended
// until `allowed` is set, as a real one does before the first touch.
export function installFakeAudio({ running = false } = {}) {
  const audio = { allowed: running, chimes: 0, peaks: [], contexts: [] };
  class FakeContext {
    constructor() { this.state = audio.allowed ? 'running' : 'suspended'; this.currentTime = 0; this.destination = {}; audio.contexts.push(this); }
    async resume() { if (audio.allowed && this.state !== 'running') { this.state = 'running'; this.onstatechange?.(); } }
    close() { this.state = 'closed'; }
    createOscillator() {
      const osc = { frequency: { value: 0 }, connect() {}, start() { if (osc.frequency.value === 659.25) audio.chimes += 1; }, stop() {} };
      return osc;
    }
    createGain() {
      return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime(value) { if (value > 0.0001) audio.peaks.push(value); } }, connect() {} };
    }
  }
  window.AudioContext = FakeContext;
  audio.remove = () => { delete window.AudioContext; };
  return audio;
}
