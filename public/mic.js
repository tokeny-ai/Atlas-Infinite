// The AudioContext resamples the microphone to 16 kHz.
class Recorder extends AudioWorkletProcessor {
  data = new Int16Array(1600)
  index = 0
  process(inputs) {
    for (const x of inputs[0]?.[0] || []) {
      this.data[this.index++] = Math.round(Math.min(1, Math.max(-1, x)) * 32767)
      if (this.index === this.data.length) {
        this.port.postMessage(this.data)
        this.index = 0
      }
    }
    return true
  }
}
registerProcessor('recorder', Recorder)
