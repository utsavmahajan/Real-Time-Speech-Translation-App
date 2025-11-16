/**
 * This is an AudioWorkletProcessor file.
 * It lives in its own file and is loaded by script.js.
 * Its job is to receive raw audio from the microphone,
 * downsample it to 16kHz, convert it to 16-bit PCM,
 * and send the raw bytes back to the main script (script.js).
 * * --- NO CHANGES WERE NEEDED IN THIS FILE ---
 */

class AudioProcessor extends AudioWorkletProcessor {
    constructor(options) {
        super();
        // The input sample rate (e.g., 48000Hz) is passed from the main thread
        this.inputSampleRate = options.processorOptions.inputSampleRate;
        // The target sample rate (16000Hz)
        this.outputSampleRate = options.processorOptions.outputSampleRate;
        
        // This ratio is used for downsampling
        this.resampleRatio = this.inputSampleRate / this.outputSampleRate;
        
        // A buffer to hold audio data between processing frames
        this.buffer = [];
    }

    /**
     * Converts a Float32Array (samples from -1.0 to 1.0)
     * to a 16-bit PCM Int16Array (samples from -32768 to 32767).
     * @param {Float32Array} input
     * @returns {Int16Array}
     */
    floatTo16BitPCM(input) {
        const output = new Int16Array(input.length);
        for (let i = 0; i < input.length; i++) {
            const s = Math.max(-1, Math.min(1, input[i]));
            output[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
        }
        return output;
    }

    /**
     * This is the main processing function.
     * It's called repeatedly by the browser's audio engine.
     * @param {Float32Array[][]} inputs - Array of inputs. inputs[0][0] is our mic channel.
     * @param {Float32Array[][]} outputs - Array of outputs (we don't use this).
     * @param {Record<string, Float32Array>} parameters - Additional parameters (we don't use this).
     * @returns {boolean} - Must return true to keep the processor alive.
     */
    process(inputs, outputs, parameters) {
        // Get the audio data from the first channel of the first input.
        const inputData = inputs[0][0];

        // If there's no data, do nothing.
        if (!inputData) {
            return true;
        }
        
        // Add the new audio data to our internal buffer
        this.buffer.push(...inputData);

        let outputData = [];
        let resamplePos = 0;

        // Downsample the buffer using simple linear interpolation
        while (resamplePos + this.resampleRatio < this.buffer.length) {
            // Find the exact "virtual" sample position in the original buffer
            const index = Math.floor(resamplePos);
            // Find the next sample position
            const nextIndex = index + 1;
            // Get the fractional part for interpolation
            const frac = resamplePos - index;

            // Get the two samples to interpolate between
            const sample1 = this.buffer[index];
            const sample2 = this.buffer[nextIndex] ? this.buffer[nextIndex] : sample1;

            // Linearly interpolate
            const sample = sample1 + (sample2 - sample1) * frac;
            
            outputData.push(sample);
            
            // Move to the next "virtual" sample position
            resamplePos += this.resampleRatio;
        }
        
        // Keep the leftover audio data in the buffer for the next processing frame
        this.buffer = this.buffer.slice(Math.floor(resamplePos));

        // If we have new downsampled data, send it to the main thread
        if (outputData.length > 0) {
            // Convert to 16-bit PCM
            const pcmData = this.floatTo16BitPCM(outputData);
            
            // Send the raw buffer (ArrayBuffer) back to the main thread.
            // The [pcmData.buffer] part "transfers" ownership, which is fast.
            this.port.postMessage(pcmData.buffer, [pcmData.buffer]);
        }

        // Return true to tell the browser to keep this processor alive
        return true;
    }
}

// Register this class as "audio-processor" so the main script can find it
registerProcessor('audio-processor', AudioProcessor);