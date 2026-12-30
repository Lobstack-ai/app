import { webkit } from 'playwright-core';
import http from 'node:http';
http.createServer((q, r) => r.setHeader('content-type', 'text/html').end('<button>go</button>')).listen(8899);
const b = await webkit.launch();
const p = await b.newPage();
p.on('console', (m) => console.log('>', m.text()));
setTimeout(() => process.exit(0), 90000);
await p.goto('http://127.0.0.1:8899');
await p.click('button');
console.log(JSON.stringify(await p.evaluate(async () => {
  const out = { mr: typeof MediaRecorder, worklet: typeof AudioWorkletNode, own: String(navigator.mediaDevices === navigator.mediaDevices) };
  out.types = ['audio/mp4', 'audio/webm', 'audio/webm;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/wav'].filter((t) => MediaRecorder.isTypeSupported(t));
  const within = (what, x, ms = 4000) => Promise.race([Promise.resolve(x).then((v) => (console.log(what, 'ok'), v), (e) => { console.log(what, 'threw', String(e)); throw e; }), new Promise((_, no) => setTimeout(() => { console.log(what, 'HUNG'); no(new Error(what + ' hung')); }, ms))]);
  const trial = async (name, opts, slice, fresh) => {
    console.log('---', name); const o = (out[name] = { events: [] });
    try {
      const ctx = new AudioContext(); await within('resume', ctx.resume()); o.state = ctx.state; o.rate = ctx.sampleRate;
      const osc = ctx.createOscillator(); const dest = ctx.createMediaStreamDestination(); osc.connect(dest);
      if (!fresh) osc.start();
      const r = new MediaRecorder(dest.stream, opts); const chunks = []; o.type0 = r.mimeType;
      r.ondataavailable = (e) => { o.events.push(['data', e.data.size]); if (e.data.size) chunks.push(e.data); };
      r.onerror = (e) => o.events.push(['error', String(e.error)]); r.onstart = () => o.events.push(['start']);
      const done = new Promise((ok) => (r.onstop = () => { o.events.push(['stop']); ok(); }));
      r.start(slice); if (fresh) osc.start(ctx.currentTime + 0.3);
      await new Promise((k) => setTimeout(k, 2500)); o.before = r.state; r.stop();
      await Promise.race([done, new Promise((k) => setTimeout(k, 5000))]); o.type = r.mimeType;
      const blob = new Blob(chunks); o.size = blob.size; console.log(JSON.stringify(o)); const head = new Uint8Array(await blob.slice(0, 48).arrayBuffer()); console.log(String.fromCharCode(...head).replace(/[^ -~]/g, '.'));
      const c2 = new AudioContext();
      try { const a = await within('decode ' + blob.size, c2.decodeAudioData(await within('bytes', blob.arrayBuffer()))); let q = 0; for (const x of a.getChannelData(0)) q += x * x; o.decoded = [a.duration, a.sampleRate, Math.sqrt(q / a.length)]; } catch (e) { o.decode = String(e); }
      const c3 = new AudioContext(); const tap = c3.createScriptProcessor(4096, 1, 1); let n = 0, s = 0; tap.onaudioprocess = (e) => { const d = e.inputBuffer.getChannelData(0); n += d.length; for (const x of d) s += x * x; };
      c3.createMediaStreamSource(dest.stream).connect(tap); tap.connect(c3.destination); await new Promise((k) => setTimeout(k, 1500)); o.tap = [n, Math.sqrt(s / (n || 1))];
    } catch (e) { o.failed = String(e); }
  };
  await trial('plain'); await trial('late', undefined, undefined, true); await trial('sliced', undefined, 250); await trial('mp4', { mimeType: 'audio/mp4' }); if (MediaRecorder.isTypeSupported('audio/webm')) await trial('webm', { mimeType: 'audio/webm' });
  { const c = new AudioContext(); await c.resume(); const o = c.createOscillator(); const d = c.createMediaStreamDestination(); o.connect(d); o.start(); const code = URL.createObjectURL(new Blob(["registerProcessor('t', class extends AudioWorkletProcessor { process(i) { if (i[0][0]) this.port.postMessage(i[0][0].slice()); return true; } })"], { type: 'text/javascript' })); try { const k = new AudioContext({ sampleRate: 16000 }); await within('worklet', k.audioWorklet.addModule(code)); const n = new AudioWorkletNode(k, 't'); let got = 0, e = 0; n.port.onmessage = (m) => { got += m.data.length; for (const x of m.data) e += x * x; }; k.createMediaStreamSource(d.stream).connect(n); await new Promise((z) => setTimeout(z, 1500)); console.log('worklet heard', got, Math.sqrt(e / (got || 1)), k.sampleRate); } catch (x) { console.log('worklet', String(x)); } }
  return out;
}), null, 1));
await b.close(); process.exit(0);
