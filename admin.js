const express = require('express');
const crypto = require('node:crypto');

const esc = v => String(v).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const hash = v => crypto.createHash('sha256').update(String(v)).digest();
const same = (a, b) => crypto.timingSafeEqual(hash(a), hash(b));
const sign = v => crypto.createHmac('sha256', process.env.SESSION_SECRET).update(v).digest('hex');
const page = body => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>K-GLOW Admin</title>
<style>body{margin:0 auto;max-width:900px;padding:16px;background:#FFF6F9;color:#3D2352;font:15px system-ui}.c{background:#fff;border-radius:28px;padding:18px;margin:14px 0;overflow-x:auto;box-shadow:0 10px 22px #3d235222,inset -5px -5px 12px #b8a4ff44}
input,button,select{font:inherit;border:0;border-radius:14px;padding:9px 12px;margin:3px;background:#f3eefe;color:#3D2352}button{background:#8EE3C8}td,th{padding:7px;text-align:left;white-space:nowrap}</style>${body}`;

module.exports = (getDb) => {
  const router = express.Router();
  router.use(express.urlencoded({ extended: false, limit: '5kb' }));

  router.get('/login', (req, res) => res.send(page('<form class="c" method="post"><h1>관리자 Admin</h1><input type="password" name="password" required aria-label="Password"><button>Login</button></form>')));
  router.post('/login', async (req, res) => {
    const db = await getDb();
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0];
    const doc = await db.collection('limits').findOneAndUpdate(
      { _id: 'login:' + ip + ':' + Math.floor(Date.now() / 600000) },
      { $inc: { n: 1 }, $setOnInsert: { expires: new Date(Date.now() + 700000) } },
      { upsert: true, returnDocument: 'after' });
    if (doc.n > 5) return res.status(429).send(page('<p>Too many tries. Wait 10 minutes.</p>'));
    if (!same(req.body?.password || '', process.env.ADMIN_PASSWORD)) return res.status(401).send(page('<p>Wrong password. <a href="/admin/login">Retry</a></p>'));
    const exp = String(Date.now() + 8 * 3600e3);
    res.cookie('kg', exp + '.' + sign(exp), { httpOnly: true, secure: !!process.env.VERCEL, sameSite: 'strict', maxAge: 8 * 3600e3, path: '/admin' });
    res.redirect('/admin');
  });

  router.use((req, res, next) => {
    const [, exp, sig] = (req.headers.cookie || '').match(/(?:^|; )kg=(\d+)\.([a-f0-9]+)/) || [];
    if (exp && Number(exp) > Date.now() && same(sig, sign(exp))) return next();
    res.redirect('/admin/login');
  });

  router.get('/', async (req, res) => {
    const db = await getDb();
    const date = typeof req.query.date === 'string' ? req.query.date : '';
    const list = await db.collection('bookings').find(date ? { date } : {}).sort({ date: -1, time: -1 }).limit(200).toArray();
    const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
    const [todays, pending, revenue] = await Promise.all([
      db.collection('bookings').countDocuments({ date: today, status: { $ne: 'cancelled' } }),
      db.collection('bookings').countDocuments({ status: 'pending' }),
      db.collection('bookings').aggregate([{ $match: { status: { $in: ['confirmed', 'completed'] } } }, { $group: { _id: null, t: { $sum: '$price' } } }]).toArray()
    ]);
    const buttons = x => x.status === 'pending' || x.status === 'confirmed'
      ? `<form method="post" action="/admin/status"><input type="hidden" name="code" value="${esc(x.code)}">${['confirmed', 'completed', 'cancelled', 'no-show'].map(s => `<button name="status" value="${s}">${s}</button>`).join('')}</form>` : '';
    res.send(page(`<div class="c">오늘 Today: <b>${todays}</b> · 대기 Pending: <b>${pending}</b> · 예상 매출 Revenue: <b>₩${(revenue[0]?.t || 0).toLocaleString()}</b></div>
<div class="c"><form><input type="date" name="date" value="${esc(date)}"><button>Filter</button> <a href="/admin">All</a> · <a href="/admin/export.csv">CSV</a></form>
<table><tr><th>Code<th>Date<th>Name<th>Phone<th>Service<th>Dentist<th>Status<th>Action</tr>
${list.map(x => `<tr>${[x.code, x.date + ' ' + x.time, x.name, x.phone, x.service, x.dentist, x.status].map(v => `<td>${esc(v)}`).join('')}<td>${buttons(x)}</tr>`).join('')}</table></div>`));
  });

  router.post('/status', async (req, res) => {
    const { code, status } = req.body || {};
    if (typeof code !== 'string' || !['confirmed', 'completed', 'cancelled', 'no-show'].includes(status)) return res.status(400).send('Invalid');
    const db = await getDb();
    const r = await db.collection('bookings').updateOne({ code, status: { $in: ['pending', 'confirmed'] } }, { $set: { status } });
    if (r.modifiedCount && status === 'cancelled') await db.collection('slots').deleteMany({ code });
    res.redirect('/admin');
  });

  router.get('/export.csv', async (req, res) => {
    const list = await (await getDb()).collection('bookings').find().toArray();
    const cell = v => { let s = String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    const keys = ['code', 'date', 'time', 'name', 'phone', 'service', 'dentist', 'price', 'status'];
    res.type('text/csv').attachment('bookings.csv').send('\ufeff' + [keys, ...list.map(x => keys.map(k => x[k]))].map(r => r.map(cell).join(',')).join('\r\n'));
  });

  return router;
};
