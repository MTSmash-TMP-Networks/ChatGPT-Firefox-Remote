'use strict';

const {setTimeout:sleep} = require('node:timers/promises');
const groupName = /^(?:(?:ältere|weitere|andere|alle) modelle|(?:legacy|older|other|more|all) models|modell auswählen|select model|choose model)\s*[›»→]?$/i;
const clean = text=>String(text??'').replace(/[\u200b\ufeff]/g,'').replace(/\s+/g,' ').trim();
const firstLine = text=>clean(String(text||'').trim().split('\n')[0]).replace(/^[✓✔]\s*|\s*[✓✔]$/g,'').trim();

function option({label,test='',disabled,checked},index) {
  const name=firstLine(label);
  if (!name || name.length>90 || disabled || groupName.test(name) ||
      /upgrade|konfigur|configur|settings|einstellungen|kaufen|subscribe|abonnieren|unlock|freischalten/i.test(label)) return;
  if (/^model-switcher-(dropdown|button|label|menu$|group|content|config|settings|legacy$|more$)/i.test(test)) return;
  const specific=/^model-switcher-(?!(?:menu-)?(?:item|option)$)/i.test(test);
  if (!specific && !/^(?:chatgpt\s+\S|gpt[- .‑–\d]|o\d|\d+\.\d+\b|standard$|default$|auto\b|instant\b|thinking\b|pro\b|fast\b|schnell\b|nachdenken\b|sofort\b)/i.test(name)) return;
  const slug=(specific ? test.replace(/^model-switcher-/i,'') : name).normalize('NFKD').toLowerCase()
    .replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
  if (slug && slug!=='browser' && slug.length<=100) return {id:'chatgpt-'+slug,name,checked,index};
}

// A compact button can show the model without "GPT-" and with an effort suffix.
// Never use a partial version match (e.g. 6.1 must not match 6.10 or 6.1 mini).
function confirms(button,name) {
  const canon=s=>clean(s).toLowerCase().replace(/^chatgpt\s*/,'').replace(/^gpt[-\s‑–]*(?=\d)/,'')
    .replace(/[·|,]/g,' ').trim().replace(/\s+/g,'');
  const actual=canon(button), expected=canon(name);
  if (!actual || !expected) return false;
  return actual===expected || (actual.startsWith(expected) &&
    /^(?:hoch|mittel|niedrig|maximal|high|medium|low|extrahigh|extended|erweitert|light|leicht|heavy|intensiv)$/i.test(actual.slice(expected.length)));
}

// Runs in the page. Return only the model control, never a generic ChatGPT
// header, workspace selector, message action, attachment or voice button.
function findTrigger() {
  const fields='#prompt-textarea, .ProseMirror[contenteditable], [role="textbox"][contenteditable],textarea';
  const surface='[data-composer-surface],#composer-background,[data-testid*="composer"],form';
  const controls='button,[role="button"],[role="combobox"],[aria-haspopup],[data-testid="model-switcher-dropdown-button"],[tabindex="0"],[data-composer-surface] [class*="cursor-pointer"]';
  let best=null, score=0;
  for (const el of document.querySelectorAll(controls)) {
    if (!el.getClientRects().length || getComputedStyle(el).visibility==='hidden' ||
        el.closest('aside,nav,[data-message-author-role],[role="menu"],[role="listbox"],[role^="menuitem"],[role="option"],[contenteditable="true"],:disabled,[aria-disabled="true"]')) continue;
    const test=el.getAttribute('data-testid')||'';
    const accessible=[el.getAttribute('aria-label'),el.getAttribute('title'),el.getAttribute('data-tooltip')].join(' ');
    const text=(el.innerText||'').replace(/\s+/g,' ').trim();
    if (text.length>90 || /send-button|voice-button|attach|upload|sidebar|workspace/i.test(test)) continue;
    const explicit=/^(?:model-switcher(?:-dropdown)?(?:-button)?|(?:composer-)?model-(?:picker|selector|switcher)(?:-trigger|-button|-dropdown-button)?)$/i.test(test) ||
      /(?:modell(?:e)?\s*(?:auswählen|wählen|wechseln|auswahl)|(?:select|choose|switch|change)\s+(?:a |the )?model|model (?:selector|switch|picker|selection)|^(?:modell?|model)\s*[:])/i.test(accessible.trim());
    const container=el.closest(surface);
    const nearby=Boolean(container && (container.querySelector(fields) || !container.matches('form'))) ||
      Boolean(el.parentElement?.parentElement?.querySelector(fields));
    const named=/^(?:chatgpt\s+)?(?:gpt[- .‑–]?\d|o\d|\d+\.\d+|\d{1,2}\s+[a-z]{2,}\b|auto\b|standard\b|default\b|instant\b|thinking\b|pro\b|fast\b|schnell\b|sofort\b|nachdenken\b|modell auswählen|select model)/i;
    const compact=named.test(text) || named.test(accessible.trim());
    const popup=el.matches('[aria-haspopup],[aria-expanded],[aria-controls],[data-state]');
    if (!explicit && !(compact && (nearby || popup || el.closest('header')))) continue;
    const points=(explicit?80:0)+(nearby?100:0)+(compact?45:0)+(popup?10:0);
    if (points>score) {best=el; score=points;}
  }
  return best;
}

// Menus may render in portals unrelated to the button's parent. Read the
// visible menu items only, ignoring unrelated main/sidebar content.
function readMenu({control, index, mode}) {
  const visible=e=>e && e.getClientRects().length && getComputedStyle(e).visibility!=='hidden' &&
    !e.closest('[hidden],[inert],[aria-hidden="true"]');
  const menuSelector='[role="menu"],[role="listbox"],[data-radix-menu-content],[data-radix-popper-content-wrapper],[data-floating-ui-portal],[data-testid="model-picker-menu"],[data-testid="model-switcher-menu"],[popover]:popover-open';
  const itemSelector='[role^="menuitem"],[role="option"],[role="radio"],[role="button"],button,[data-testid^="model-switcher-"],[data-testid^="model-option-"],[data-radix-collection-item],[tabindex="-1"],[class*="cursor-pointer"]';
  const isHeading=e=>/^(modell auswählen|select (?:a )?model|choose (?:a )?model)$/i.test((e.innerText||'').trim());
  const roots=new Set();
  for (const name of ['aria-controls','aria-owns']) {
    const id=control?.getAttribute(name);
    const linked=id && document.getElementById(id);
    if (visible(linked)) roots.add(linked);
  }
  for (const root of document.querySelectorAll(menuSelector)) {
    if (visible(root) && !root.closest('aside,nav,[data-message-author-role]')) roots.add(root);
  }
  // Some versions use a plain popover with a heading and unlabelled rows.
  for (const el of document.querySelectorAll('div,span,h2,h3,p,label')) {
    if (el.childElementCount || !el.textContent || el.textContent.length>32 ||
        !/modell auswählen|select (?:a )?model|choose (?:a )?model/i.test(el.textContent) ||
        !visible(el) || !isHeading(el) || el.closest('button,aside,nav,[data-message-author-role],[contenteditable]')) continue;
    let group=el.parentElement;
    for (let n=0;n<3 && group && !group.matches('body,main,form');n++,group=group.parentElement) {
      if (group.querySelector(itemSelector) || group.children.length>=3) {roots.add(group); break;}
    }
  }
  const elements=new Set();
  for (const root of roots) {
    for (const el of root.querySelectorAll(itemSelector)) {
      if (el===control || !visible(el) || el.closest('[data-message-author-role]')) continue;
      const parent=el.parentElement?.closest('[role^="menuitem"],[role="option"],[role="radio"],button,[role="button"]');
      if (parent && root.contains(parent)) continue;
      if (el.querySelector('[role^="menuitem"],[role="option"]') && !el.matches('[role^="menuitem"],[role="option"]')) continue;
      elements.add(el);
    }
    if (!root.querySelector(itemSelector)) {
      for (const el of root.querySelectorAll('div,li')) {
        if (visible(el) && !isHeading(el) && el.innerText?.trim() && !el.innerText.includes('\n') &&
            (el.onclick || getComputedStyle(el).cursor==='pointer') &&
            ![...elements].some(other=>other.contains(el))) elements.add(el);
      }
    }
  }
  // Older switchers sometimes have standalone items with no menu wrapper.
  for (const el of document.querySelectorAll('[data-testid^="model-switcher-"],[role="menuitemradio"],[role="option"],[role="menuitem"]')) {
    if (visible(el) && el!==control && !el.closest('nav,aside,header,[data-message-author-role],[role="combobox"]') &&
        ![...roots].some(root=>root.contains(el)) && !el.matches('[aria-expanded][data-testid*="dropdown"]')) elements.add(el);
  }
  const all=[...elements];
  if (mode==='element') return all[index] || null;
  return all.map(el=>{
    const label=(el.innerText||el.getAttribute('aria-label')||'').trim();
    const disabled=!!el.closest(':disabled,[aria-disabled="true"],[data-disabled]:not([data-disabled="false"])');
    const checked=el.matches('[aria-checked="true"],[aria-selected="true"],[aria-current="true"],[data-state="checked"],[data-selected="true"],[data-checked="true"]') ||
      !!el.querySelector('[data-testid*="checkmark"],[data-icon="check"],svg.lucide-check,[aria-label="Selected" i],[aria-label="Ausgewählt" i],[data-state="checked"]') ||
      /[✓✔]/.test(label);
    return {label,test:el.dataset.testid||'',disabled,checked,popup:el.getAttribute('aria-haspopup')==='menu'};
  });
}

function createPicker({guard,problem}) {
  const pause=(ms,signal)=>sleep(ms,null,{signal});
  async function trigger(page) {
    const handle=await page.evaluateHandle(findTrigger);
    if (handle.asElement()) return handle.asElement();
    await handle.dispose();
    return null;
  }
  async function scan(page,control,signal) {
    guard(page,signal);
    const details=await page.evaluate(readMenu,{control});
    const rows=details.map((row,i)=>row.popup ? undefined : option(row,i)).filter(Boolean);
    const groups=details.map((row,index)=>({name:firstLine(row.label),disabled:row.disabled,popup:row.popup,index}))
      .filter(row=>!row.disabled && groupName.test(row.name) && (row.popup || /model(?:le|s)/i.test(row.name)));
    return {rows,groups};
  }
  async function target(page,control,item,signal) {
    guard(page,signal);
    const h=await page.evaluateHandle(readMenu,{control,index:item.index,mode:'element'});
    const el=h.asElement();
    if (el) {
      const current=await el.evaluate(e=>({label:e.innerText||e.getAttribute('aria-label'),test:e.dataset.testid||'',
        disabled:!!e.closest(':disabled,[aria-disabled="true"],[data-disabled]:not([data-disabled="false"])')}));
      if (!current.disabled && firstLine(current.label)===item.name && (!item.id || option(current)?.id===item.id)) return el;
    }
    await h.dispose();
    throw problem(409,'model_changed','Das Modellmenü hat sich geändert. Bitte aktualisieren.');
  }

  async function menu(page,signal,choose) {
    guard(page,signal);
    let control=await trigger(page), opened=false, nested=false;
    try {
      let list=await scan(page,control,signal);
      // The editor and the picker often mount in different render passes.
      for (let i=0;!control && !list.rows.length && !list.groups.length && i<10;i++) {
        await pause(180,signal);
        guard(page,signal);
        control=await trigger(page);
        list=await scan(page,control,signal);
      }
      if (!list.rows.length && !list.groups.length) {
        if (!control) return [];
        guard(page,signal);
        if (await control.getAttribute('aria-expanded')!=='true') {
          await control.click({timeout:3000});
          opened=true;
        }
      }
      let stable='';
      // Wait for a stable list instead of accepting only the first mounted row.
      for (let attempt=0;attempt<19;attempt++) {
        await pause(125,signal);
        list=await scan(page,control,signal);
        const snapshot=JSON.stringify(list);
        if ((list.rows.length || list.groups.length) && snapshot===stable) break;
        stable=snapshot;
      }
      const rootRows=list.rows;
      let candidates=rootRows;
      if (!choose || !rootRows.some(row=>row.id===choose.id)) {
        for (const group of list.groups) {
          const el=await target(page,control,group,signal);
          try {
            guard(page,signal);
            await el.hover({timeout:1800});
            nested=true;
            let extra=[];
            for (let i=0;i<12;i++) {
              await pause(130,signal);
              const current=await scan(page,control,signal);
              const before=extra;
              extra=current.rows.filter(row=>!rootRows.some(old=>old.id===row.id && old.name===row.name));
              if (extra.length && JSON.stringify(extra)===JSON.stringify(before)) break;
              if (i===4 && !extra.length && await el.getAttribute('aria-expanded')!=='true') {
                guard(page,signal);
                await el.click({timeout:1800});
              }
            }
            candidates=[...candidates,...extra];
            if (choose && extra.some(row=>row.id===choose.id)) break;
          } finally {await el.dispose();}
        }
      }
      const unique=candidates.filter(m=>candidates.filter(other=>m.id===other.id).length===1);
      if (choose) {
        const match=unique.find(m=>m.id===choose.id && m.name===choose.name);
        if (!match) throw problem(400,'model_missing','Das gewählte Modell ist im ChatGPT-Menü nicht verfügbar.');
        if (!match.checked) {
          match.before=control ? await control.evaluate(e=>e.innerText||e.getAttribute('aria-label')) : '';
          const el=await target(page,control,match,signal);
          try {
            guard(page,signal);
            await el.click({timeout:3500});
            await pause(300,signal);
          } finally {await el.dispose();}
        }
      }
      return unique;
    } finally {
      // Preserve a manually opened menu on discovery. Before typing ensure
      // any picker opened by the bridge is out of the way.
      if ((opened || choose || nested) && !page.isClosed() && !signal?.aborted) {
        for (let i=0;i<(nested?2:1);i++) {
          const current=await scan(page,control,signal);
          if (!current.rows.length && !current.groups.length) break;
          await page.keyboard.press('Escape');
          await pause(90,signal);
        }
      }
      await control?.dispose();
    }
  }

  async function select(page,model,signal) {
    const list=await menu(page,signal,model);
    const selected=list.find(m=>m.id===model.id);
    if (!selected) throw problem(400,'model_missing','ChatGPT bietet das Modell nicht an.');
    if (selected.checked) return;
    for (let i=0;i<5;i++) {
      guard(page,signal);
      const control=await trigger(page);
      if (control) {
        const text=await control.evaluate(e=>e.innerText||e.getAttribute('aria-label'));
        await control.dispose();
        if (!confirms(selected.before,model.name) && confirms(text,model.name) &&
            list.filter(m=>confirms(text,m.name)).length===1) return;
      }
      await pause(150,signal);
    }
    const refreshed=await menu(page,signal);
    if (!refreshed.some(m=>m.id===model.id && m.checked))
      throw problem(409,'unverified','ChatGPT hat die Modellwahl nicht bestätigt. Keine Nachricht gesendet.');
  }
  async function hasTrigger(page) {
    const handle=await trigger(page);
    if (!handle) return false;
    await handle.dispose();
    return true;
  }
  return {menu,select,hasTrigger};
}
module.exports={createPicker,option,confirms};
