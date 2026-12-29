'use strict';

// Local-only regression for the desktop reply reader. Use the same question
// in old, hidden and new turns so a match on text alone would leak a reply.
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {chat}=require('./src/page.cjs');

const route='/c/test-thread-01';
const url='https://chatgpt.com'+route;
const html=`<!doctype html><meta charset="utf-8">
  <aside><div data-turn="user">Seitenleiste</div></aside>
  <main>
    <section data-testid="conversation-turn-14" data-turn="user" data-turn-id="existing">
      <div data-message-author-role="user" data-message-id="old">Gleiche Frage</div>
    </section>
    <article data-turn="assistant"><div class="markdown">Alte Antwort</div></article>
  </main>
  <div data-composer-surface>
    <textarea id="prompt-textarea"></textarea>
    <button data-testid="send-button">Senden</button>
    <div data-turn="user">Gleiche Frage</div>
  </div>
  <script>
    window.clicks=0;
    const historyList=document.querySelector('main');
    document.querySelector('button').onclick=()=>{
      clicks++;
      document.querySelector('textarea').value='';
      // No new user turn yet. Drop one of two nested markers on the old
      // question. Neither a stale reply nor an invisible clone may be sent.
      historyList.querySelector('[data-message-id]').removeAttribute('data-message-author-role');
      historyList.insertAdjacentHTML('beforeend',
        '<article aria-hidden="true" data-turn="user">Gleiche Frage</article>'+
        '<article data-turn="assistant"><div class="markdown">Fremde Antwort</div></article>');
      setTimeout(()=>{
        // A virtual list may replace the old pair, keeping the count constant.
        historyList.innerHTML='<section data-testid="conversation-turn-18"><h5 class="sr-only">Du hast gesagt:</h5>'+
          '<div></div><button>Kopieren</button></section>'+
          '<section data-testid="conversation-turn-19"><h6 class="sr-only">ChatGPT hat gesagt:</h6>'+
          '<div class="thinking"><div class="markdown">Warten</div></div>'+
          '<div class="markdown"><p>Neue <strong>Antwort</strong></p></div>'+
          '<div aria-hidden="true"><div class="markdown">Versteckt</div></div>'+
          '<button data-testid="copy-turn-action-button">Kopieren</button></section>';
        setTimeout(()=>historyList.querySelector('section div').textContent=window.actual,400);
      },900);
    };
  </script>`;

async function run() {
  const executablePath=process.env.TMP_BRIDGE_BROWSER;
  const browser=await chromium.launch({headless:true,...(executablePath ? {executablePath} : {channel:'chrome'})});
  try {
    const page=await browser.newPage({serviceWorkers:'block'});
    await page.route('**/*',r=>r.request().url()===url ?
      r.fulfill({contentType:'text/html; charset=utf-8',body:html}) : r.abort());
    for (const match of [true,false]) {
      await page.goto(url);
      await page.evaluate(value=>window.actual=value,match ? 'Gleiche Frage' : 'Andere Frage');
      const seen=[];
      const answer=chat(page,{route,prompt:'Gleiche Frage',signal:AbortSignal.timeout(20000),onSnapshot:text=>seen.push(text)});
      if (match) {
        assert.equal(await answer,'Neue **Antwort**');
        assert.deepEqual(seen,['Neue **Antwort**']);
      } else {
        await assert.rejects(answer,{code:'browser_changed'});
        assert.deepEqual(seen,[]);
      }
      assert.equal(await page.evaluate(()=>window.clicks),1);
    }
    await page.evaluate(()=>document.body.insertAdjacentHTML('afterbegin','<div id="challenge-stage">Prüfung</div>'));
    await assert.rejects(chat(page,{route,prompt:'Nicht senden'}),{code:'browser_challenge'});
    assert.equal(await page.evaluate(()=>window.clicks),1);
    console.log('Turn isolation passed: duplicate prompt, hidden copies, delayed content, changed IDs, wrong prompt, blocked submit.');

    // The complete reply can already be on screen at the first poll, with no
    // generation control ever observed. Never take the text of a suggestion,
    // a sidebar chat, a draft, a quoted prompt or a second answer as evidence.
    for (const mode of ['instant','ambiguous','unmatched']) {
      await page.goto(url);
      await page.evaluate(mode=>{
        const main=document.querySelector('main');
        main.replaceChildren();
        const layout=document.createElement('div');
        layout.dataset.testid='sidebar-layout';
        main.replaceWith(layout);
        layout.append(main);
        history.replaceState(null,'','/');
        document.querySelector('button').onclick=()=>{
          clicks++;
          document.querySelector('textarea').value='';
          history.replaceState(null,'','/c/instant-test');
          main.innerHTML='<aside>Testfrage</aside><div hidden>Testfrage</div>'+
            '<div data-composer-surface>Testfrage</div><button>Testfrage</button>'+
            (mode==='unmatched' ? '' : '<div><span>Testfrage</span></div>')+
            '<div><div class="markdown"><p>Start</p><p class="prose">Testfrage</p>'+
            '<div class="thinking">Intern</div><p>Ende</p></div>'+
            '<button data-testid="copy-turn-action-button">Kopieren</button></div>'+
            (mode==='ambiguous' ? '<article data-turn="assistant"><div class="markdown">Fremd</div></article>' : '');
        };
      },mode);
      const seen=[];
      const answer=chat(page,{route:'',prompt:'Testfrage',signal:AbortSignal.timeout(35000),onSnapshot:text=>seen.push(text)});
      if (mode==='instant') {
        assert.equal(await answer,'Start\n\nTestfrage\n\nEnde');
        assert.deepEqual(seen,['Start\n\nTestfrage\n\nEnde']);
      } else {
        await assert.rejects(answer,e=>{
          assert.equal(e.code,mode==='ambiguous' ? 'browser_changed' : 'browser_reply_unmatched');
          assert.doesNotMatch(e.message,/Testfrage|Fremd|instant-test|Intern/);
          if (mode==='unmatched') assert.match(e.message,/Frage 0, Antwort 1, Markdown 1, Eingabe geleert 1/);
          return true;
        });
        assert.deepEqual(seen,[]);
      }
      assert.equal(await page.evaluate(()=>window.clicks),1);
    }
    console.log('Instant reply passed: missing author markers, no stop button, safe rejection of missing or ambiguous pairs.');
  } finally { await browser.close(); }
}

run().catch(error=>{console.error(error);process.exitCode=1;});
