// End-to-end run of a full game against the local mock. Screens go to ./shots (or $SHOTS).
// Works with any station content: the answers are read from the admin overview.
const { chromium, devices } = require('playwright');
const fs = require('fs');
const BASE = 'http://localhost:8080/';
const SHOTS = process.env.SHOTS || __dirname + '/shots';

fs.mkdirSync(SHOTS, { recursive: true });
const PW = 'chanuka1';

async function api(fn, args = {}) {
  const r = await fetch(BASE + 'rest/v1/rpc/' + fn, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  const j = await r.json(); if (!r.ok) throw new Error(fn + ': ' + j.message); return j;
}
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('  ok -', m); };

// Solve one station for a team straight through the API.
async function solve(secret, s) {
  if (s.kind === 'photo') {
    const ph = await api('submit_photo', { p_secret: secret, p_token: s.token });
    await api('admin_judge', { p_pw: PW, p_photo_id: ph.photo_id, p_verdict: 'ok', p_penalty_sec: 0 });
  } else if (s.kind === 'choice') {
    for (let r = 0; r < s.rounds.length; r++) {
      await api('submit_choice', { p_secret: secret, p_token: s.token, p_round: r, p_choice: s.rounds[r].correct });
    }
  } else await api('submit_answer', { p_secret: secret, p_token: s.token, p_answer: s.answers[0] });
}

(async () => {
  await api('admin_login', { p_pw: PW });
  await api('admin_reset', { p_pw: PW, p_delete_teams: true });
  const browser = await chromium.launch();
  const phone = await browser.newContext({ ...devices['iPhone 13'] });
  const phone2 = await browser.newContext({ ...devices['Pixel 7'] });
  const tvCtx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const adminCtx = await browser.newContext({ viewport: { width: 1300, height: 900 } });
  const errors = [];
  for (const c of [phone, phone2, tvCtx, adminCtx]) c.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)));
  const noNetErr = async (page, where) => assert(!(await page.$('#netErr')), `no error banner on the phone (${where})`);
  const modalTitle = async (page, text) => page.waitForSelector(`.modal h2:has-text("${text}")`);
  // Screens animate in for half a second; wait so the picture shows them settled.
  const shot = async (page, name, fullPage = false) => { await page.waitForTimeout(650); await page.screenshot({ path: SHOTS + '/' + name, fullPage }); };
  // The station's picture in the "נכון!" window has loaded and fits on the phone's screen.
  const pictureInWindow = async (where, name) => {
    await p1.waitForFunction(() => { const im = document.querySelector('.modal .m-img.explain'); return im && im.complete && im.naturalWidth > 0; });
    const fits = await p1.evaluate(() => {
      const m = document.querySelector('.modal').getBoundingClientRect();
      return m.top >= 0 && m.bottom <= innerHeight && document.querySelector('.modal').scrollHeight <= document.querySelector('.modal').clientHeight;
    });
    await shot(p1, name);
    assert(fits, `the "נכון!" window shows the station's picture, all of it on the screen with its button (${where})`);
  };
  const closeModal = async (page) => { await page.click('#mClose'); await page.waitForSelector('.modal', { state: 'detached' }); };

  // --- registration
  const p1 = await phone.newPage();
  await p1.goto(BASE);
  await shot(p1, '01-join.png');
  await p1.fill('#name', 'המכבים המהירים');
  await p1.fill('#pin', '1234');
  await p1.click('button[type=submit]');
  await p1.waitForSelector('text=מוכנים?');
  await shot(p1, '02-waiting.png');
  assert(true, 'team created from the phone and waiting screen shown');

  // duplicate name
  const p2 = await phone2.newPage();
  await p2.goto(BASE);
  await p2.fill('#name', 'המכבים המהירים'); await p2.fill('#pin', '9999'); await p2.click('button[type=submit]');
  await p2.waitForSelector('text=כבר יש צוות בשם הזה');
  assert(true, 'duplicate team name rejected');
  // join with wrong then right pin
  await p2.click('text=הצטרפות לצוות');
  await p2.waitForSelector('option:has-text("המכבים המהירים")', { state: 'attached' });
  await p2.selectOption('#name', 'המכבים המהירים'); await p2.fill('#pin', '1111'); await p2.click('button[type=submit]');
  await p2.waitForSelector('text=קוד הצוות שגוי');
  await p2.fill('#pin', '1234'); await p2.click('button[type=submit]');
  await p2.waitForSelector('text=מוכנים?');
  assert(true, 'second phone joined the same team with the team code');

  // 10 more teams via API -> 11 teams
  const names = ['סביבונים', 'לביבות', 'הפכים', 'נס גדול', 'השמש', 'סופגניות', 'יהודה', 'החשמונאים', 'נרות', 'מודיעין'];
  const secrets = {};
  for (const [i, n] of names.entries()) secrets[n] = (await api('join_team', { p_name: n, p_pin: String(1000 + i), p_create: true })).secret;

  // --- TV lobby + admin
  const tv = await tvCtx.newPage();
  await tv.goto(BASE + 'tv.html');
  await tv.waitForSelector('.trow');
  await tv.waitForTimeout(500);
  await tv.screenshot({ path: SHOTS + '/10-tv-lobby.png' });
  const admin = await adminCtx.newPage();
  const dialogs = []; let acceptDialogs = true;
  admin.on('dialog', (d) => { dialogs.push(d.message()); acceptDialogs ? d.accept() : d.dismiss(); });
  await admin.goto(BASE + 'admin.html');
  await admin.fill('#pw', 'wrongpass'); await admin.click('#lf button');
  await admin.waitForSelector('text=סיסמה שגויה');
  await admin.fill('#pw', PW); await admin.click('#lf button');
  await admin.waitForSelector('text=ממתין לזינוק');
  await admin.screenshot({ path: SHOTS + '/20-admin-before.png', fullPage: true });
  assert(true, 'admin login rejects wrong password, accepts right one');

  // an explanation for an open question, written as a "הסבר:" line in its answers box
  await admin.click('text=תחנות וחידות');
  await admin.waitForSelector('form.station');
  const tf = await admin.$('form.station[data-kind=text]');
  const tfid = await tf.getAttribute('data-id');
  const ansBox = await tf.$('textarea[name=answers]');
  const ansOnly = (await ansBox.inputValue()).split('\n').filter((l) => !/^\s*הסבר/.test(l)).join('\n');
  await ansBox.fill(ansOnly + '\nהסבר: הסבר לבדיקה');
  await Promise.all([admin.waitForResponse((x) => x.url().endsWith('/admin_save_station') && x.ok()), (await tf.$('button[type=submit]')).click()]);
  const ts = (await api('admin_overview', { p_pw: PW })).stations.find((s) => String(s.id) === tfid);
  assert(ts.explanation === 'הסבר לבדיקה' && ts.answers.join('\n') === ansOnly.split('\n').map((l) => l.trim()).filter(Boolean).join('\n'),
    'an open question takes the "הסבר:" line as its explanation, and the answers stay as they were');
  // a picture for the "נכון!" window: on that open question and on the first multiple-choice task
  const picIds = [];
  for (const sel of [`form.station[data-id="${tfid}"]`, 'form.station[data-kind=choice]']) {
    const form = await admin.waitForSelector(sel);
    const id = await form.getAttribute('data-id');
    picIds.push(id);
    await (await form.$('input[data-up=explain_image]')).setInputFiles(__dirname + '/sample.jpg');
    await admin.waitForSelector(`form.station[data-id="${id}"] .k-solve >> text=הועלתה`, { timeout: 15000 });
    await Promise.all([admin.waitForResponse((x) => x.url().endsWith('/admin_overview')),
      admin.waitForResponse((x) => x.url().endsWith('/admin_save_station') && x.ok()), (await form.$('button[type=submit]')).click()]);
    await admin.waitForTimeout(200);
  }
  const pics = (await api('admin_overview', { p_pw: PW })).stations.filter((s) => picIds.includes(String(s.id)));
  assert(pics.length === 2 && pics.every((s) => /^stations\//.test(s.explain_image)) && pics.some((s) => s.explanation === 'הסבר לבדיקה'),
    'a picture for the "נכון!" window is uploaded and saved from the station form (the explanation stays)');
  const photoPic = await admin.$('form.station[data-kind=photo] .k-solve');
  if (photoPic) assert(!(await photoPic.isVisible()), 'a photo task has no "נכון!" picture field (the judge approves it)');
  await admin.screenshot({ path: SHOTS + '/27-admin-explain-picture.png', fullPage: true });
  await admin.click('text=ניהול המשחק');
  await admin.waitForSelector('#start');

  await admin.click('#start');
  await admin.waitForSelector('text=רץ');
  assert(true, 'admin started the game');

  // registration closed after start
  let closed = false;
  try { await api('join_team', { p_name: 'מאחרים', p_pin: '1234', p_create: true }); } catch (e) { closed = /REGISTRATION_CLOSED/.test(e.message); }
  assert(closed, 'new teams cannot register after the start');

  // --- routes: rotated starts
  let ov = await api('admin_overview', { p_pw: PW });
  const n = ov.stations.filter((s) => s.active).length;
  const starts = ov.teams.map((t) => t.route[0]);
  const counts = {}; starts.forEach((s) => counts[s] = (counts[s] || 0) + 1);
  assert(Object.keys(counts).length === n && Math.max(...Object.values(counts)) === 2, `11 teams spread over ${n} starting stations (1-2 per station): ${JSON.stringify(Object.values(counts))}`);
  assert(ov.teams.every((t) => new Set(t.route).size === n), `every route visits all ${n} stations once`);

  const team = ov.teams.find((t) => t.name === 'המכבים המהירים');
  const st = Object.fromEntries(ov.stations.map((s) => [s.id, s]));
  await tv.waitForTimeout(2500);
  await tv.screenshot({ path: SHOTS + '/11-tv-live-start.png' });

  // --- phone 1 plays the whole route
  await p1.waitForSelector('text=החידה שמובילה לתחנה 1', { timeout: 6000 });
  await shot(p1, '03-first-riddle.png');
  assert(true, 'phone picked up the start by itself and shows the first location riddle');

  // scanning a station that is not ours
  await p1.goto(BASE + '?s=' + st[team.route[3]].token);
  await p1.waitForSelector('text=זה לא הקוד שאתם מחפשים');
  assert(true, 'a QR from later in the route does not open its question');
  await p1.goto(BASE + '?s=deadbeef');
  await p1.waitForSelector('text=הקוד הזה לא מוכר');
  await p1.goto(BASE);

  const secret1 = await p1.evaluate(() => JSON.parse(localStorage.race_team).secret);
  let lockTested = false, choiceWrongTested = false;
  for (let i = 0; i < team.route.length; i++) {
    const s = st[team.route[i]];
    const tag = `${i + 1}-${s.kind}`;
    await p1.waitForSelector(`text=החידה שמובילה לתחנה ${i + 1}`);

    // the location riddle: a picture, an answer box
    if (s.riddle_image) {
      const w = await p1.$eval('#mainCard .imgbtn img', (im) => im.complete ? im.naturalWidth : 0);
      assert(w > 0, `riddle picture shows (${s.riddle_image}, ${w}px wide)`);
      await shot(p1, `30-riddle-picture.png`, true);
      await p1.click('#mainCard .imgbtn');
      await p1.waitForSelector('.modal .m-img');
      await shot(p1, '31-riddle-picture-zoom.png');
      await closeModal(p1);
      assert(true, 'tapping the riddle picture opens it large, and the window closes');
    }
    if (s.riddle_answers && s.riddle_answers.length) {
      await p1.fill('#riddleAns', 'נחושת'); await p1.click('#riddleSend');
      await modalTitle(p1, 'לא נכון!');
      await shot(p1, '32-riddle-box-wrong.png');
      await p1.keyboard.press('Escape');
      await p1.waitForSelector('.modal', { state: 'detached' });
      assert(await p1.evaluate(() => document.activeElement.id === 'riddleAns'), 'riddle box: wrong answer pops "לא נכון!", Escape closes it and the focus goes back to the box');
      await p1.fill('#riddleAns', ' ' + s.riddle_answers[0] + '! '); await p1.click('#riddleSend');
      await p1.waitForSelector('text=✅ נכון! עכשיו רוצו');
      await shot(p1, '33-riddle-box-right.png');
      assert(true, 'riddle box accepts the right answer and tells the team to run');
    }

    await p1.goto(BASE + '?s=' + s.token);
    if (s.kind === 'photo') {
      await p1.waitForSelector('text=משימת צילום');
      await shot(p1, '05-photo-task.png');
      await p1.setInputFiles('#photo', __dirname + '/sample.jpg');
      await p1.click('#sendPhoto');
      await p1.waitForSelector('text=מחכים לאישור השופט');
      await p1.waitForTimeout(300);
      await shot(p1, '05b-photo-waiting.png');
      await noNetErr(p1, 'waiting for the judge');
      assert(true, 'after sending a photo the team waits for the judge (no next riddle yet)');
      await admin.click('text=ניהול המשחק');
      await admin.waitForSelector('#photoAlert:not(.hidden)', { timeout: 15000 });
      await admin.screenshot({ path: SHOTS + '/25-admin-alert.png' });
      assert((await admin.title()).includes('📸'), 'admin page shows a banner and a tab title alert when the photo arrives');
      await admin.click('#goPhotos');
      await admin.waitForSelector('[data-no]:enabled');
      await admin.screenshot({ path: SHOTS + '/21-admin-judge.png' });
      await admin.click('[data-no]');
      await p1.waitForSelector('text=השופט לא אישר את התמונה', { timeout: 10000 });
      await shot(p1, '05c-photo-rejected.png');
      assert(true, 'rejecting the photo asks the team to retake it');
      await p1.setInputFiles('#photo', __dirname + '/sample.jpg');
      await p1.click('#sendPhoto');
      await p1.waitForSelector('text=מחכים לאישור השופט');
      await admin.waitForSelector('[data-ok]:enabled', { timeout: 15000 });
      await admin.click('[data-ok]');
      await p1.waitForSelector('text=השופט אישר את התמונה', { timeout: 10000 });
      assert(true, 'approving the photo shows the team its next riddle by itself');
      await admin.click('text=ניהול המשחק');
    } else if (s.kind === 'choice') {
      await p1.waitForSelector('.opt');
      const total = s.rounds.length;
      for (let r = 0; r < total; r++) {
        if (total > 1) await p1.waitForSelector(`text=סדרה ${r + 1} מתוך ${total}`);
        if (r === 0) await shot(p1, `40-choice-${tag}.png`, true);
        const right = s.rounds[r].correct;
        if (!choiceWrongTested && !s.penalty_first && !s.penalty_next) {
          await p1.click(`.opt[data-i="${(right + 1) % s.rounds[r].options.length}"]`);
          await modalTitle(p1, 'לא נכון!');
          await shot(p1, '41-choice-wrong.png');
          await closeModal(p1);
          assert(await p1.isEnabled('.opt'), 'a wrong pick pops "לא נכון!" and, with no penalty, the team can pick again at once');
          choiceWrongTested = true;
        }
        await p1.click(`.opt[data-i="${right}"]`);
        const explain = (s.rounds[r].explain || '').replace(/^\s*נכון\s*[!.]?\s*/, '');
        const picture = r === total - 1 && s.explain_image;
        if (r < total - 1 || explain || picture) {
          await modalTitle(p1, 'נכון!');
          if (explain) assert((await p1.textContent('#mBody')).includes(explain.slice(0, 20)), `right pick pops "נכון!" with its explanation (round ${r + 1})`);
          if (picture) await pictureInWindow(`after the last right pick of ${tag}`, '44-choice-right-picture.png');
          if (r === 0) await shot(p1, `42-choice-right-${tag}.png`);
          await closeModal(p1);
        }
      }
      if (total > 1) assert(true, `series of ${total} questions solved one after another`);
    } else {
      await p1.waitForSelector('#answer');
      if (s.image) {
        const w = await p1.$eval('#mainCard .imgbtn img', (im) => im.complete ? im.naturalWidth : 0);
        assert(w > 0, `task picture shows (${w}px wide)`);
      }
      await shot(p1, `50-text-${tag}.png`, true);
      if (s.hint) {
        await p1.click('#hintBtn');
        await modalTitle(p1, 'רמז');
        assert((await p1.textContent('#mBody')).includes(s.hint), 'the hint button opens the hint in a window');
        await shot(p1, '51-hint.png');
        await p1.keyboard.press('Tab'); // focus stays inside the window
        assert(await p1.evaluate(() => !!document.activeElement.closest('.modal')), 'keyboard focus is kept inside the window');
        await p1.keyboard.press('Escape');
        await p1.waitForSelector('.modal', { state: 'detached' });
        assert(await p1.evaluate(() => document.activeElement.id === 'hintBtn'), 'Escape closes the hint and the focus returns to the hint button');
      }
      if (!lockTested && s.penalty_first > 0) {
        await p1.fill('#answer', 'תשובה לא נכונה'); await p1.click('#sendAnswer');
        await modalTitle(p1, 'לא נכון!');
        const t0 = Date.now();
        const r = await api('submit_answer', { p_secret: secret1, p_token: s.token, p_answer: s.answers[0] });
        assert(r.result === 'locked', 'server refuses even a right answer during the lock');
        // the admin releases the lock before it runs out by itself
        await Promise.all([admin.waitForResponse((x) => x.url().endsWith('/admin_team')), admin.click('text=שחרור נעילה')]);
        const lockedNow = (await api('admin_overview', { p_pw: PW })).teams.find((t) => t.name === 'המכבים המהירים').locked_until;
        assert(lockedNow === null && Date.now() - t0 < s.penalty_first * 1000, `admin "release lock" button unlocks the team (${Date.now() - t0}ms after the miss)`);
        assert((await p1.textContent('#mBody')).includes('אפשר לנסות שוב בעוד'), 'a wrong answer pops "לא נכון!" with the waiting time');
        await shot(p1, '52-text-wrong.png');
        await closeModal(p1);
        assert(!(await p1.isEnabled('#answer')) && await p1.isVisible('#lockBox'), `the phone counts down the ${s.penalty_first}s wait`);
        await shot(p1, '04-locked.png');
        await p1.reload();
        await p1.waitForSelector('#answer:enabled');
        lockTested = true;
      }
      // answer with decoration to test normalising
      const a = s.answers[s.answers.length - 1];
      const typed = /^\d+$/.test(a) ? `התשובה היא ${a}!` : ` ${a.toUpperCase()}. `;
      await p1.fill('#answer', typed); await p1.click('#sendAnswer');
      if (s.explanation || s.explain_image) {
        await modalTitle(p1, 'נכון!');
        if (s.explanation) assert((await p1.textContent('#mBody')).includes(s.explanation), 'a right answer to an open question pops "נכון!" with its explanation');
        if (s.explain_image) await pictureInWindow(`after the right answer to ${tag}`, '54-text-right-picture.png');
        await shot(p1, '53-text-right-explained.png');
        await closeModal(p1);
      }
    }
    const label = i + 1 < team.route.length ? `החידה שמובילה לתחנה ${i + 2}` : 'סוף המסלול';
    await p1.waitForSelector(`text=${label}`);
    await noNetErr(p1, `after station ${tag}`);
    if (i === 1) await shot(p1, '06-correct-next.png');
    if (i === 3) {
      // the other phone of the team follows along
      await p2.reload();
      await p2.waitForSelector(`text=תחנות שהושלמו: 4 מתוך ${n}`);
      await shot(p2, '07-teammate-phone.png');
      assert(true, `teammate's phone shows the shared progress (4/${n})`);
      // advance a few other teams for a nicer board
      ov = await api('admin_overview', { p_pw: PW });
      for (const [k, nm] of names.entries()) {
        const t = ov.teams.find((x) => x.name === nm);
        for (let j = 0; j < (k % (n - 1)) + 1; j++) await solve(secrets[nm], st[t.route[j]]);
      }
      await tv.waitForTimeout(2500);
      await tv.screenshot({ path: SHOTS + '/12-tv-live.png' });
    }
  }
  assert(true, `phone solved all ${n} stations in its own order`);
  await shot(p1, '08-final-message.png', true);

  // scanning an already solved station
  await p1.goto(BASE + '?s=' + st[team.route[0]].token);
  await p1.waitForSelector('text=את התחנה הזאת כבר פתרתם');

  // another team scanning the finish early
  const early = await api('scan', { p_secret: secrets['לביבות'], p_token: ov.settings.finish_token });
  assert(early.scan.status === 'finish_early', 'finish QR does not count for a team that has stations left');

  // a stale pick: a teammate's phone already moved the series on
  const series = ov.stations.find((s) => s.kind === 'choice' && s.rounds.length > 1);
  ov = await api('admin_overview', { p_pw: PW });
  const t5 = series && ov.teams.find((x) => !['סביבונים', 'המכבים המהירים'].includes(x.name) && x.route.indexOf(series.id) >= x.step);
  if (t5) {
    for (let step = t5.step; t5.route[step] !== series.id; step++) await solve(secrets[t5.name], st[t5.route[step]]);
    const stale = await api('submit_choice', { p_secret: secrets[t5.name], p_token: series.token, p_round: 1, p_choice: series.rounds[1].correct });
    assert(stale.result === 'stale', 'a pick for a later round of a series is ignored (the phone is out of date)');
    const next = await api('submit_choice', { p_secret: secrets[t5.name], p_token: series.token, p_round: 0, p_choice: series.rounds[0].correct });
    assert(next.result === 'next_round' && next.scan.choice.round === 1 && !JSON.stringify(next.scan).includes('"correct"'),
      'a right pick moves the series to its next question, and the answers never reach the phone');
  }

  // blackout
  await admin.click('[data-m=blackout]');
  await tv.waitForTimeout(2500);
  await tv.screenshot({ path: SHOTS + '/13-tv-blackout.png' });
  const board = await api('board');
  assert(board.mode === 'blackout' && board.teams.length === 0, 'blackout sends no progress data to the TV at all');

  // finish
  await p1.goto(BASE + '?s=' + ov.settings.finish_token);
  await p1.waitForSelector('text=סיימתם!');
  await shot(p1, '09-finished.png');
  assert(true, 'finish QR stops the clock');

  // second team: solve the rest via API, then scan finish
  const sv = ov.teams.find((x) => x.name === 'סביבונים');
  for (let j = 1; j < n; j++) await solve(secrets['סביבונים'], st[sv.route[j]]);
  const fin2 = await api('scan', { p_secret: secrets['סביבונים'], p_token: ov.settings.finish_token });
  assert(fin2.stage === 'finished', 'second team finished too');

  // uploads were made flaky (first attempt fails), so this also checks the retry
  ov = await api('admin_overview', { p_pw: PW });
  const mine = ov.photos.filter((p) => p.team === 'המכבים המהירים');
  assert(mine.length === 2 && mine.every((p) => p.uploaded) && mine.some((p) => p.verdict === 'rejected') && mine.some((p) => p.verdict === 'ok'),
    'both photos (rejected + approved) uploaded despite a failed first upload attempt');

  await admin.click('text=ניהול המשחק');
  await admin.waitForTimeout(800);
  await admin.screenshot({ path: SHOTS + '/22-admin-running.png', fullPage: true });
  await admin.click('[data-m=results]');
  await tv.waitForTimeout(2500);
  await tv.screenshot({ path: SHOTS + '/14-tv-results.png' });
  const res = await api('board');
  assert(res.teams[0].finished && res.teams[1].finished, 'results list finished teams first');

  // --- stations page
  await admin.click('text=תחנות וחידות');
  await admin.waitForSelector('form.station');
  await admin.waitForTimeout(500);
  await admin.screenshot({ path: SHOTS + '/23-admin-stations.png', fullPage: true });
  const before = JSON.stringify((await api('admin_overview', { p_pw: PW })).stations);
  // saving every form untouched changes nothing
  for (let k = 0; k < n; k++) {
    const f = (await admin.$$('form.station'))[k];
    await Promise.all([admin.waitForResponse((x) => x.url().endsWith('/admin_overview')),
      admin.waitForResponse((x) => x.url().endsWith('/admin_save_station') && x.ok()), (await f.$('button[type=submit]')).click()]);
    await admin.waitForTimeout(200);
  }
  const after = JSON.stringify((await api('admin_overview', { p_pw: PW })).stations);
  assert(before === after, 'saving every station form without changes keeps every field as it was (texts, answers, choices, pictures, hints, penalties)');

  // edit a question
  let f = (await admin.$$('form.station'))[0];
  await (await f.$('textarea[name=question]')).fill('שאלה חדשה לבדיקה');
  await (await f.$('button[type=submit]')).click();
  await admin.waitForSelector('text=התחנה נשמרה');
  ov = await api('admin_overview', { p_pw: PW });
  assert(ov.stations.some((s) => s.question === 'שאלה חדשה לבדיקה'), 'station text edited from the admin page');

  // a multiple-choice station without a marked answer is refused
  f = await admin.$('form.station[data-kind=choice]');
  const roundsBox = await f.$('textarea[name=rounds]');
  const roundsText = await roundsBox.inputValue();
  assert(roundsText.includes('*'), 'the choices show with the right one marked by *');
  await roundsBox.fill(roundsText.replace(/\*\s*/g, ''));
  await (await f.$('button[type=submit]')).click();
  await admin.waitForSelector('text=בדיוק אחת מסומנת בכוכבית');
  assert(true, 'choices with no * are refused with a clear message');
  await admin.waitForTimeout(300);

  // a "נכון! ..." line typed among the options was most likely meant for the "נכון!" window: ask first
  const fcid = await f.getAttribute('data-id');
  const roundsSaved = JSON.stringify(ov.stations.find((s) => String(s.id) === fcid).rounds);
  acceptDialogs = false;
  await roundsBox.fill(roundsText + '\nנכון! השחקן לבדיקה.');
  await (await f.$('button[type=submit]')).click();
  await admin.waitForTimeout(600);
  acceptDialogs = true;
  const roundsNow = JSON.stringify((await api('admin_overview', { p_pw: PW })).stations.find((s) => String(s.id) === fcid).rounds);
  assert(dialogs.some((m) => m.includes('נכון! השחקן לבדיקה') && m.includes('הסבר:')) && roundsNow === roundsSaved,
    'a "נכון! ..." line among the options asks first (start it with "הסבר:"), and Cancel saves nothing');

  // an admin page from before the "נכון!" picture existed does not send it: the picture stays
  const withPic = ov.stations.find((s) => s.explain_image);
  const { explain_image: keptPic, ...oldPage } = withPic;
  await api('admin_save_station', { p_pw: PW, p_station: oldPage });
  const again = (await api('admin_overview', { p_pw: PW })).stations.find((s) => s.id === withPic.id);
  assert(JSON.stringify(again) === JSON.stringify(withPic), 'saving from an older admin page (no picture field) keeps the "נכון!" picture and every other field');
  await api('admin_save_station', { p_pw: PW, p_station: { ...withPic, explain_image: '' } });
  assert(!(await api('admin_overview', { p_pw: PW })).stations.find((s) => s.id === withPic.id).explain_image, 'removing the "נכון!" picture in the form clears it');
  await api('admin_save_station', { p_pw: PW, p_station: withPic });

  // upload a picture to a task
  await admin.click('text=תחנות וחידות');
  await admin.waitForSelector('form.station');
  f = (await admin.$$('form.station'))[0];
  const fid = await f.getAttribute('data-id');
  await (await f.$('input[data-up=image]')).setInputFiles(__dirname + '/sample.jpg');
  await admin.waitForSelector(`form.station[data-id="${fid}"] >> text=הועלתה`, { timeout: 15000 });
  await (await f.$('button[type=submit]')).click();
  await admin.waitForSelector('text=התחנה נשמרה');
  ov = await api('admin_overview', { p_pw: PW });
  const up = ov.stations.find((s) => String(s.id) === fid).image;
  const got = await fetch(BASE + 'storage/v1/object/public/photos/' + up);
  assert(/^stations\//.test(up) && got.ok, `a task picture uploaded from the admin page is stored and served (${up})`);
  await admin.waitForSelector(`form.station[data-id="${fid}"] .thumb:not(.hidden)`);
  await admin.screenshot({ path: SHOTS + '/26-admin-station-picture.png' });

  await admin.click('text=קודי QR להדפסה');
  await admin.waitForSelector('.qrcard svg');
  await admin.screenshot({ path: SHOTS + '/24-admin-qr.png' });
  assert((await admin.$$('.qrcard')).length === n + 2, `${n} station QRs + finish QR + join QR`);

  assert(errors.length === 0, 'no JavaScript errors on any page' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log('ALL PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
