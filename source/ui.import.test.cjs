/* Exercise transfer through the same opaque, non-modal iframe used by saved JACoB tabs. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { createStoreHost } = require('./store.test-helper.cjs');
const { createBridge } = require('./bridge.js');
const C = require('./model.js');

async function openSavedTab(browser, seed = {}) {
  const page = await browser.newPage();
  function injectHost(seed) {
    const host = createStoreHost(seed, 0);
    window.testHost = host;
    window.Elite = {
      store: host.store, journal: { files: async () => ({files:[]}), subscribe() {} },
      net: { fetchQueued() { throw Error('Unexpected catalogue request'); } },
      data: { get: async () => ({found:false}), subscribe() {} },
      files: { json: (_, data) => { window.exported = JSON.stringify(data); } },
      overlay: { clear: async () => {}, set: async () => {} }
    };
  }
  const html = fs.readFileSync(path.join(__dirname, '..', 'Systematic-Boxel-Survey.html'), 'utf8');
  const sdk = '<script>' + createStoreHost.toString() + ';(' + injectHost.toString() +
    ')(' + JSON.stringify(seed).replaceAll('<','\\u003c') + ');</script>';
  await page.route('http://survey.test/**', route => route.fulfill({
    contentType:'text/html',
    body:route.request().url().endsWith('/tab')
      ? html.replace('<head>', () => '<head>' + sdk)
      : '<iframe sandbox="allow-scripts allow-downloads" src="/tab"></iframe>'
  }));
  await page.goto('http://survey.test/');
  const frame = page.frames().find(f => f.parentFrame());
  await frame.waitForFunction(() => window.SurveyUI && !SurveyUI.getBusy());
  return frame;
}

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
  try {
    const names = ['Pyurks FH-J d10-0','Pyurks LY-F d12-0'];
    const draft = {source:{type:'list',snapshot:names},anchorMass:'d',...C.deriveAnchors(names,'d'),selected:0,levels:['d'],extraParents:[]};
    const surveys = names.map((_, selected) => C.newSurvey({...draft,selected}));
    for (const survey of surveys) survey.policy.providers = [];
    C.setBound(surveys[1],0,12);
    C.recordAt(surveys[1],0,4).journal.visited = true;
    const workspace = {schema:1,surveys,activeId:surveys[1].id,ui:{step:0},options:{autoCopy:false}};
    C.saveAnchorList(workspace,draft,'Highway');
    const seed = createStoreHost();
    await createBridge({store:seed.store}).save(workspace);
    const source = await openSavedTab(browser,seed.data());
    assert.ok(await source.locator('#export').isEnabled(), await source.locator('#toast').textContent());
    await source.locator('#export').click();
    const json = await source.evaluate(() => window.exported);
    const backup = {name:'boxel-survey-backup.json',mimeType:'application/json',buffer:Buffer.from(json)};
    const laptop = await openSavedTab(browser);
    async function choose() {
      const chooserPromise = laptop.page().waitForEvent('filechooser');
      await laptop.locator('#import').click();
      await (await chooserPromise).setFiles(backup);
      await laptop.getByText('boxel-survey-backup.json contains 2 surveys and 1 saved anchor list.').waitFor();
    }
    await choose();
    await laptop.getByRole('button',{name:'Cancel',exact:true}).click();
    assert.equal(await laptop.evaluate(() => SurveyUI.getState().surveys.length),0);
    await choose();
    await laptop.evaluate(() => testHost.failNext('batch', Error('Test storage failure')));
    await laptop.locator('#restoreImport').click();
    await laptop.getByText('Restore failed. Test storage failure').waitFor();
    assert.equal(await laptop.evaluate(() => SurveyUI.getState().surveys.length),0);
    await laptop.locator('#restoreImport').click();
    await laptop.getByText('Restored 2 surveys and 1 saved anchor list.').waitFor();
    assert.equal(await laptop.locator('#surveySelect option').count(),2);
    const reopened = await openSavedTab(browser,await laptop.evaluate(() => testHost.data()));
    assert.equal(await reopened.locator('#surveySelect').inputValue(),surveys[1].id);
    const restored = await reopened.evaluate(() => SurveyUI.getState());
    assert.equal(restored.anchorLists[0].name,'Highway');
    assert.equal(restored.surveys[1].boxes[0].end,12);
    assert.equal(restored.surveys[1].boxes[0].records[4].journal.visited,true);
    await reopened.locator('.targetCard [data-lock-system="0"]').click();
    await reopened.waitForFunction(()=>!SurveyUI.getBusy()&&SurveyUI.getState().surveys[1].boxes[0].cursor===1);
    await reopened.locator('aside [data-lock-box="0"]').click();
    assert.equal(await reopened.locator('#surveyFilter').inputValue(),'In progress');
    assert.equal(await reopened.locator('#surveySelect option[value="'+surveys[1].id+'"]').count(),0);
    await reopened.locator('#surveyFilter').selectOption('Blocked');
    assert.match(await reopened.locator('#surveySelect option:checked').innerText(),/0\/13 · 0% · Blocked · 13 permit-locked/);
    await reopened.locator('[data-action="parkSurvey"]').click();
    await reopened.locator('#surveyFilter').selectOption('Parked');
    assert.match(await reopened.locator('#surveySelect option:checked').innerText(),/Parked/);
    await reopened.locator('#export').click();
    const lockedBackup=await reopened.evaluate(()=>JSON.parse(window.exported));
    const lockedWorkspace=await require('./bridge.js').importBackup(lockedBackup);
    const lockedSurvey=lockedWorkspace.surveys[1];assert.equal(lockedSurvey.parked,true);
    assert.equal(lockedSurvey.boxes[0].permitLocked,true);assert.equal(lockedSurvey.boxes[0].records[0].permitLocked,true);
    await reopened.locator('[data-action="parkSurvey"]').click();
    await reopened.locator('aside [data-lock-box="0"]').click();
    await reopened.locator('#surveyFilter').selectOption('In progress');
    assert.equal(await reopened.locator('#surveySelect').inputValue(),surveys[1].id);
    assert.equal(await reopened.locator('.sequenceRows [data-lock-system="0"]').textContent(),'Clear system lock');
    await reopened.locator('.sequenceRows [data-lock-system="0"]').click();
    assert.equal(await reopened.locator('.sequenceRows [data-lock-system="0"]').textContent(),'Mark system permit-locked');
    console.log('PASS: cross-computer export, cancellation, failed restore, retry and saved-tab reopening in sandbox.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
