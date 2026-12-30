import { webkit } from 'playwright-core';
import http from 'node:http';
http.createServer((q, r) => r.setHeader('content-type', 'text/html').end('<button>go</button>')).listen(8899);
const b = await webkit.launch();
const p = await b.newPage();
await p.goto('http://127.0.0.1:8899');
await p.click('button');
console.log(JSON.stringify(await p.evaluate(async () => {
  const out = { mr: typeof MediaRecorder, worklet: typeof AudioWorkletNode, own: String(navigator.mediaDevices === navigator.mediaDevices) };
  out.types = ['audio/mp4', 'audio/webm', 'audio/webm;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/wav'].filter((t) => MediaRecorder.isTypeSupported(t));
  const trial = async (name, opts, slice, fresh) => {
    const o = (out[name] = { events: [] });
    try {
      const ctx = new AudioContext(); await ctx.resume(); o.state = ctx.state; o.rate = ctx.sampleRate;
      const osc = ctx.createOscillator(); const dest = ctx.createMediaStreamDestination(); osc.connect(dest);
      if (!fresh) osc.start();
      const r = new MediaRecorder(dest.stream, opts); const chunks = []; o.type0 = r.mimeType;
      r.ondataavailable = (e) => { o.events.push(['data', e.data.size]); if (e.data.size) chunks.push(e.data); };
      r.onerror = (e) => o.events.push(['error', String(e.error)]); r.onstart = () => o.events.push(['start']);
      const done = new Promise((ok) => (r.onstop = () => { o.events.push(['stop']); ok(); }));
      r.start(slice); if (fresh) osc.start(ctx.currentTime + 0.3);
      await new Promise((k) => setTimeout(k, 2500)); o.before = r.state; r.stop();
      await Promise.race([done, new Promise((k) => setTimeout(k, 5000))]); o.type = r.mimeType;
      const blob = new Blob(chunks); o.size = blob.size;
      const c2 = new AudioContext();
      try { const a = await c2.decodeAudioData(await blob.arrayBuffer()); let q = 0; for (const x of a.getChannelData(0)) q += x * x; o.decoded = [a.duration, a.sampleRate, Math.sqrt(q / a.length)]; } catch (e) { o.decode = String(e); }
      const c3 = new AudioContext(); const tap = c3.createScriptProcessor(4096, 1, 1); let n = 0, s = 0; tap.onaudioprocess = (e) => { const d = e.inputBuffer.getChannelData(0); n += d.length; for (const x of d) s += x * x; };
      c3.createMediaStreamSource(dest.stream).connect(tap); tap.connect(c3.destination); await new Promise((k) => setTimeout(k, 1500)); o.tap = [n, Math.sqrt(s / (n || 1))];
    } catch (e) { o.failed = String(e); }
  };
  await trial('plain'); await trial('late', undefined, undefined, true); await trial('sliced', undefined, 250); await trial('mp4', { mimeType: 'audio/mp4' });
  return out;
}), null, 1));
await b.close(); process.exit(0);
