const $ = (id) => document.getElementById(id);
const messagesEl = $("messages");
const form = $("chatForm");
const promptEl = $("prompt");
const sendButton = $("sendButton");
let history = [];
let controller = null;

function showWelcome() {
  messagesEl.innerHTML = `<div class="welcome" id="welcome"><div class="welcome-symbol">✦</div><p class="eyebrow">ASTRA / QWEN</p><h2>Добро пожаловать.</h2><p class="welcome-copy">Задай вопрос, придумай идею или начни новый проект. ASTRA подключится к твоей локальной модели.</p><div class="suggestions"><button data-prompt="Помоги мне составить план нового проекта">✧ План проекта</button><button data-prompt="Объясни сложную тему простыми словами">⌘ Объяснить тему</button><button data-prompt="Напиши пример кода на Python">⟨/⟩ Написать код</button></div></div>`;
}
function addMessage(role, content = "") {
  const row = document.createElement("div");
  row.className = "message " + role;
  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.textContent = role === "user" ? "Я" : "✦";
  const body = document.createElement("div");
  body.className = "message-body";
  const label = document.createElement("div");
  label.className = "message-role";
  label.textContent = role === "user" ? "ВЫ" : "ASTRA";
  const text = document.createElement("div");
  text.textContent = content;
  body.append(label, text);
  row.append(avatar, body);
  messagesEl.append(row);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return {row, body, text};
}
async function checkHealth() {
  try {
    const r = await fetch("/api/health");
    const data = await r.json();
    $("statusDot").className = "dot " + (data.connected ? "online" : "offline");
    $("statusText").textContent = data.connected ? "Модель подключена" : "Модель не подключена";
    $("modelName").textContent = data.model || "Локальный сервер";
  } catch {
    $("statusDot").className = "dot offline";
    $("statusText").textContent = "Сервер недоступен";
  }
}
async function sendMessage(value) {
  const content = value.trim();
  if (!content) return;
  if (controller) { controller.abort(); controller = null; sendButton.textContent = "↑"; sendButton.disabled = false; return; }
  $("welcome")?.remove();
  history.push({role:"user", content});
  addMessage("user", content);
  promptEl.value = "";
  promptEl.style.height = "auto";
  const assistant = addMessage("assistant");
  controller = new AbortController();
  sendButton.textContent = "■";
  sendButton.disabled = false;
  let answer = "";
  try {
    const response = await fetch("/api/chat", {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({messages:history, temperature:0.7, max_tokens:2048}),
      signal:controller.signal
    });
    if (!response.ok || !response.body) throw new Error("Ошибка HTTP " + response.status);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, {stream:true});
      const parts = buffer.split("\n\n");
      buffer = parts.pop() || "";
      for (const part of parts) {
        const line = part.split("\n").find(x => x.startsWith("data:"));
        if (!line) continue;
        const raw = line.slice(5).trim();
        if (raw === "[DONE]") continue;
        const data = JSON.parse(raw);
        if (data.error) throw new Error(data.error);
        if (data.content) { answer += data.content; assistant.text.textContent = answer; messagesEl.scrollTop = messagesEl.scrollHeight; }
      }
    }
    if (answer) history.push({role:"assistant", content:answer});
    else if (!assistant.text.textContent) assistant.text.textContent = "Модель завершила ответ без текста.";
  } catch (err) {
    if (err.name !== "AbortError") {
      assistant.body.classList.add("error");
      assistant.text.textContent = "Не удалось получить ответ: " + err.message + ". Проверь, запущена ли модель и верно ли указан ASTRA_API_BASE.";
    }
  } finally {
    controller = null;
    sendButton.textContent = "↑";
    sendButton.disabled = false;
    checkHealth();
  }
}
form.addEventListener("submit", e => { e.preventDefault(); sendMessage(promptEl.value); });
promptEl.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
promptEl.addEventListener("input", () => { promptEl.style.height = "auto"; promptEl.style.height = Math.min(promptEl.scrollHeight, 180) + "px"; });
$("newChat").addEventListener("click", () => { if (controller) controller.abort(); controller = null; history = []; showWelcome(); });
$("clearChat").addEventListener("click", () => { history = []; showWelcome(); });
messagesEl.addEventListener("click", e => { const button = e.target.closest("[data-prompt]"); if (button) sendMessage(button.dataset.prompt); });
checkHealth();
setInterval(checkHealth, 15000);
