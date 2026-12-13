/**
 * End-to-end test: drives the real UI in headless Chromium.
 *
 *   node tests/e2e/run.mjs
 *
 * Requires Playwright (`npm i -D playwright && npx playwright install chromium`,
 * or any environment that already provides it) and python3 for a static server.
 * Audio is verified through an AnalyserNode tapped on the player's output, so
 * "it plays" means real samples flowed through the Web Audio graph - not just
 * that a state flag changed.
 */
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// createRequire (not `import`) so a globally installed Playwright is found too.
const { chromium } = createRequire(import.meta.url)('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = path.join(root, 'tests/e2e/output');

// ----------------------------------------------------------- test material
/** 16-bit mono WAV with sine tones in the given [fromMs, toMs] windows. */
function wav({ seconds, tones, sampleRate = 22050 }) {
  const n = Math.round(seconds * sampleRate);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const ms = (i / sampleRate) * 1000;
    const on = tones.some(([a, b]) => ms >= a && ms < b);
    data.writeInt16LE(on ? Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.5 * 32767) : 0, i * 2);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(sampleRate, 24); head.writeUInt32LE(sampleRate * 2, 28);
  head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

async function makeFixtures() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'jukebox-e2e-'));
  const files = {
    short: path.join(dir, 'tone-short.wav'), // 1 s of tone
    burst: path.join(dir, 'burst.wav'), //      4 s: tone 0-1 s, silence 1-2 s, tone 2-4 s
    long: path.join(dir, 'tone-long.wav'), //   8 s of steady tone
    bad: path.join(dir, 'notaudio.mp3'), //     text pretending to be an mp3
  };
  await writeFile(files.short, wav({ seconds: 1, tones: [[0, 1000]] }));
  await writeFile(files.burst, wav({ seconds: 4, tones: [[0, 1000], [2000, 4000]] }));
  await writeFile(files.long, wav({ seconds: 8, tones: [[0, 8000]] }));
  await writeFile(files.bad, 'this is definitely not audio data');
  return files;
}

async function freePort() {
  return new Promise((resolve) => {
    const srv = net.createServer().listen(0, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

// ---------------------------------------------------------------- harness
let passed = 0;
const failed = [];
async function step(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failed.push(name);
    console.log(`  FAIL ${name}\n       ${String(err.message ?? err).split('\n').join('\n       ')}`);
  }
}
function assert(cond, message) {
  if (!cond) throw new Error(message);
}

// --------------------------------------------------------------------- run
const files = await makeFixtures();
await mkdir(outDir, { recursive: true });
const port = await freePort();
const server = spawn('python3', ['-m', 'http.server', String(port), '--directory', root, '--bind', '127.0.0.1'], { stdio: 'ignore' });
const base = `http://127.0.0.1:${port}/`;
await new Promise((r) => setTimeout(r, 700));

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: false });
const page = await context.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') problems.push(`console.error: ${m.text()}`); });
page.on('dialog', (d) => d.accept()); // confirm() prompts for delete

const player = (fn, arg) => page.evaluate(fn, arg);
const state = () => player(() => window.jukeboxWeb.player.state);
const position = () => player(() => window.jukeboxWeb.player.positionMs);
const waitState = (s, timeout = 5000) =>
  page.waitForFunction((want) => window.jukeboxWeb.player.state === want, s, { timeout });
const row = (name) => page.locator('li.song:not(.song-original)').filter({ hasText: name });
const group = (title) => page.locator('section.group').filter({ has: page.getByRole('heading', { name: title }) });

/** Sample (level position, output RMS) every 40 ms for `ms` milliseconds. */
const capture = (ms) => page.evaluate((duration) => new Promise((resolve) => {
  const p = window.jukeboxWeb.player;
  const buf = new Float32Array(p.analyser.fftSize);
  const out = [];
  const t0 = performance.now();
  const timer = setInterval(() => {
    p.analyser.getFloatTimeDomainData(buf);
    let s = 0;
    for (const v of buf) s += v * v;
    out.push({ pos: p.positionMs, rms: Math.sqrt(s / buf.length) });
    if (performance.now() - t0 > duration) { clearInterval(timer); resolve(out); }
  }, 40);
}), ms);
const rmsNow = async () => (await capture(120)).at(-1).rms;

const idbCounts = () => page.evaluate(() => new Promise((resolve, reject) => {
  const req = indexedDB.open('jukebox-web');
  req.onerror = () => reject(req.error);
  req.onsuccess = () => {
    const db = req.result;
    const tx = db.transaction(['songs', 'audio', 'slots']);
    const out = {};
    let n = 0;
    for (const s of ['songs', 'audio', 'slots']) {
      const q = tx.objectStore(s).count();
      q.onsuccess = () => { out[s] = q.result; if (++n === 3) { db.close(); resolve(out); } };
    }
  };
}));

console.log('Jukebox Web e2e');

await step('app boots with an empty library and no console errors', async () => {
  await page.goto(base);
  await page.waitForSelector('html[data-ready="true"]');
  assert(await page.getByText('Your library is empty').isVisible(), 'empty state not shown');
  assert(await page.locator('#import-btn').isDisabled(), 'import should be disabled with no files');
});

await step('import: 3 valid files + 1 invalid file (last) into one song ID', async () => {
  await page.setInputFiles('#import-files', [files.short, files.burst, files.long, files.bad]);
  assert((await page.locator('#staged li').count()) === 4, 'staged list should show 4 files');
  await page.fill('#import-id', '467339');
  await page.click('#import-btn');
  await page.waitForSelector('.toast-error');
  const err = await page.locator('.toast-error').first().innerText();
  assert(/notaudio\.mp3/.test(err) && /not audio/.test(err), `unexpected error toast: ${err}`);
  assert((await row('').count()) === 3, 'exactly 3 songs should be in the library');
  assert(await group('Song ID 467339').isVisible(), 'group heading missing');
});

await step('invalid file left nothing behind; valid files stored in IndexedDB', async () => {
  const c = await idbCounts();
  assert(c.songs === 3 && c.audio === 3 && c.slots === 1, `IndexedDB counts wrong: ${JSON.stringify(c)}`);
});

await step('names come from file names; last SUCCESSFUL import is active even though the batch ended in a failure', async () => {
  for (const n of ['tone-short', 'burst', 'tone-long']) assert((await row(n).count()) === 1, `missing row ${n}`);
  assert((await row('tone-long').locator('.badge').count()) === 1, 'tone-long should be active');
  assert((await page.locator('li.song .badge').count()) === 1, 'exactly one Active badge expected (the original row must not have one)');
  assert((await page.locator('li.song-original .badge').count()) === 0, 'original must not be marked active');
});

await step('data persists across a page reload (metadata, active choice, counts)', async () => {
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  assert((await row('').count()) === 3, 'songs missing after reload');
  assert((await row('tone-long').locator('.badge').count()) === 1, 'active selection lost after reload');
  assert(/3 songs across 1 song ID/.test(await page.locator('#summary').innerText()), 'summary wrong after reload');
});

await step('stored audio is playable after reload (real signal at the output)', async () => {
  await row('tone-short').getByRole('button', { name: /Preview/ }).click();
  await waitState('playing');
  const samples = await capture(450);
  assert(samples.some((s) => s.rms > 0.1), `no audio signal observed: max rms ${Math.max(...samples.map((s) => s.rms))}`);
});

await step('preview plays to the end and reports "ended"', async () => {
  await waitState('ended', 4000);
  const pos = await position();
  const dur = await player(() => window.jukeboxWeb.player.durationMs);
  assert(Math.abs(pos - dur) < 1, `ended position ${pos} != duration ${dur}`);
});

await step('pause / resume keep position; restart returns to 0', async () => {
  await row('tone-long').getByRole('button', { name: /Preview/ }).click();
  await waitState('playing');
  await page.waitForTimeout(900);
  await page.getByRole('button', { name: 'Pause', exact: true }).click(); // player bar toggle
  assert((await state()) === 'paused', 'should be paused');
  const p1 = await position();
  assert(p1 > 500, `position should have advanced before pausing, got ${p1}`);
  await page.waitForTimeout(500);
  const p2 = await position();
  assert(Math.abs(p2 - p1) < 1, `position drifted while paused: ${p1} -> ${p2}`);
  assert((await rmsNow()) < 0.005, 'output should be silent while paused');

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await waitState('playing');
  await page.waitForTimeout(400);
  const p3 = await position();
  assert(p3 > p2 + 250 && p3 < p2 + 1500, `resume should continue from ${p2}, got ${p3}`);

  await page.getByRole('button', { name: 'Restart' }).click();
  const p4 = await position();
  assert(p4 < 400 && (await state()) === 'playing', `restart should be near 0 and playing, got ${p4}`);
});

await step('seek bar jumps to the chosen position while playing', async () => {
  await page.locator('input.seek').fill('5000');
  await page.waitForTimeout(150);
  const p = await position();
  assert(p >= 5000 && p < 6200, `expected ~5000 after seek, got ${p}`);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
});

await step('offset 0: tone at start of file is heard, silence gap at 1-2 s', async () => {
  await row('burst').getByRole('button', { name: /Preview/ }).click();
  await waitState('playing');
  const s = await capture(2000);
  const early = s.filter((x) => x.pos > 250 && x.pos < 750);
  const gap = s.filter((x) => x.pos > 1250 && x.pos < 1750);
  assert(early.length > 5 && early.every((x) => x.rms > 0.1), 'expected tone at 250-750 ms');
  assert(gap.length > 5 && gap.every((x) => x.rms < 0.01), 'expected silence at 1250-1750 ms');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
});

await step('offset +1500 ms: file position = level position + offset (audible)', async () => {
  const input = row('burst').locator('input.offset-input');
  await input.fill('1500');
  await input.blur();
  await page.waitForFunction(() => window.jukeboxWeb.manager.list().some((s) => s.name === 'burst' && s.startOffset === 1500));
  await page.getByRole('button', { name: 'Restart' }).click();
  await waitState('playing');
  const dur = await player(() => window.jukeboxWeb.player.durationMs);
  assert(Math.abs(dur - 2500) < 1, `level duration should be 4000-1500=2500, got ${dur}`);
  const s = await capture(1700);
  const silent = s.filter((x) => x.pos > 100 && x.pos < 350); //  file 1.6-1.85 s = silence
  const tone = s.filter((x) => x.pos > 700 && x.pos < 1500); //    file 2.2-3.0 s = tone
  assert(silent.length > 3 && silent.every((x) => x.rms < 0.01), 'expected silence at level 100-350 ms');
  assert(tone.length > 10 && tone.every((x) => x.rms > 0.1), 'expected tone at level 700-1500 ms');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
});

await step('offset persists in IndexedDB across reload', async () => {
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  const v = await row('burst').locator('input.offset-input').inputValue();
  assert(v === '1500', `offset after reload: ${v}`);
});

await step('invalid offset is rejected with an error toast and the field resets', async () => {
  const input = row('burst').locator('input.offset-input');
  await input.fill('1.5');
  await input.blur();
  await page.waitForSelector('.toast-error');
  assert((await row('burst').locator('input.offset-input').inputValue()) === '1500', 'offset should reset to 1500');
});

await step('choose active replacement / back to original', async () => {
  await row('burst').getByRole('button', { name: /^Use / }).click();
  await page.waitForFunction(() => window.jukeboxWeb.manager.getActiveSong(467339)?.name === 'burst');
  assert((await row('burst').locator('.badge').count()) === 1, 'burst should show Active');
  assert((await row('tone-long').locator('.badge').count()) === 0, 'tone-long should no longer be active');
  await group('Song ID 467339').getByRole('button', { name: 'Use original' }).click();
  await page.waitForFunction(() => window.jukeboxWeb.manager.getActiveSong(467339) === null);
  assert((await page.locator('li.song-original .badge').count()) === 1, 'original should show Active');
  assert((await idbCounts()).slots === 0, 'slot row should be removed when original is chosen');
  await row('tone-long').getByRole('button', { name: /^Use / }).click();
  await page.waitForFunction(() => window.jukeboxWeb.manager.getActiveSong(467339)?.name === 'tone-long');
});

await step('second song ID as a built-in track; multiple IDs coexist', async () => {
  await page.setInputFiles('#import-files', [files.short]);
  await page.fill('#import-id', '3');
  await page.check('#import-builtin');
  await page.uncheck('#import-activate');
  await page.click('#import-btn');
  await group('Built-in track 3').waitFor();
  assert((await row('').count()) === 4, 'expected 4 songs total');
  assert((await page.locator('li.song-original .badge').count()) === 1, 'built-in group should still be on original audio');
  assert((await page.evaluate(() => window.jukeboxWeb.manager.list({ gdID: -4 }).length)) === 1, 'built-in 3 is stored as -4');
});

await step('search filters by name and by song ID; sort changes order', async () => {
  await page.fill('#search', 'burst');
  assert((await row('').count()) === 1, 'search "burst" should match 1 song');
  await page.fill('#search', '467339');
  assert((await row('').count()) === 3, 'search by song ID should match 3');
  await page.fill('#search', 'zzz-no-match');
  assert(await page.getByText('No songs match your search.').isVisible(), 'no-match message missing');
  await page.fill('#search', '');
  await page.selectOption('#sort', 'name');
  const inGroup = () => group('Song ID 467339').locator('li.song:not(.song-original) .song-name').evaluateAll(
    (els) => els.map((e) => e.firstChild.textContent));
  assert(JSON.stringify(await inGroup()) === '["burst","tone-long","tone-short"]', `name sort wrong: ${await inGroup()}`);
  await page.selectOption('#sort', 'recent');
  // newest first: tone-long was imported last of the three
  assert(JSON.stringify(await inGroup()) === '["tone-long","burst","tone-short"]', `recent sort wrong: ${await inGroup()}`);
});

await step('edit dialog: rename and move a song to another song ID', async () => {
  await row('burst').getByRole('button', { name: /^Edit/ }).click();
  const dialog = page.locator('#edit-dialog');
  await dialog.getByLabel('Name').fill('Burst Renamed');
  await dialog.getByLabel('Artist').fill('Test Artist');
  await dialog.getByLabel('Geometry Dash song ID').fill('555');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await group('Song ID 555').waitFor();
  assert((await row('Burst Renamed').count()) === 1, 'renamed song not shown');
  assert((await row('Burst Renamed').innerText()).includes('Test Artist'), 'artist not shown');
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  assert((await group('Song ID 555').count()) === 1, 'move did not persist');
});

await step('edit dialog shows an inline error for invalid input and stays open', async () => {
  await row('Burst Renamed').getByRole('button', { name: /^Edit/ }).click();
  const dialog = page.locator('#edit-dialog');
  await dialog.getByLabel('Name').fill('   ');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.waitForFunction(() => document.querySelector('.form-error')?.textContent);
  assert(await dialog.isVisible(), 'dialog should remain open');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  assert(!(await dialog.isVisible()), 'cancel should close the dialog');
});

await step('screenshots (desktop + phone)', async () => {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(outDir, 'desktop.png') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(400); // let the dropzone's background transition finish
  await page.screenshot({ path: path.join(outDir, 'desktop-dark.png') });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: path.join(outDir, 'mobile.png') });
  await page.setViewportSize({ width: 1280, height: 860 });
});

await step('delete the ACTIVE song: falls back to original, audio blob removed, playback unloaded', async () => {
  await row('tone-long').getByRole('button', { name: /Preview/ }).click();
  await waitState('playing');
  const before = await idbCounts();
  await row('tone-long').getByRole('button', { name: /^Delete / }).click();
  await page.waitForFunction(() => window.jukeboxWeb.manager.list().every((s) => s.name !== 'tone-long'));
  const after = await idbCounts();
  assert(after.songs === before.songs - 1 && after.audio === before.audio - 1, `blob not removed: ${JSON.stringify({ before, after })}`);
  assert(after.slots === 0, 'active slot should be cleared');
  assert((await state()) === 'idle', `player should unload deleted song, state=${await state()}`);
  assert(await group('Song ID 467339').locator('li.song-original .badge').isVisible(), 'should fall back to original');
});

await step('delete all for a song ID, then persistence of the remainder', async () => {
  await group('Song ID 467339').getByRole('button', { name: /Delete all/ }).click();
  await page.waitForFunction(() => window.jukeboxWeb.manager.list({ gdID: 467339 }).length === 0);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  const c = await idbCounts();
  assert(c.songs === 2 && c.audio === 2 && c.slots === 0, `unexpected counts: ${JSON.stringify(c)}`);
  assert((await row('').count()) === 2, 'two songs should remain (built-in 3 and Burst Renamed)');
});

await step('no page errors or console errors during the whole run', async () => {
  assert(problems.length === 0, problems.join('\n'));
});

await browser.close();
server.kill();

console.log(`\n${passed} passed, ${failed.length} failed`);
if (failed.length) {
  console.log(`Failed: ${failed.join('; ')}`);
  process.exit(1);
}
