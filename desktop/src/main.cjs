'use strict';

const {app, BrowserWindow, ipcMain, session, safeStorage, clipboard, dialog, shell} = require('electron');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {openVault} = require('./vault.cjs');
const {createController} = require('./controller.cjs');

const page = pathToFileURL(path.join(__dirname, 'index.html')).href;
const smoke = process.argv.includes('--bridge-smoke-test');
const allowedLinks = {
  usage:'https://chatgpt.com/settings/usage',
  keys:'https://platform.openai.com/api-keys',
  help:'https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/blob/v0.3.1/desktop/README.md'
};

let win, controller;
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.whenReady().then(start).catch(() => {
    if (!smoke) dialog.showErrorBox('TMP API Bridge', 'Die App konnte nicht starten. Bitte prüfe den Systemschlüsselbund und die Schreibrechte für das App-Profil.');
    app.exit(1);
  });
  app.on('window-all-closed', () => {
    Promise.resolve(controller?.stop()).finally(()=>app.quit());
  });
}

async function start() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, _permission, callback)=>callback(false));
  ses.setPermissionCheckHandler(()=>false);
  ses.on('will-download', event=>event.preventDefault());
  const vault = await openVault(path.join(app.getPath('userData'), 'bridge'), smoke ? null : safeStorage);
  win = new BrowserWindow({
    title: 'TMP API Bridge',
    width: 1010, height: 830, minWidth: 820, minHeight: 640,
    useContentSize:true, backgroundColor:'#f4f6f7', show:false,
    webPreferences:{preload:path.join(__dirname, 'preload.cjs'), sandbox:true,
      contextIsolation:true, nodeIntegration:false, webSecurity:true, devTools:!app.isPackaged}
  });
  win.removeMenu();
  const wc = win.webContents;
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-navigate', e=>e.preventDefault());
  wc.on('will-attach-webview', e=>e.preventDefault());
  controller = createController({
    // Smoke tests use an isolated profile, no account and no network calls.
    api:smoke ? {listModels:async()=>[{id:'test-one',name:'One'},{id:'test-two',name:'Two'}]} : undefined,
    vault, openExternal:url=>{
      if (!url.startsWith('https://auth.openai.com/api/accounts/authorize?')) throw Error();
      return shell.openExternal(url);
    },
    copy:text=>clipboard.writeText(text),
    update:state=>{ if (!wc.isDestroyed()) wc.send('bridge:state', state); }
  });

  ipcMain.handle('bridge:cmd', async (event, name, value)=>{
    if (event.sender !== wc || !event.senderFrame || event.senderFrame !== wc.mainFrame ||
        event.senderFrame.url !== page || typeof name !== 'string') throw Error('Forbidden');
    if (name === 'link' && Object.hasOwn(allowedLinks, value)) {
      await shell.openExternal(allowedLinks[value]);
      return {state:controller.view()};
    }
    return controller.command(name, value);
  });
  win.on('closed', ()=>{ win = null; });
  await win.loadURL(page);
  if (!smoke) return win.show();
  const ready = await wc.executeJavaScript(`(async()=>{
    const el = id=>document.getElementById(id);
    async function until(fn) {
      for (let i=0;i<100;i++) {
        if (fn()) return;
        await new Promise(resolve=>setTimeout(resolve,50));
      }
      throw Error('UI timeout');
    }
    await until(()=>document.body.dataset.ready === 'yes');
    el('mode-api').click();
    await until(()=>!el('api-panel').hidden && !el('api-key').disabled);
    if (el('port').value !== '8765' || !el('toggle').disabled) return false;
    el('api-key').value = 'sk-local-smoke-fixture';
    el('api-form').requestSubmit();
    await until(()=>!el('model').disabled && el('model').options.length===3);
    el('model').value = 'test-two';
    el('model').dispatchEvent(new Event('change'));
    await until(()=>!el('only').disabled);
    el('only').click();
    await until(()=>el('only').checked && !el('only').disabled && el('hint').textContent.includes('zugelassen'));
    el('models').click();
    el('filter').value='test-one';
    el('filter').dispatchEvent(new Event('input'));
    if (el('catalog').childElementCount!==1) return false;
    el('catalog').firstElementChild.click();
    await until(()=>el('model').value==='test-one' && !el('model').disabled);
    return el('only').checked && !el('toggle').disabled;
  })()`);
  app.exit(ready ? 0 : 1);
}
