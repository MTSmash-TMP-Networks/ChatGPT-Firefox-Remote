MOCK_HTML = r'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ChatGPT Remote Control - Mock Chat</title>
<style>
  :root { font-family: system-ui, sans-serif; color-scheme: light dark; }
  body { margin: 0; background: Canvas; color: CanvasText; }
  main { max-width: 860px; margin: 0 auto; padding: 28px 18px 130px; }
  .note { opacity: .7; margin-bottom: 24px; }
  .message { border: 1px solid color-mix(in srgb, CanvasText 18%, transparent); border-radius: 16px; padding: 14px 16px; margin: 12px 0; white-space: pre-wrap; }
  .user { margin-left: 20%; }
  .assistant { margin-right: 12%; }
  .composer { position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); width: min(820px, calc(100% - 36px)); display: flex; gap: 8px; background: Canvas; padding: 10px; border: 1px solid color-mix(in srgb, CanvasText 20%, transparent); border-radius: 18px; }
  textarea { flex: 1; min-height: 54px; resize: vertical; font: inherit; padding: 10px; }
  button { min-width: 90px; font: inherit; }
</style>
</head>
<body>
<main>
  <h1>Mock Chat</h1>
  <p class="note">Use this page to test the full Firefox extension + bridge chain without depending on ChatGPT's DOM.</p>
  <div id="messages"></div>
</main>
<form class="composer" id="mock-form">
  <textarea id="mock-composer" placeholder="Type a prompt"></textarea>
  <button id="mock-send" type="submit">Send</button>
</form>
<script>
const form = document.getElementById('mock-form');
const input = document.getElementById('mock-composer');
const messages = document.getElementById('messages');
let timer = null;

function addMessage(role, text) {
  const wrap = document.createElement('div');
  wrap.className = 'message ' + role;
  wrap.dataset.messageAuthorRole = role;
  const body = document.createElement('div');
  body.className = 'markdown';
  body.textContent = text;
  wrap.appendChild(body);
  messages.appendChild(wrap);
  return body;
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const prompt = input.value.trim();
  if (!prompt || timer) return;
  addMessage('user', prompt);
  input.value = '';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const out = addMessage('assistant', '');
  const answer = `Mock response received.\\n\\nYou sent: ${prompt}\\n\\nThis text is streamed gradually so the bridge can test delta handling.`;
  let i = 0;
  const stop = document.createElement('button');
  stop.type = 'button';
  stop.id = 'mock-stop';
  stop.textContent = 'Stop';
  stop.style.position = 'fixed';
  stop.style.right = '18px';
  stop.style.bottom = '100px';
  document.body.appendChild(stop);
  const finish = () => {
    if (timer) clearInterval(timer);
    timer = null;
    stop.remove();
  };
  stop.addEventListener('click', finish, { once: true });
  timer = setInterval(() => {
    i += 2;
    out.textContent = answer.slice(0, i);
    if (i >= answer.length) finish();
  }, 35);
});
</script>
</body>
</html>'''
