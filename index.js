const express = require('express');
const crypto = require('node:crypto');
const { MongoClient } = require('mongodb');
const { attachDatabasePool } = require('@vercel/functions');

const NEEDED = ['MONGODB_URI', 'ADMIN_PASSWORD', 'SESSION_SECRET'];
const SERVICES = [
  ['scaling', '스케일링', 'Scaling', 30, 60000], ['whitening', '치아미백', 'Whitening', 60, 250000],
  ['veneer', '라미네이트 상담', 'Veneer consultation', 30, 30000], ['aligner', '투명교정 상담', 'Clear aligner consultation', 30, 50000],
  ['implant', '임플란트 상담', 'Implant consultation', 30, 30000], ['cavity', '충치치료', 'Cavity treatment', 60, 120000],
  ['kids', '어린이 검진', 'Kids check-up', 30, 40000]
].map(([_id, ko, en, minutes, price]) => ({ _id, ko, en, minutes, price }));
const DENTISTS = [
  ['seoyeon', '김서연', 'Kim Seo-yeon'], ['junho', '이준호', 'Lee Jun-ho'],
  ['jimin', '박지민', 'Park Ji-min'], ['haeun', '최하은', 'Choi Ha-eun']
].map(([_id, ko, en]) => ({ _id, ko, en }));

let ready;
function getDb() {
  if (!ready) ready = (async () => {
    const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
    attachDatabasePool(client);
    await client.connect();
    const db = client.db('kglow');
    await db.collection('slots').createIndex({ dentistId: 1, date: 1, time: 1 }, { unique: true });
    await db.collection('bookings').createIndex({ code: 1 }, { unique: true });
    await db.collection('limits').createIndex({ expires: 1 }, { expireAfterSeconds: 0 });
    for (const [name, list] of [['services', SERVICES], ['dentists', DENTISTS]])
      for (const d of list) await db.collection(name).updateOne({ _id: d._id }, { $setOnInsert: d }, { upsert: true });
    return db;
  })().catch(e => { ready = null; throw e; });
  return ready;
}

const kst = () => new Date(Date.now() + 9 * 3600e3).toISOString();
const hm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
function slotsFor(date, minutes) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
  const d = new Date(date + 'T00:00:00Z');
  if (isNaN(d) || d.toISOString().slice(0, 10) !== date) return [];
  const now = kst(), today = now.slice(0, 10);
  const max = new Date(Date.parse(today) + 60 * 864e5).toISOString().slice(0, 10);
  if (date < today || date > max || d.getUTCDay() === 0) return [];
  const close = d.getUTCDay() === 6 ? 900 : 1140, out = [];
  for (let start = 600; start + minutes <= close; start += 30) {
    const blocks = [];
    for (let m = start; m < start + minutes; m += 30) blocks.push(m);
    if (blocks.some(m => m >= 780 && m < 840)) continue;
    if (date === today && hm(start) <= now.slice(11, 16)) continue;
    out.push(blocks.map(hm));
  }
  return out;
}

async function limited(req, db, name) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0];
  const window = Math.floor(Date.now() / 600000);
  const doc = await db.collection('limits').findOneAndUpdate(
    { _id: name + ':' + ip + ':' + window },
    { $inc: { n: 1 }, $setOnInsert: { expires: new Date(Date.now() + 700000) } },
    { upsert: true, returnDocument: 'after' });
  return doc.n > 10;
}

const CSS = `*{box-sizing:border-box}body{margin:0;background:#FFF6F9;color:#3D2352;font:16px/1.6 Poppins,'Gowun Dodum',system-ui,sans-serif}
main{max-width:720px;margin:auto;padding:20px}h1{font-family:'Gowun Dodum',sans-serif;font-size:2.6rem;margin:8px 0}a{color:#3D2352}
.clay{background:#fff;border-radius:32px;padding:22px;margin:18px 0;box-shadow:0 14px 28px #3d235222,inset 6px 6px 12px #fff,inset -6px -6px 14px #ff8fb133}
.clay-input{width:100%;font:inherit;color:inherit;border:0;border-radius:18px;padding:12px 16px;margin:6px 0 14px;background:#fff6f9;box-shadow:inset 3px 3px 8px #3d235226}
.clay-btn{font:inherit;font-weight:600;color:#3D2352;border:0;border-radius:22px;padding:11px 20px;margin:4px;background:#FF8FB1;cursor:pointer;box-shadow:0 6px 12px #3d235233,inset 3px 3px 6px #ffffff88,inset -3px -3px 7px #c44d7555;transition:transform .15s}
.clay-btn:active{transform:scale(.95)}.on{background:#8EE3C8}:focus-visible{outline:3px solid #6f4bd8}table{width:100%;border-collapse:collapse}td,th{padding:8px;text-align:left}.scroll{overflow-x:auto}
@media(prefers-reduced-motion:reduce){*{transition:none!important}}`;

const L = (ko, en) => `<span data-ko="${ko}" data-en="${en}">${ko}</span>`;
const page = (body, script = '') => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>K-GLOW 케이글로우 치과</title>
<link href="https://fonts.googleapis.com/css2?family=Gowun+Dodum&family=Poppins:wght@400;600&display=swap" rel="stylesheet"><style>${CSS}</style></head><body><main>
<nav><a href="/">K-GLOW</a> · <a href="/my-booking">${L('예약 조회', 'My booking')}</a> <button class="clay-btn" id="lang">한/EN</button></nav>${body}
<p><small>02-540-0000 · hello@kglow.example · Demo data 샘플 데이터</small></p></main><script>
var lang=localStorage.getItem('lang')||'ko';
function apply(){document.documentElement.lang=lang;document.querySelectorAll('[data-ko]').forEach(function(e){e.textContent=e.dataset[lang]})}
document.getElementById('lang').onclick=function(){lang=lang==='ko'?'en':'ko';localStorage.setItem('lang',lang);apply()};apply();
function $(i){return document.getElementById(i)}
function api(url,body){return fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}).then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error);return j})})}
${script}</script></body></html>`;

const app = express();
app.use(express.json({ limit: '10kb' }));
app.use((req, res, next) => {
  if (req.method === 'POST') {
    let host; try { host = new URL(req.headers.origin).host; } catch {}
    if (host !== req.headers.host) return res.status(403).json({ error: 'Bad origin' });
  }
  const missing = NEEDED.filter(k => !process.env[k]);
  if (missing.length) return res.status(500).send(page(`<div class="clay">설정 필요 · Missing: ${missing.join(', ')}</div>`));
  next();
});
app.get('/api/health', async (req, res) => { await (await getDb()).command({ ping: 1 }); res.json({ ok: true }); });
app.use('/admin', require('./admin')(getDb));

app.get('/', async (req, res) => {
  const db = await getDb();
  const [services, dentists] = await Promise.all([db.collection('services').find().toArray(), db.collection('dentists').find().toArray()]);
  const opt = list => list.map(x => `<option value="${x._id}" data-ko="${x.ko}${x.price ? ' · ₩' + x.price.toLocaleString() : ''}" data-en="${x.en}${x.price ? ' · ₩' + x.price.toLocaleString() : ''}"></option>`).join('');
  res.send(page(`<h1>${L('미소에서 빛나는 아름다움', 'Glow from your smile')}</h1>
<p>${L('월–금 10–19시, 토 10–15시, 점심 13–14시, 일요일 휴진 · 서울 강남구 3F', 'Mon–Fri 10–19, Sat 10–15, lunch 13–14, closed Sunday · 3F, Gangnam, Seoul')}</p>
<form class="clay" id="form">
<label>${L('진료', 'Service')}<select class="clay-input" id="service">${opt(services)}</select></label>
<label>${L('의사', 'Dentist')}<select class="clay-input" id="dentist">${opt(dentists)}</select></label>
<label>${L('날짜', 'Date')}<input class="clay-input" type="date" id="date" required></label><div id="times" aria-live="polite"></div>
<label>${L('이름', 'Name')}<input class="clay-input" id="name" required maxlength="40"></label>
<label>${L('전화', 'Phone')}<input class="clay-input" id="phone" required placeholder="010-1234-5678" inputmode="numeric"></label>
<label><input type="checkbox" id="consent" required> ${L('개인정보 수집 및 이용 동의 (이름·전화번호, 예약 관리용)', 'I agree to my name and phone being stored to manage this booking')}</label><br>
<button class="clay-btn">${L('예약하기', 'Book now')}</button><p id="msg" role="alert"></p></form>`,
  `var time='';
$('phone').oninput=function(){var v=this.value.replace(/[^0-9]/g,'').slice(0,11);this.value=[v.slice(0,3),v.slice(3,7),v.slice(7)].filter(Boolean).join('-')};
function load(){time='';var box=$('times');box.textContent='';var d=$('date').value;if(!d)return;
api('/api/slots?date='+d+'&service='+$('service').value+'&dentist='+$('dentist').value).then(function(j){
if(!j.times.length){box.textContent=lang==='ko'?'가능한 시간이 없습니다':'No times available';return}
j.times.forEach(function(t){var b=document.createElement('button');b.type='button';b.className='clay-btn';b.textContent=t;
b.onclick=function(){time=t;box.querySelectorAll('button').forEach(function(x){x.classList.toggle('on',x===b)})};box.appendChild(b)})})}
['service','dentist','date'].forEach(function(i){$(i).onchange=load});
$('form').onsubmit=function(e){e.preventDefault();if(!time){$('msg').textContent='시간을 선택하세요 · Pick a time';return}
if(!confirm($('date').value+' '+time+' 예약할까요? · Confirm?'))return;
api('/api/book',{service:$('service').value,dentist:$('dentist').value,date:$('date').value,time:time,name:$('name').value,phone:$('phone').value,consent:$('consent').checked})
.then(function(j){$('form').textContent='예약 완료 · Your booking code: '+j.code}).catch(function(x){$('msg').textContent=x.message;load()})};`));
});

app.get('/api/slots', async (req, res) => {
  const { date, service, dentist } = req.query;
  if (![date, service, dentist].every(v => typeof v === 'string')) return res.status(400).json({ error: 'Invalid' });
  const db = await getDb(), s = await db.collection('services').findOne({ _id: service });
  if (!s) return res.status(400).json({ error: 'Invalid' });
  const taken = new Set((await db.collection('slots').find({ dentistId: dentist, date }).toArray()).map(x => x.time));
  res.json({ times: slotsFor(date, s.minutes).filter(b => !b.some(t => taken.has(t))).map(b => b[0]) });
});

app.post('/api/book', async (req, res) => {
  const b = req.body || {};
  const ok = ['service', 'dentist', 'date', 'time', 'name', 'phone'].every(k => typeof b[k] === 'string');
  if (!ok || !b.name.trim() || b.name.length > 40 || !/^010-\d{4}-\d{4}$/.test(b.phone) || b.consent !== true)
    return res.status(400).json({ error: '입력을 확인하세요 · Check your details' });
  const db = await getDb();
  if (await limited(req, db, 'book')) return res.status(429).json({ error: 'Too many tries. 10분 후 다시' });
  const s = await db.collection('services').findOne({ _id: b.service });
  const d = await db.collection('dentists').findOne({ _id: b.dentist });
  const blocks = s && d && slotsFor(b.date, s.minutes).find(x => x[0] === b.time);
  if (!blocks) return res.status(400).json({ error: '선택할 수 없는 시간 · Time not available' });
  const code = 'KG-' + crypto.randomBytes(3).toString('hex').toUpperCase();
  try {
    await db.collection('slots').insertMany(blocks.map(time => ({ dentistId: d._id, date: b.date, time, code })));
    await db.collection('bookings').insertOne({ code, name: b.name.trim(), phone: b.phone, date: b.date, time: b.time,
      dentist: d.ko, service: s.ko, price: s.price, status: 'pending', created: new Date() });
  } catch (e) {
    await db.collection('slots').deleteMany({ code, dentistId: d._id, date: b.date });
    if (e.code === 11000) return res.status(409).json({ error: '이미 예약된 시간 · Just taken, pick another' });
    throw e;
  }
  res.status(201).json({ code });
});

app.get('/my-booking', (req, res) => res.send(page(`<form class="clay" id="f">
<label>${L('예약 코드', 'Booking code')}<input class="clay-input" id="code" required></label>
<label>${L('전화', 'Phone')}<input class="clay-input" id="phone" required placeholder="010-1234-5678"></label>
<button class="clay-btn">${L('조회', 'Find')}</button></form><div class="clay"><p id="out"></p><button class="clay-btn" id="cancel" hidden>${L('예약 취소', 'Cancel booking')}</button></div>`,
`function body(c){return{code:$('code').value.trim().toUpperCase(),phone:$('phone').value.trim(),cancel:c}}
function send(c){api('/api/lookup',body(c)).then(function(j){$('out').textContent=[j.date,j.time,j.service,j.dentist,j.status].join(' · ');$('cancel').hidden=j.status!=='pending'&&j.status!=='confirmed'}).catch(function(x){$('out').textContent=x.message;$('cancel').hidden=true})}
$('f').onsubmit=function(e){e.preventDefault();send(false)};$('cancel').onclick=function(){if(confirm('취소할까요? · Cancel?'))send(true)};`)));

app.post('/api/lookup', async (req, res) => {
  const { code, phone, cancel } = req.body || {};
  if (typeof code !== 'string' || typeof phone !== 'string') return res.status(400).json({ error: 'Invalid' });
  const db = await getDb();
  if (await limited(req, db, 'lookup')) return res.status(429).json({ error: 'Too many tries. 10분 후 다시' });
  const x = await db.collection('bookings').findOne({ code, phone });
  if (!x) return res.status(404).json({ error: '예약 없음 · Not found' });
  if (cancel === true && ['pending', 'confirmed'].includes(x.status)) {
    await db.collection('bookings').updateOne({ code }, { $set: { status: 'cancelled' } });
    await db.collection('slots').deleteMany({ code });
    x.status = 'cancelled';
  }
  res.json({ date: x.date, time: x.time, service: x.service, dentist: x.dentist, status: x.status });
});

app.use((req, res) => res.status(404).send(page('<div class="clay">404 · 페이지가 없습니다 · Page not found</div>')));
app.use((err, req, res, next) => {
  console.error(err.name);
  res.status(500).send(page('<div class="clay">DB 연결 오류 · Check MONGODB_URI and Atlas network access</div>'));
});

module.exports = app;
if (require.main === module) app.listen(3000, () => console.log('http://localhost:3000'));
