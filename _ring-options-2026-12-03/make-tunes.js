// Five candidate ringtones for a new duty, built from plain waveforms (no downloaded or licensed audio).
// Run: node make-tunes.js  → five .wav files and play.html in this folder.
const fs = require('fs');
const path = require('path');
const RATE = 44100;
const OUT = __dirname;

const make = (sec) => new Float64Array(Math.round(sec * RATE));

/** Adds one note: partials are [frequency ratio, level, decay seconds]. */
function note(buf, at, freq, partials, { attack = 0.004, len = 1.2, gain = 1, bendFrom = 0, bend = 0.08, hold = 0 } = {}) {
  const start = Math.round(at * RATE);
  const phase = partials.map(() => 0);
  for (let i = 0; i < len * RATE && start + i < buf.length; i++) {
    const t = i / RATE;
    const f = bendFrom && t < bend ? bendFrom + (freq - bendFrom) * (t / bend) : freq;
    const rise = Math.min(1, t / attack) * Math.min(1, (len - t) / 0.03);
    let v = 0;
    partials.forEach(([ratio, level, decay], k) => {
      phase[k] += (2 * Math.PI * f * ratio) / RATE;
      v += Math.sin(phase[k]) * level * Math.exp(-Math.max(0, t - hold) / decay);
    });
    buf[start + i] += v * rise * gain;
  }
}

function echo(buf, delay, level) {
  const d = Math.round(delay * RATE);
  for (let i = d; i < buf.length; i++) buf[i] += buf[i - d] * level;
}

/** Evens out how loud the five sound, so they compare fairly. */
function finish(buf) {
  let sum = 0;
  let n = 0;
  let peak = 0;
  for (const v of buf) {
    peak = Math.max(peak, Math.abs(v));
    if (Math.abs(v) > 0.02) { sum += v * v; n++; }
  }
  let k = 0.24 / Math.sqrt(sum / Math.max(1, n));
  if (peak * k > 0.92) k = 0.92 / peak;
  const fade = Math.round(0.05 * RATE);
  return buf.map((v, i) => v * k * Math.min(1, (buf.length - i) / fade));
}

function wav(buf) {
  const data = Buffer.alloc(buf.length * 2);
  buf.forEach((v, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2));
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

const BELL = [[1, 1, 0.55], [2, 0.32, 0.3], [2.76, 0.22, 0.18], [5.4, 0.07, 0.08]];
const WOOD = [[1, 1, 0.2], [3.93, 0.28, 0.05], [9.2, 0.06, 0.02]];
const STRING = Array.from({ length: 9 }, (_, i) => [i + 1, 1 / (i + 1) ** 1.1, 0.5 / (i + 1) ** 0.75]);
const GLASS = [[1, 1, 0.26], [2.01, 0.22, 0.12], [3.02, 0.08, 0.07]];
const ROUND = [[1, 1, 0.16], [2, 0.34, 0.12], [3, 0.14, 0.09]];

const tunes = [
  { file: 'ring-1-mani', name: 'Mani Osai', tamil: 'மணி ஓசை மாதிரி மென்மையா, மூணு தட்டு', build() {
    const b = make(1.8);
    [[0, 659.25], [0.24, 830.61], [0.48, 987.77]].forEach(([t, f]) => note(b, t, f, BELL, { len: 1.3 }));
    return b;
  } },
  { file: 'ring-2-marimba', name: 'Marimba', tamil: 'மரக்கட்டை இசை, துள்ளலா சந்தோஷமா', build() {
    const b = make(1.5);
    [[0, 783.99], [0.13, 1046.5], [0.26, 1318.51], [0.45, 1174.66], [0.6, 1567.98]].forEach(([t, f]) => note(b, t, f, WOOD, { len: 0.7 }));
    return b;
  } },
  { file: 'ring-3-veena', name: 'Veena Mohanam', tamil: 'வீணை மீட்டுற மாதிரி, மோகனம் ராகம்', build() {
    const b = make(1.8);
    [[0, 523.25], [0.12, 587.33], [0.24, 659.25], [0.36, 783.99], [0.48, 880]].forEach(([t, f]) => note(b, t, f, STRING, { len: 0.8, gain: 0.75 }));
    note(b, 0.66, 1046.5, STRING, { len: 1.1, bendFrom: 880, bend: 0.16 });
    return b;
  } },
  { file: 'ring-4-crystal', name: 'Crystal', tamil: 'கண்ணாடி துளி மாதிரி, லேசான எதிரொலியோட', build() {
    const b = make(1.7);
    [[0, 987.77], [0.09, 1479.98], [0.18, 1244.51], [0.3, 1975.53]].forEach(([t, f]) => note(b, t, f, GLASS, { len: 0.8 }));
    echo(b, 0.34, 0.38);
    return b;
  } },
  { file: 'ring-5-taxi-call', name: 'Taxi Call', tamil: 'டிங்-டாங் ரெண்டு தடவை, தெளிவா அழைக்கும்', build() {
    const b = make(1.5);
    [[0, 1318.51], [0.2, 1046.5], [0.7, 1318.51], [0.9, 1046.5]].forEach(([t, f]) => note(b, t, f, ROUND, { len: 0.5, hold: 0.08, attack: 0.008 }));
    return b;
  } },
];

const uri = (file) => `data:audio/wav;base64,${file.toString('base64')}`;
const cards = tunes.map((t, i) => {
  const buf = finish(t.build());
  const file = wav(buf);
  fs.writeFileSync(path.join(OUT, `${t.file}.wav`), file);
  console.log(t.file, `${(buf.length / RATE).toFixed(2)}s`, `${Math.round(file.length / 1024)} KB`);
  return { n: i + 1, name: t.name, tamil: t.tamil, src: uri(file) };
});
const now = path.join(OUT, '..', 'driver', 'assets', 'sounds', 'request_ring.wav');
if (fs.existsSync(now)) cards.push({ n: 0, name: 'இப்போ இருக்குற சவுண்டு', tamil: 'ஒப்பிட்டுப் பாக்குறதுக்கு', src: uri(fs.readFileSync(now)) });

const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Duty ringtones</title>
<style>
body{margin:0;background:#f6f7f9;color:#171c25;font:15px/1.45 'Segoe UI',system-ui,sans-serif;display:flex;justify-content:center;padding:28px 14px}
main{width:100%;max-width:520px}h1{font-size:21px;margin:0 0 4px}p{margin:0 0 18px;color:#788292}
.card{display:flex;align-items:center;gap:13px;background:#fff;border:1px solid #e8ebf0;border-radius:16px;padding:13px 14px;margin-bottom:10px}
.card.on{border-color:#cf0035;background:#fff0f3}.card.old{border-style:dashed}
.num{flex:none;width:34px;height:34px;border-radius:11px;background:#fff0f3;color:#cf0035;font-weight:800;display:flex;align-items:center;justify-content:center}
.txt{flex:1;min-width:0}.txt b{display:block}.txt small{color:#788292;font-size:12.5px}
button{flex:none;height:40px;border-radius:12px;border:1.5px solid #cf0035;background:#fff;color:#cf0035;font:700 13px 'Segoe UI',system-ui;padding:0 13px;cursor:pointer}
button.main{background:#cf0035;color:#fff}
</style>
<main><h1>புது டியூட்டி ரிங்டோன்</h1><p><b>▶ Play</b> ஒரு தடவை கேக்கும். <b>Ring</b> app-ல வர்ற மாதிரி 2 செகண்டுக்கு ஒரு தடவை அடிச்சுட்டே இருக்கும்.</p><div id="list"></div></main>
<script>
const tunes=${JSON.stringify(cards)};
let audio=null,timer=null,card=null,ringBtn=null;
function stop(){clearInterval(timer);timer=null;if(audio){audio.pause();audio=null}if(card){card.classList.remove('on');card=null}if(ringBtn){ringBtn.textContent='Ring';ringBtn=null}}
function start(t,el,loop,btn){stop();card=el;el.classList.add('on');const a=new Audio(t.src);audio=a;const hit=()=>{a.currentTime=0;a.play()};hit();
if(loop){ringBtn=btn;btn.textContent='■ Stop';timer=setInterval(hit,2000)}else{a.onended=()=>{if(audio===a)stop()}}}
for(const t of tunes){const el=document.createElement('div');el.className='card'+(t.n?'':' old');
el.innerHTML='<div class="num">'+(t.n||'–')+'</div><div class="txt"><b>'+t.name+'</b><small>'+t.tamil+'</small></div><button class="main">▶ Play</button><button>Ring</button>';
const [play,ring]=el.querySelectorAll('button');play.onclick=()=>start(t,el,false);ring.onclick=()=>ringBtn===ring?stop():start(t,el,true,ring);
document.getElementById('list').appendChild(el)}
</script>`;
fs.writeFileSync(path.join(OUT, 'play.html'), page);
