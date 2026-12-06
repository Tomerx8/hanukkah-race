// End-to-end run of a full game against the local mock. Screens go to ./shots (or $SHOTS).
// Works with any station content: the answers are read from the admin overview.
const { chromium, devices } = require('playwright');
const fs = require('fs');
const BASE = 'http://localhost:8080/';
const SHOTS = process.env.SHOTS || __dirname + '/shots';

fs.mkdirSync(SHOTS, { recursive: true });
const PW = 'chanuka1';
const PEN = 4;   // seconds of waiting per hint in this test (the game's default is 15)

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
  // A hint asks first ("לפתוח את הרמז?"); agree, and the hint shows.
  const openHint = async (btn, text) => {
    await p1.click(btn);
    await modalTitle(p1, 'לפתוח את הרמז?');
    await p1.click('#mClose');
    await modalTitle(p1, 'רמז');
    return (await p1.textContent('#mBody')).includes(text);
  };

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

  // 9 more teams via API -> 10 teams
  const names = ['סביבונים', 'לביבות', 'הפכים', 'נס גדול', 'השמש', 'סופגניות', 'יהודה', 'החשמונאים', 'נרות'];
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
  // the page reloads its data after a save and draws the forms again: wait for that before the next step
  await Promise.all([admin.waitForResponse((x) => x.url().endsWith('/admin_overview')),
    admin.waitForResponse((x) => x.url().endsWith('/admin_save_station') && x.ok()), (await tf.$('button[type=submit]')).click()]);
  await admin.waitForTimeout(250);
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

  // Change one station's form and save it (the page reloads its data after a save).
  const saveStation = async (id, change) => {
    const form = await admin.waitForSelector(`form.station[data-id="${id}"]`);
    await change(form);
    await Promise.all([admin.waitForResponse((x) => x.url().endsWith('/admin_overview')),
      admin.waitForResponse((x) => x.url().endsWith('/admin_save_station') && x.ok()), (await form.$('button[type=submit]')).click()]);
    await admin.waitForTimeout(250);
  };
  let ov0 = await api('admin_overview', { p_pw: PW });
  const byPos = [...ov0.stations].sort((a, b) => a.position - b.position || a.id - b.id);

  // --- hints: the wait for each hint is set on the stations page
  assert(await admin.inputValue('#hintPen') === String(ov0.settings.hint_penalty_sec), `the stations page shows the wait for a hint (${ov0.settings.hint_penalty_sec}s)`);
  await admin.fill('#hintPen', String(PEN));
  await Promise.all([admin.waitForResponse((x) => x.url().endsWith('/admin_save_settings') && x.ok()), admin.click('#saveHintPen')]);
  await admin.waitForSelector(`text=נשמר: ${PEN} שניות לכל רמז`);
  await admin.waitForTimeout(300);
  assert((await api('admin_overview', { p_pw: PW })).settings.hint_penalty_sec === PEN, `the wait for a hint is changed there (${PEN}s for this test)`);

  // H: an open question with a riddle hint and a task hint (both at one station: the waits add up).
  // M: a station whose riddle hint appears only after a right answer in the riddle's box.
  const H = byPos.find((x) => x.active && x.kind === 'text' && x.hint) || byPos.find((x) => String(x.id) === tfid);
  const M = byPos.find((x) => x.active && x.id !== H.id && x.kind !== 'photo' && (x.riddle_answers || []).length)
         || byPos.find((x) => x.active && x.id !== H.id && x.kind !== 'photo');
  const RH = 'רמז לחידת המיקום לבדיקה', TH = 'רמז למשימה לבדיקה', MH = 'רמז שמופיע רק אחרי התשובה';
  await saveStation(H.id, async (f) => {
    await (await f.$('textarea[name=riddle_hint]')).fill(RH);
    if (!H.hint) await (await f.$('textarea[name=hint]')).fill(TH);
  });
  await saveStation(M.id, async (f) => {
    if (!(M.riddle_answers || []).length) await (await f.$('textarea[name=riddle_answers]')).fill('תשובה לבדיקה');
    await (await f.$('textarea[name=riddle_hint]')).fill(MH);
    await (await f.$('input[name=riddle_hint_after_answer]')).check();
  });
  ov0 = await api('admin_overview', { p_pw: PW });
  const sH = ov0.stations.find((x) => x.id === H.id), sM = ov0.stations.find((x) => x.id === M.id);
  assert(sH.riddle_hint === RH && sH.hint && !sH.riddle_hint_after_answer && sM.riddle_hint === MH && sM.riddle_hint_after_answer === true,
    'a riddle hint, and the mark "show it only after a right answer", are saved from the station form');
  await (await admin.$(`form.station[data-id="${M.id}"]`)).screenshot({ path: SHOTS + '/28-admin-station-form.png' });

  // D: a plain station turned off before the start
  const photoSt = byPos.find((x) => x.kind === 'photo');
  const roles = new Set([Number(tfid), Number(picIds[1]), photoSt && photoSt.id, H.id, M.id]);
  const D = byPos.filter((x) => x.active && !roles.has(x.id) && !x.riddle_image).pop();
  if (D) {
    await saveStation(D.id, async (f) => (await f.$('input[name=active]')).uncheck());
    assert(!(await api('admin_overview', { p_pw: PW })).stations.find((x) => x.id === D.id).active
      && await admin.isVisible(`form.station[data-id="${D.id}"] .pill.bad`), `unchecking "פעילה" turns a station off ("${D.name}")`);
  }
  // "לא ברצף עם": a pair of stations no team goes between directly
  const usable = byPos.filter((x) => x.active && (!D || x.id !== D.id));
  const X = photoSt && usable.includes(photoSt) ? photoSt : usable[0];
  const Y = usable.find((x) => x.id === Number(tfid) && x.id !== X.id) || usable.find((x) => x.id !== X.id);
  await saveStation(X.id, async (f) => (await f.$(`input[name=apart][value="${Y.id}"]`)).check());
  ov0 = await api('admin_overview', { p_pw: PW });
  assert(ov0.stations.find((x) => x.id === X.id).apart.includes(Y.id) && ov0.stations.find((x) => x.id === Y.id).apart.includes(X.id)
    && await admin.isChecked(`form.station[data-id="${Y.id}"] input[name=apart][value="${X.id}"]`),
    '"לא ברצף עם" marks the pair on both stations, and both forms show it');

  await admin.click('text=ניהול המשחק');
  await admin.waitForSelector('#start');
  // a start station picked by hand for one team
  const me0 = ov0.teams.find((t) => t.name === 'המכבים המהירים');
  await Promise.all([admin.waitForResponse((x) => x.url().endsWith('/admin_team') && x.ok()),
    admin.selectOption(`select[data-start="${me0.id}"]`, String(H.id))]);
  await admin.waitForTimeout(300);
  assert((await api('admin_overview', { p_pw: PW })).teams.find((t) => t.id === me0.id).start_station === H.id, 'the admin picks a start station for a team');

  const [startResp] = await Promise.all([admin.waitForResponse((x) => x.url().endsWith('/admin_start')), admin.click('#start')]);
  const started = await startResp.json();
  await admin.waitForSelector('text=רץ');
  assert(started.ok, `admin started the game (routes drawn in ${started.ms}ms, level ${started.level})`);

  // registration closed after start
  let closed = false;
  try { await api('join_team', { p_name: 'מאחרים', p_pin: '1234', p_create: true }); } catch (e) { closed = /REGISTRATION_CLOSED/.test(e.message); }
  assert(closed, 'new teams cannot register after the start');

  // --- routes: a random order for every team, under the rules
  let ov = await api('admin_overview', { p_pw: PW });
  const activeIds = ov.stations.filter((s) => s.active).map((s) => s.id);
  const n = activeIds.length;
  const routes = ov.teams.map((t) => t.route), T = routes.length;
  assert(T === 10 && routes.every((r) => r.length === n && activeIds.every((id) => r.includes(id))), `each of the ${T} teams has a route through the ${n} active stations`);
  if (D) assert(routes.every((r) => !r.includes(D.id)), 'no route goes to the station that is off');
  assert(new Set(routes.map(String)).size === T, 'no two teams have the same order');
  const apartOf = Object.fromEntries(ov.stations.map((s) => [s.id, s.apart || []]));
  assert(routes.every((r) => r.every((x, k) => k === 0 || !apartOf[r[k - 1]].includes(x))), 'no route has a "לא ברצף" pair one right after the other');
  assert(ov.teams.find((t) => t.id === me0.id).route[0] === H.id, 'the start station picked by hand is kept');
  const cap = Math.ceil(T / n);
  let spreadOk = true, convoyOk = true;
  for (let k = 0; k < n; k++) {
    const c = {}; routes.forEach((r) => c[r[k]] = (c[r[k]] || 0) + 1);
    if (Math.max(...Object.values(c)) > cap) spreadOk = false;
    const pairs = k < n - 1 ? routes.map((r) => r[k] + '>' + r[k + 1]) : [];
    if (new Set(pairs).size !== pairs.length) convoyOk = false;
  }
  if (started.level === 1) {
    assert(spreadOk, `at every stage at most ${cap} teams look for the same station`);
    assert(convoyOk, 'teams at the same station at the same time go on to different stations');
  } else assert(true, `the routes needed relaxed rules (level ${started.level})`);
  if (D) {
    let refused = false;
    try { await api('admin_save_station', { p_pw: PW, p_station: { ...ov.stations.find((s) => s.id === D.id), active: true } }); } catch (e) { refused = /ACTIVE_WHILE_RUNNING/.test(e.message); }
    assert(refused, 'a station cannot be turned on or off in the middle of a game');
  }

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
  const hintsAt = {};   // hints this team opened, by station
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
    if (s.id === H.id) {
      // the riddle's hint asks first; "ביטול" opens nothing
      await p1.click('#riddleHintBtn');
      await modalTitle(p1, 'לפתוח את הרמז?');
      assert((await p1.textContent('#mBody')).includes(`${PEN} שניות`), 'the riddle hint asks first, and says how long the wait will be');
      await shot(p1, '34-riddle-hint-ask.png');
      await p1.click('#mCancel');
      await p1.waitForSelector('.modal', { state: 'detached' });
      assert((await api('admin_overview', { p_pw: PW })).teams.find((t) => t.id === me0.id).hints === 0, '"ביטול" opens nothing');
      assert(await openHint('#riddleHintBtn', RH), 'agreeing opens the riddle hint');
      await shot(p1, '35-riddle-hint.png');
      await closeModal(p1);
      hintsAt[s.id] = (hintsAt[s.id] || 0) + 1;
    }
    if (s.riddle_answers && s.riddle_answers.length) {
      const hintAfter = s.riddle_hint_after_answer && s.riddle_hint;
      if (hintAfter) {
        const early = await api('open_hint', { p_secret: secret1, p_which: 'riddle' });
        assert(!(await p1.$('#riddleHintBtn')) && early.result === 'stale' && !early.hint, 'a riddle hint marked "only after a right answer" is hidden before the answer (and the server keeps it)');
      }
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
      if (hintAfter) {
        await p1.waitForSelector('#riddleHintBtn');
        assert(await openHint('#riddleHintBtn', s.riddle_hint), '...and its hint button appears after the right answer, and opens');
        await shot(p1, '36-hint-after-answer.png');
        await closeModal(p1);
        hintsAt[s.id] = (hintsAt[s.id] || 0) + 1;
      }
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
        assert(await openHint('#hintBtn', s.hint), 'the task hint asks first, then opens in a window');
        hintsAt[s.id] = (hintsAt[s.id] || 0) + 1;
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
    if (hintsAt[s.id]) {
      // the wait for the hints: no next riddle, and its QR does not open meanwhile
      const k = hintsAt[s.id];
      const nextTok = i + 1 < team.route.length ? st[team.route[i + 1]].token : ov.settings.finish_token;
      const during = await api('scan', { p_secret: secret1, p_token: nextTok });
      assert(during.stage === 'hold' && during.scan.status === 'hold' && !during.riddle && during.hold_left <= k * PEN,
        `${k === 1 ? 'one hint' : k + ' hints'} at this station: ${k * PEN}s of waiting before the next riddle, and the next QR does not open meanwhile`);
      await p1.waitForSelector('text=זמן ההמתנה של הרמז');
      assert((await p1.textContent('#mainCard')).includes(k === 1 ? 'רמז אחד' : `${k} רמזים`), 'the phone counts down the wait and says why');
      await shot(p1, `37-hold-${k}.png`);
    }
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
  assert(Object.keys(hintsAt).length === 2 && (await api('admin_overview', { p_pw: PW })).teams.find((t) => t.id === me0.id).hints === 3,
    'the admin page counts the 3 hints the team opened');
  await shot(p1, '08-final-message.png', true);

  // scanning an already solved station
  await p1.goto(BASE + '?s=' + st[team.route[0]].token);
  await p1.waitForSelector('text=את התחנה הזאת כבר פתרתם');

  // another team scanning the finish early
  const early = await api('scan', { p_secret: secrets['לביבות'], p_token: ov.settings.finish_token });
  assert(early.scan.status === 'finish_early', 'finish QR does not count for a team that has stations left');

  // a stale pick: a teammate's phone already moved the series on
  const series = ov.stations.find((s) => s.active && s.kind === 'choice' && s.rounds.length > 1);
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

  // --- "קריאה לכל הצוותים": a game with a time limit calls every team back
  ov = await api('admin_overview', { p_pw: PW });
  const camSt = ov.stations.find((s) => s.active && s.kind === 'photo');
  // one team sends a photo just before the call: the judge can still approve it afterwards
  const tp = camSt && ov.teams.find((x) => !x.finished_at && x.route.indexOf(camSt.id) >= x.step && x.route.indexOf(camSt.id) < n - 1 && (!t5 || x.id !== t5.id));
  let pendingPhoto = null;
  if (tp) {
    for (let step = tp.step; tp.route[step] !== camSt.id; step++) await solve(secrets[tp.name], st[tp.route[step]]);
    pendingPhoto = (await api('submit_photo', { p_secret: secrets[tp.name], p_token: camSt.token })).photo_id;
  }
  ov = await api('admin_overview', { p_pw: PW });
  const away = ov.teams.filter((x) => !x.finished_at && x.step < n && (!tp || x.id !== tp.id) && (!t5 || x.id !== t5.id));
  const [tr, other, allDone] = away;
  // one team does every station before the call: it finishes as usual, and its time counts
  for (let step = allDone.step; step < n; step++) await solve(secrets[allDone.name], st[allDone.route[step]]);
  const phone3 = await browser.newContext({ ...devices['iPhone 13'] });
  phone3.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)));
  const p3 = await phone3.newPage();
  await p3.goto(BASE);
  await p3.evaluate(([secret, name]) => localStorage.setItem('race_team', JSON.stringify({ secret, name })), [secrets[tr.name], tr.name]);
  await p3.goto(BASE + '?s=' + st[tr.route[tr.step]].token);
  await p3.waitForSelector(`text=תחנה ${tr.step + 1}:`);
  await admin.click('text=ניהול המשחק');
  await admin.waitForSelector('#recall');
  await Promise.all([admin.waitForResponse((x) => x.url().endsWith('/admin_recall') && x.ok()), admin.click('#recall')]);
  await admin.waitForSelector('#unrecall');
  assert(dialogs.some((m) => m.includes('לקרוא לכל הצוותים לחזור?') && m.includes('לא צריכים לסרוק') && m.includes('הזמן לא קובע')), 'the admin asks before calling every team back, and says how the ranking works then');
  await admin.waitForTimeout(300);
  await admin.screenshot({ path: SHOTS + '/29-admin-recall.png' });
  // the phone of a team that is in the middle of a task: it finds out by itself
  await modalTitle(p3, 'קריאה לכל הצוותים');
  await shot(p3, '60-recall-window.png');
  await closeModal(p3);
  const recallText = await p3.textContent('#app');
  assert(recallText.includes('הזמן נגמר') && recallText.includes('אין צורך לסרוק את קוד הסיום') && recallText.includes('כל הצוותים נקראו לחזור')
    && recallText.includes(`תחנות שהושלמו: ${tr.step} מתוך ${n}`) && !(await p3.$('#answer, .opt, #sendPhoto, .scanhint')),
    'a phone in the middle of a task pops "קריאה לכל הצוותים" by itself: stop, come back, no finish code; its task closes');
  await shot(p3, '61-recall-phone.png', true);
  const clock1 = await p3.textContent('#timer');
  await p3.waitForTimeout(1600);
  assert(await p3.textContent('#timer') === clock1, `its clock stopped at the call (${clock1})`);
  await p3.goto(BASE + '?s=' + ov.settings.finish_token);
  await p3.waitForSelector('text=אין צורך לסרוק את קוד הסיום:');
  await p3.waitForTimeout(800);
  assert(!(await p3.$('text=סיימתם!')) && !(await p3.$('.modal')), 'scanning the finish code anyway changes nothing and says why; the window popped only once');
  await shot(p3, '62-recall-finish-code.png');
  const oTok = st[other.route[other.step]].token;
  const o1 = await api('scan', { p_secret: secrets[other.name], p_token: oTok });
  const o2 = await api('submit_answer', { p_secret: secrets[other.name], p_token: oTok, p_answer: 'x' });
  const o3 = await api('scan', { p_secret: secrets[other.name], p_token: ov.settings.finish_token });
  assert(o1.stage === 'recalled' && o1.recall_at && o1.scan.status === 'recalled' && o2.result === 'stale' && o3.scan.status === 'recalled_finish' && !o3.finished_at,
    'every team with stations left stops: its stations stay closed, and the finish code does not count for it');
  if (pendingPhoto) {
    await api('admin_judge', { p_pw: PW, p_photo_id: pendingPhoto, p_verdict: 'ok', p_penalty_sec: 0 });
    const tpNow = (await api('admin_overview', { p_pw: PW })).teams.find((x) => x.id === tp.id);
    assert(tpNow.step === ov.teams.find((x) => x.id === tp.id).step + 1 && tpNow.stage === 'recalled', 'a photo sent before the call still counts when the judge approves it');
  }
  // cancel, and call again
  await Promise.all([admin.waitForResponse((x) => x.url().endsWith('/admin_recall') && x.ok()), admin.click('#unrecall')]);
  await admin.waitForSelector('#recall');
  const back = await api('scan', { p_secret: secrets[other.name], p_token: oTok });
  assert(back.stage === 'riddle' && !back.recall_at && back.scan.status === 'question', '"ביטול הקריאה" lets the teams go on from where they stopped');
  await Promise.all([admin.waitForResponse((x) => x.url().endsWith('/admin_recall') && x.ok()), admin.click('#recall')]);
  await admin.waitForSelector('#unrecall');
  const ad = await api('scan', { p_secret: secrets[allDone.name], p_token: ov.settings.finish_token });
  assert(ad.stage === 'finished', 'a team that did every station before the call scans the finish code as usual');
  await admin.waitForSelector(`text=${tr.step}/${n} תחנות`, { timeout: 8000 });
  assert(true, 'the admin ranking lists the stopped teams by their stations');

  await admin.click('text=ניהול המשחק');
  await admin.waitForTimeout(800);
  await admin.screenshot({ path: SHOTS + '/22-admin-running.png', fullPage: true });
  await admin.click('[data-m=results]');
  const res = await api('board');
  assert(res.teams[0].finished && res.teams[1].finished, 'results list finished teams first');
  const ahead = (x, t) => (x.finished && !t.finished) || (x.finished === t.finished && (x.done > t.done || (t.finished && x.done === t.done && x.total_sec < t.total_sec)));
  assert(res.teams.filter((t) => t.finished).length === res.teams.findIndex((t) => !t.finished) && res.teams.every((t) => t.rk === 1 + res.teams.filter((x) => ahead(x, t)).length),
    `results: teams that scanned the finish code by time, then the others by their stations only, sharing a place (${res.teams.map((t) => t.rk + (t.finished ? '' : '/' + t.done)).join(' ')})`);
  // the TV: one place per click, from the last up; drums, then the winner
  await tv.waitForSelector('#resIntro', { timeout: 10000 });
  await tv.waitForTimeout(700);
  await tv.screenshot({ path: SHOTS + '/14-tv-results-intro.png' });
  const T2 = res.teams.length;
  assert(await tv.$$eval('.rrow.in, .rrow.shown', (x) => x.length) === 0, 'the results screen opens with no place shown');
  await tv.mouse.click(960, 600);
  await tv.waitForTimeout(300);
  assert((await tv.$$eval('.rrow.in .name', (x) => x.map((e) => e.textContent))).join() === res.teams[T2 - 1].name, 'the first click shows the last place');
  for (let k = 2; k < T2; k++) { await tv.keyboard.press(k % 2 ? 'Space' : 'ArrowLeft'); await tv.waitForTimeout(200); }
  await tv.waitForTimeout(900);
  await tv.screenshot({ path: SHOTS + '/15-tv-results-up-to-2nd.png' });
  assert(await tv.$$eval('.rrow.in', (x) => x.length) === T2 - 1 && !(await tv.isVisible('#who')), `each click (or Space) adds the next place up, and the winner is still hidden (${T2 - 1} shown)`);
  await tv.mouse.click(960, 600);
  await tv.waitForSelector('#hero.roll');
  await tv.waitForTimeout(800);
  await tv.screenshot({ path: SHOTS + '/16-tv-results-drums.png' });
  await tv.waitForSelector('#hero.win', { timeout: 8000 });
  await tv.waitForTimeout(1800);
  await tv.screenshot({ path: SHOTS + '/17-tv-results-winner.png' });
  assert((await tv.textContent('#hero .wname')) === res.teams[0].name, 'the last click rolls the drums, then shows the winner with the band and confetti');
  const trRow = (await tv.$$eval('.rrow', (x) => x.map((e) => ({ name: e.querySelector('.name').textContent, time: e.querySelector('.time').textContent })))).find((r) => r.name === tr.name);
  assert(trRow && trRow.time.includes(tr.step === 1 ? 'תחנה אחת' : `${tr.step} תחנות`) && trRow.time.includes(`מתוך ${n}`) && !/\d:\d\d/.test(trRow.time),
    `a team that was called back shows its stations on the TV, and no time (${trRow && trRow.time})`);
  const snd = await tv.evaluate(() => window.testSounds());
  const peaks = Object.fromEntries(Object.entries(snd).map(([k, v]) => [k, +v.peak.toFixed(2)]));
  assert(['boom', 'roll', 'fanfare', 'applause'].every((k) => snd[k].peak > 0.05 && snd[k].peak < 1), `drum hits, drum roll, fanfare and applause all sound, below full scale: ${JSON.stringify(peaks)}`);
  await tv.reload();
  await tv.waitForSelector('#hero.win', { timeout: 10000 });
  assert(await tv.$$eval('.rrow.shown', (x) => x.length) === T2 - 1, 'a reload of the TV page keeps what was already shown');
  await tv.keyboard.press('Backspace');
  await tv.waitForTimeout(300);
  assert(!(await tv.$('#hero.win')) && await tv.$$eval('.rrow.shown', (x) => x.length) === T2 - 1, 'Backspace goes one step back');

  // --- stations page
  await admin.click('text=תחנות וחידות');
  await admin.waitForSelector('form.station');
  await admin.waitForTimeout(500);
  await admin.screenshot({ path: SHOTS + '/23-admin-stations.png', fullPage: true });
  const before = JSON.stringify((await api('admin_overview', { p_pw: PW })).stations);
  // saving every form untouched changes nothing
  for (let k = 0; k < ov.stations.length; k++) {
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
  await Promise.all([admin.waitForResponse((x) => x.url().endsWith('/admin_overview')),
    admin.waitForResponse((x) => x.url().endsWith('/admin_save_station') && x.ok()), (await f.$('button[type=submit]')).click()]);
  await admin.waitForSelector('text=התחנה נשמרה');
  await admin.waitForTimeout(250);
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
  assert((await admin.$$('.qrcard')).length === ov.stations.length + 2, `a QR for each of the ${ov.stations.length} stations (also one that is off) + finish QR + join QR`);
  if (D) assert(await admin.isVisible('.qrcard >> text=כבויה כרגע'), 'the QR of a station that is off is marked "כבויה כרגע"');

  assert(errors.length === 0, 'no JavaScript errors on any page' + (errors.length ? ': ' + errors.join(' | ') : ''));
  await browser.close();
  console.log('ALL PASSED');
})().catch((e) => { console.error(e); process.exit(1); });
