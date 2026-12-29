'use strict';

const {app, BrowserWindow, ipcMain, session, clipboard, dialog, shell} = require('electron');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {createController} = require('./controller.cjs');

const page = pathToFileURL(path.join(__dirname, 'index.html')).href;
const smoke = process.argv.includes('--bridge-smoke-test');
const help = 'https://github.com/MTSmash-TMP-Networks/ChatGPT-Firefox-Remote/blob/v0.3.10/desktop/README.md';

let win, controller, monitor, closing = false;
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
  });
  app.whenReady().then(start).catch(() => {
    if (!smoke) dialog.showErrorBox('TMP API Bridge', 'Die App konnte nicht starten. Bitte prüfe die Schreibrechte für das App-Profil.');
    app.exit(1);
  });
  app.on('window-all-closed', ()=>app.quit());
  app.on('before-quit', event=>{
    if (!controller) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    clearInterval(monitor);
    controller.shutdown().then(()=>app.exit(0), ()=>app.exit(1));
  });
}

async function start() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, _permission, callback)=>callback(false));
  ses.setPermissionCheckHandler(()=>false);
  ses.on('will-download', event=>event.preventDefault());
  // The packaged UI test uses no account, profile directory or external window.
  if (smoke && !['chromium','firefox'].every(engine=>typeof require('playwright-core')[engine]?.launchPersistentContext === 'function'))
    throw new Error('Missing browser adapter');
  const settings = smoke ? {key:'fixture-credential',port:8765,browserId:'auto',modelSelection:{id:'',only:false},
    save(data){Object.assign(this,data);} } : require('./profile.cjs').profile();
  let open = false, signingIn = false, activeBrowser = settings.browserId;
  const browser = smoke ? {
    choices:()=>[
      {id:'auto',name:'Automatisch',available:true},
      {id:'firefox',name:'Firefox',available:true},
      {id:'chromium',name:'Chromium',available:false},
      {id:'chrome',name:'Google Chrome',available:true}
    ],
    setBrowser(id) { if (open || signingIn) throw Error('Browser busy'); activeBrowser=id; },
    login:async()=>{ signingIn = true; }, isSigningIn:()=>signingIn,
    open:async()=>{ open = true; }, isOpen:()=>open, close:async()=>{ open = false; },
    // Controlled fixture only. No account is accessed.
    listModels:async()=>[{id:'test-one',name:'One'},{id:'test-two',name:'Two'}]
  } : require('./browser.cjs').createBrowser({home:settings.home,browserId:settings.browserId});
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
    browser, settings,
    networkInterfaces:smoke ? ()=>({
      enp1s0:[{family:'IPv4',address:'192.168.10.42',internal:false}],
      docker0:[{family:'IPv4',address:'172.17.0.1',internal:false}]
    }) : undefined,
    api:smoke ? {startBridge:async()=>({close:async()=>{}, setModelSelection() {}, updateModelCatalog() {}})} : undefined,
    copy:text=>clipboard.writeText(text),
    update:state=>{ if (!wc.isDestroyed()) wc.send('bridge:state', state); }
  });

  monitor = setInterval(()=>controller.check(), 1000);
  ipcMain.handle('bridge:cmd', async (event, name, value)=>{
    if (event.sender !== wc || !event.senderFrame || event.senderFrame !== wc.mainFrame ||
        event.senderFrame.url !== page || typeof name !== 'string' || closing) throw Error('Forbidden');
    if (name === 'link' && value === 'help') {
      await shell.openExternal(help);
      return {state:controller.view()};
    }
    return controller.command(name, value);
  });
  win.on('closed', ()=>{ win = null; });
  await win.loadURL(page);
  if (!smoke) return win.show();
  const helpers = `
    const el = id=>document.getElementById(id);
    async function until(fn) {
      for (let i=0;i<100;i++) {
        if (fn()) return;
        await new Promise(resolve=>setTimeout(resolve,50));
      }
      throw Error('UI timeout');
    }
  `;
  const manual = await wc.executeJavaScript(`(async()=>{
    ${helpers}
    await until(()=>document.body.dataset.ready === 'yes');
    if (el('port').value !== '8765' || !el('toggle').disabled) return false;
    if (el('host').value !== '127.0.0.1' || el('host').options.length !== 3) return false;
    if (el('login').disabled || el('open').disabled) return false;
    const picker=el('browser');
    if (picker.value!=='auto' || picker.disabled || picker.options.length!==4 || !picker.options[2].disabled) return false;
    picker.value='firefox';
    picker.dispatchEvent(new Event('change'));
    await until(()=>picker.value==='firefox' && !picker.disabled);
    el('login').click();
    await until(()=>el('browser-state').textContent==='Anmeldung');
    return picker.disabled && el('open').disabled && el('login').disabled && el('toggle').disabled;
  })()`);
  if (!manual || !signingIn || open || activeBrowser!=='firefox' || settings.browserId!=='firefox') return app.exit(1);
  signingIn = false;
  await controller.check();
  const ready = await wc.executeJavaScript(`(async()=>{
    ${helpers}
    await until(()=>!el('open').disabled);
    if (el('open-text').textContent!=='Bridge öffnen' || !el('reload').disabled) return false;
    el('open').click();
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
    if (!el('only').checked || el('toggle').disabled) return false;
    el('toggle').click();
    await until(()=>el('status').classList.contains('running') && !el('toggle').disabled);
    if (!el('login').disabled || !el('browser').disabled) return false;
    el('toggle').click();
    await until(()=>!el('status').classList.contains('running') && !el('toggle').disabled);
    el('host').value='192.168.10.42';
    el('host').dispatchEvent(new Event('change'));
    if (el('url').textContent!=='http://192.168.10.42:8765/v1') return false;
    el('toggle').click();
    if (!el('modal').open || !el('modal-body').textContent.includes('192.168.10.42')) return false;
    el('back').click();
    if (el('status').classList.contains('running') || el('reload-networks').disabled) return false;
    el('toggle').click();
    el('ok').click();
    await until(()=>el('status').classList.contains('running') && !el('toggle').disabled);
    if (!el('host').disabled || !el('reload-networks').disabled ||
        !el('subtitle').textContent.includes('192.168.10.42:8765')) return false;
    el('toggle').click();
    await until(()=>!el('status').classList.contains('running') && !el('toggle').disabled);
    const picker=el('browser');
    if (picker.disabled || picker.value!=='firefox') return false;
    const switchBrowser=()=>{
      picker.value='chrome';
      picker.dispatchEvent(new Event('change'));
    };
    switchBrowser();
    if (!el('modal').open || !el('modal-body').textContent.includes('Google Chrome')) return false;
    el('back').click();
    if (picker.value!=='firefox' || el('model').value!=='test-one') return false;
    switchBrowser();
    el('ok').click();
    await until(()=>!picker.disabled && picker.value==='chrome');
    return el('toggle').disabled && el('model').disabled && !el('only').checked && el('models').disabled;
  })()`);
  app.exit(ready && !open && settings.browserId==='chrome' && activeBrowser==='chrome' && !settings.modelSelection.id ? 0 : 1);
}
