import { all, get, put } from './services/database.js';
import { nextReviewDate } from './services/scheduler.js';

const $ = (selector) => document.querySelector(selector);
const COURSE = window.MY_ENGLISH_COURSE;
const today = () => new Date().toISOString().slice(0, 10);
const pageTitles = { home: 'Головна', vocabulary: 'Словник', speaking: 'Розмовна практика', grammar: 'Граматика', progress: 'Мій прогрес', settings: 'Налаштування' };
let lastSpoken = '';
let currentLesson = null;
let reviewQueue = [];
let reviewIndex = 0;
let toastTimer;

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}
function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('show'), 2600);
}
function speak(text) {
  lastSpoken = text;
  if (!('speechSynthesis' in window)) return toast('Цей браузер не підтримує озвучення.');
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'en-US';
  utterance.rate = 0.88;
  window.speechSynthesis.speak(utterance);
}
function navigate(view) {
  document.querySelectorAll('.view').forEach((element) => element.classList.toggle('active', element.id === `view-${view}`));
  document.querySelectorAll('.nav-item').forEach((element) => element.classList.toggle('active', element.dataset.view === view));
  $('#page-title').textContent = pageTitles[view] || 'Головна';
  if (view === 'progress') refreshStats();
  if (view === 'vocabulary') renderDictionary();
}
document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => navigate(button.dataset.view)));
document.querySelectorAll('[data-go]').forEach((button) => button.addEventListener('click', () => navigate(button.dataset.go)));

async function loadSettings() {
  const theme = await get('settings', 'theme');
  if (theme?.value) document.documentElement.dataset.theme = theme.value;
  const preferences = await get('settings', 'preferences');
  if (preferences?.value) {
    $('#level-select').value = preferences.value.level || 'beginner';
    $('#track-select').value = preferences.value.track || 'general';
    $('#minutes-select').value = preferences.value.minutes || '15';
  }
}
$('#theme-toggle').addEventListener('click', async () => {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  await put('settings', { key: 'theme', value: theme });
});
$('#save-settings').addEventListener('click', async () => {
  await put('settings', { key: 'preferences', value: { level: $('#level-select').value, track: $('#track-select').value, minutes: $('#minutes-select').value } });
  toast('Налаштування збережено.');
});

async function completedLessons() { return (await all('lessons')).filter((lesson) => lesson.completed); }
async function refreshStats() {
  const words = await all('words');
  const known = words.filter((word) => word.status === 'known').length;
  const review = words.filter((word) => word.status !== 'known').length;
  const completed = await completedLessons();
  const activity = await all('activity');
  const next = COURSE.lessons.find((lesson) => !completed.some((record) => record.id === lesson.id));
  $('#stat-day').textContent = `${Math.min(completed.length + 1, 60)} / 60`;
  $('#stat-words').textContent = words.length;
  $('#stat-streak').textContent = `${activity.length} 🔥`;
  $('#progress-total').textContent = words.length;
  $('#progress-known').textContent = known;
  $('#progress-review').textContent = review;
  $('#today-topic').textContent = next ? `${next.titleUk} — ${next.title}` : 'Курс завершено';
  $('#lesson-status').textContent = next ? 'Готовий до навчання' : 'Усі уроки завершено ✓';
  renderRoadmap(completed);
}
function renderRoadmap(completed) {
  const host = $('#course-roadmap');
  if (!host) return;
  host.innerHTML = COURSE.lessons.map((lesson) => {
    const done = completed.some((record) => record.id === lesson.id);
    return `<div class="lesson-card"><div class="lesson-icon">${done ? '✓' : lesson.day}</div><div class="lesson-info"><h3>${escapeHtml(lesson.titleUk)} — ${escapeHtml(lesson.title)}</h3><p>${lesson.track === 'it' ? 'IT English' : 'Speaking English'} · 10 слів</p></div><button class="secondary-button" data-open-day="${lesson.day}">${done ? 'Повторити' : 'Відкрити'}</button></div>`;
  }).join('');
  host.querySelectorAll('[data-open-day]').forEach((button) => button.addEventListener('click', () => openLesson(Number(button.dataset.openDay))));
}
async function saveLessonWords(lesson) {
  for (const word of lesson.words) {
    const previous = await get('words', word.id);
    if (!previous) await put('words', { ...word, lessonId: lesson.id, status: 'learning', createdAt: new Date().toISOString(), due: today(), intervalDays: 0 });
  }
}
async function openLesson(day) {
  const lesson = COURSE.lessons[day - 1];
  if (!lesson) return;
  currentLesson = lesson;
  await saveLessonWords(lesson);
  const saved = await get('lessons', lesson.id);
  const host = $('#lesson-content');
  host.innerHTML = `
    <div class="section-heading"><div><span class="eyebrow">ДЕНЬ ${lesson.day} / 60 · ${lesson.track === 'it' ? 'IT ENGLISH' : 'SPEAKING ENGLISH'}</span><h2>${escapeHtml(lesson.titleUk)} — ${escapeHtml(lesson.title)}</h2></div><span class="pill">${saved?.completed ? 'Завершено ✓' : '15 хвилин'}</span></div>
    <article class="notice"><b>Фраза для практики:</b><h3>${escapeHtml(lesson.prompt)}</h3><button id="speak-prompt" class="secondary-button">🔊 Прослухати</button><p><b>Граматика:</b> ${escapeHtml(lesson.grammar)}</p></article>
    <div class="word-grid">${lesson.words.map((word, index) => `<article class="word-card"><span class="eyebrow">WORD ${String(index + 1).padStart(2, '0')}</span><h3>${escapeHtml(word.word)}</h3><div class="translation">${escapeHtml(word.translation)}</div><p><b>${escapeHtml(word.example)}</b><br>${escapeHtml(word.exampleTranslation)}</p><button data-speak-word="${index}">🔊 Вимова</button> <button data-mark-known="${index}" class="${word.status === 'known' ? 'known' : ''}">Позначити як знаю</button></article>`).join('')}</div>
    <article class="notice"><b>Speaking task:</b><p>${escapeHtml(lesson.speakingTask)}</p><p>${escapeHtml(lesson.speakingHelp)}</p><textarea id="lesson-answer" rows="3" placeholder="Напиши свою відповідь англійською..."></textarea><p id="lesson-feedback" class="helper-text">Локальна перевірка підкаже, чи відповідь схожа на повне речення. Це не AI-оцінювання.</p><button id="check-lesson-answer" class="secondary-button">Перевірити відповідь</button> <button id="complete-lesson" class="primary-button">${saved?.completed ? 'Урок уже завершено' : 'Завершити урок'}</button></article>`;
  $('#speak-prompt').onclick = () => speak(lesson.prompt);
  host.querySelectorAll('[data-speak-word]').forEach((button) => button.addEventListener('click', () => speak(lesson.words[Number(button.dataset.speakWord)].word)));
  host.querySelectorAll('[data-mark-known]').forEach((button) => button.addEventListener('click', async () => {
    const word = lesson.words[Number(button.dataset.markKnown)];
    const record = await get('words', word.id);
    record.status = record.status === 'known' ? 'learning' : 'known';
    await put('words', record);
    button.classList.toggle('known', record.status === 'known');
    button.textContent = record.status === 'known' ? '✓ Знаю' : 'Позначити як знаю';
    await refreshStats();
  }));
  $('#check-lesson-answer').onclick = () => {
    const answer = $('#lesson-answer').value.trim();
    const feedback = $('#lesson-feedback');
    const count = answer.split(/\s+/).filter(Boolean).length;
    if (count < 4) feedback.textContent = 'Спробуй написати щонайменше 4 слова. Наприклад: I usually work in the morning.';
    else if (!/\b(i|you|we|they|he|she|it|there)\b/i.test(answer)) feedback.textContent = 'Спробуй додати підмет I / you / we / they на початку речення.';
    else { feedback.textContent = 'Є підмет і повна фраза — добре! Прочитай відповідь уголос і додай ще одну деталь.'; speak(answer); }
  };
  $('#complete-lesson').onclick = async () => {
    const record = await get('lessons', lesson.id) || { id: lesson.id, day: lesson.day };
    if (record.completed) return toast('Цей урок уже завершено.');
    record.completed = true;
    record.completedAt = new Date().toISOString();
    await put('lessons', record);
    await put('activity', { date: today(), lessonId: lesson.id });
    $('#complete-lesson').textContent = 'Урок завершено ✓';
    toast('Урок завершено. 10 слів збережено у словнику.');
    await refreshStats();
  };
  navigate('vocabulary');
}
async function openNextLesson() {
  const completed = await completedLessons();
  const next = COURSE.lessons.find((lesson) => !completed.some((record) => record.id === lesson.id));
  if (!next) return toast('Вітаю! Ти завершив 60-денний курс.');
  await openLesson(next.day);
}
$('#generate-lesson').addEventListener('click', openNextLesson);
$('#start-lesson').addEventListener('click', openNextLesson);
$('#open-vocabulary').addEventListener('click', () => navigate('vocabulary'));

async function renderDictionary() {
  const words = await all('words');
  const known = words.filter((word) => word.status === 'known').length;
  const host = $('#lesson-content');
  if (!words.length) {
    host.innerHTML = '<div class="empty-state"><div class="empty-icon">▤</div><h3>Словник поки порожній</h3><p>Почни перший урок — 10 слів автоматично збережуться тут.</p></div>';
    return;
  }
  host.innerHTML = `<div class="section-heading"><div><span class="eyebrow">ТВОЯ ЛОКАЛЬНА БАЗА СЛІВ</span><h2>${words.length} слів · ${known} знаю</h2></div><div><button class="secondary-button" id="start-review">Повторити слова</button> <button class="secondary-button" id="export-words">Експорт JSON</button></div></div><input id="dictionary-search" placeholder="Пошук англійського слова або перекладу"><div class="word-grid" id="dictionary-list"></div>`;
  const draw = () => {
    const query = $('#dictionary-search').value.toLowerCase();
    const filtered = words.filter((word) => word.word.toLowerCase().includes(query) || word.translation.toLowerCase().includes(query));
    $('#dictionary-list').innerHTML = filtered.map((word) => `<article class="word-card"><h3>${escapeHtml(word.word)}</h3><div class="translation">${escapeHtml(word.translation)}</div><p>${word.status === 'known' ? '✓ Вивчено' : 'На повторення'}</p><button data-dict-speak="${word.id}">🔊</button> <button data-dict-known="${word.id}">${word.status === 'known' ? 'Повернути на повторення' : 'Позначити як знаю'}</button></article>`).join('') || '<p>Нічого не знайдено.</p>';
    $('#dictionary-list').querySelectorAll('[data-dict-speak]').forEach((button) => button.onclick = () => speak(words.find((word) => word.id === button.dataset.dictSpeak).word));
    $('#dictionary-list').querySelectorAll('[data-dict-known]').forEach((button) => button.onclick = async () => {
      const word = await get('words', button.dataset.dictKnown);
      word.status = word.status === 'known' ? 'learning' : 'known';
      await put('words', word); renderDictionary(); refreshStats();
    });
  };
  $('#dictionary-search').oninput = draw;
  draw();
  $('#export-words').onclick = exportBackup;
  $('#start-review').onclick = startReview;
}
async function startReview() {
  const allWords = await all('words');
  const dueToday = allWords.filter((word) => word.status !== 'known' && (!word.due || word.due <= today()));
  reviewQueue = dueToday.length ? dueToday : allWords.filter((word) => word.status !== 'known');
  reviewIndex = 0;
  if (!reviewQueue.length) return toast('Немає слів для повторення. Додай новий урок.');
  drawReviewCard();
}
function drawReviewCard() {
  const word = reviewQueue[reviewIndex];
  if (!word) { renderDictionary(); toast('Повторення завершено.'); return; }
  const host = $('#lesson-content');
  host.innerHTML = `<div class="section-heading"><div><span class="eyebrow">ПОВТОРЕННЯ · ${reviewIndex + 1} / ${reviewQueue.length}</span><h2>${escapeHtml(word.word)}</h2></div><span class="pill">${escapeHtml(word.translation ? 'Переклад приховано' : '')}</span></div><article class="notice"><button id="show-translation" class="secondary-button">Показати переклад</button><p id="review-translation" class="translation hidden">${escapeHtml(word.translation)}</p><p><button id="review-speak" class="secondary-button">🔊 Прослухати</button></p><p>Оціни, наскільки легко згадав слово:</p><button data-review-rate="0" class="secondary-button">Складно</button> <button data-review-rate="1" class="secondary-button">Пам’ятаю</button> <button data-review-rate="2" class="primary-button">Легко</button></article>`;
  $('#show-translation').onclick = () => $('#review-translation').classList.remove('hidden');
  $('#review-speak').onclick = () => speak(word.word);
  host.querySelectorAll('[data-review-rate]').forEach((button) => button.onclick = async () => {
    const score = Number(button.dataset.reviewRate);
    const record = await get('words', word.id);
    record.level = score === 0 ? 0 : Math.min(4, (record.level || 0) + (score === 2 ? 2 : 1));
    record.status = record.level >= 4 ? 'known' : 'learning';
    record.due = nextReviewDate(score === 0 ? 0 : record.level);
    await put('words', record);
    reviewIndex += 1;
    drawReviewCard();
  });
}
async function exportBackup() {
  const data = { exportedAt: new Date().toISOString(), lessons: await all('lessons'), words: await all('words'), activity: await all('activity'), settings: await all('settings') };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a'); link.href = url; link.download = 'my-english-ai-backup.json'; link.click(); URL.revokeObjectURL(url);
  toast('Резервну копію підготовлено.');
}
async function importBackup(file) {
  const data = JSON.parse(await file.text());
  for (const store of ['lessons', 'words', 'activity', 'settings']) if (Array.isArray(data[store])) for (const item of data[store]) await put(store, item);
  await refreshStats(); await renderDictionary(); toast('Резервну копію імпортовано.');
}

function localTutorReply(message) {
  const text = message.trim(); const lower = text.toLowerCase();
  if (/\b(hi|hello|hey)\b/.test(lower)) return 'Hello! Nice to meet you. How are you today?';
  if (/\b(my name is|i am called)\b/.test(lower)) return 'Nice to meet you! Where are you from?';
  if (/\b(i like|i love|i enjoy)\b/.test(lower)) return 'Great! What else do you like doing in your free time?';
  if (/\b(work|job|developer|programmer|code|app|website|software)\b/.test(lower)) return 'Good! Try this phrase: “I work on ...”. What project are you working on?';
  if (/\b(thank you|thanks)\b/.test(lower)) return 'You are welcome! What do you usually do in the morning?';
  if (/\b(help|don't understand|do not understand)\b/.test(lower)) return 'No problem. Use this pattern: “I usually ...”. Example: “I usually drink coffee in the morning.”';
  if (/\b(what|where|when|who|why|how)\b/.test(lower)) return 'Good question! Try to answer it in one or two short sentences. Can you give an example?';
  if (text.split(/\s+/).length < 4) return 'Good start! Please add a few more words. Try: “I usually ... because ...”.';
  return 'Well done! Add one more detail: when, where, or why. Your next question: “Can you tell me more?”';
}
function appendMessage(role, text) {
  const item = document.createElement('div'); item.className = `message ${role}`; item.textContent = text;
  $('#chat-messages').append(item); $('#chat-messages').scrollTop = $('#chat-messages').scrollHeight;
}
$('#chat-form').addEventListener('submit', async (event) => {
  event.preventDefault(); const input = $('#chat-input'); const message = input.value.trim(); if (!message) return;
  input.value = ''; appendMessage('user', message);
  const reply = localTutorReply(message); appendMessage('assistant', reply);
  await put('chat', { role: 'user', content: message, createdAt: new Date().toISOString() });
  await put('chat', { role: 'assistant', content: reply, createdAt: new Date().toISOString() });
});
$('#speak-last')?.addEventListener('click', () => lastSpoken ? speak(lastSpoken) : toast('Спочатку обери фразу для озвучення.'));

const grammar = [
  ['Present Simple', 'I work every day. — Я працюю щодня.', 'Для звичок і фактів: I/you/we/they + дієслово; he/she/it + дієслово із -s.'],
  ['To be', 'I am ready. You are here. — Я готовий. Ти тут.', 'am — з I; is — з he/she/it; are — з you/we/they.'],
  ['There is / There are', 'There is a book. There are two chairs.', 'There is — один предмет; There are — кілька предметів.'],
  ['Past Simple', 'I worked yesterday. — Я працював учора.', 'Для завершеної дії в минулому. У правильних дієсловах часто додаємо -ed.'],
  ['Future: going to', 'I am going to study. — Я збираюся навчатися.', 'План на майбутнє: am/is/are + going to + дієслово.'],
  ['Can / Could', 'Can you help me? — Можеш мені допомогти?', 'Can — можливість або просте прохання; Could — ввічливіше прохання.']
];
$('#view-grammar').innerHTML = `<span class="eyebrow">ГРАМАТИКА ЧЕРЕЗ ПРИКЛАДИ</span><h2>Коротко й практично</h2>${grammar.map((item, i) => `<article class="notice"><h3>${item[0]}</h3><p><b>${item[1]}</b></p><p>${item[2]}</p><input data-grammar-input="${i}" placeholder="Склади власне речення англійською"><button data-grammar-check="${i}" class="secondary-button">Перевірити</button><p id="grammar-result-${i}" class="helper-text"></p></article>`).join('')}`;
$('#view-grammar').querySelectorAll('[data-grammar-check]').forEach((button) => button.onclick = () => {
  const index = Number(button.dataset.grammarCheck); const answer = $(`[data-grammar-input="${index}"]`).value.trim();
  $(`#grammar-result-${index}`).textContent = answer.split(/\s+/).filter(Boolean).length >= 4 ? 'Добре! Прочитай своє речення вголос.' : 'Спробуй скласти повне речення з чотирьох або більше слів.';
});
$('#view-progress').insertAdjacentHTML('beforeend', '<article class="notice"><h3>Програма 60 днів</h3><p>Відкривай уроки послідовно або повертайся до вже пройдених.</p><div id="course-roadmap"></div><hr><h3>Резервна копія</h3><p>Експортуй прогрес у JSON, щоб перенести його на інший пристрій.</p><button id="progress-export" class="secondary-button">Експортувати прогрес</button> <label class="secondary-button" for="backup-import">Імпортувати JSON</label><input id="backup-import" type="file" accept="application/json" hidden></article>');
$('#progress-export').onclick = exportBackup;
$('#backup-import').onchange = (event) => { if (event.target.files[0]) importBackup(event.target.files[0]).catch(() => toast('Не вдалося імпортувати файл. Перевір формат JSON.')); };

async function init() {
  try {
    await loadSettings(); await refreshStats();
    const unfinished = (await all('lessons')).filter((lesson) => !lesson.completed).sort((a, b) => a.day - b.day)[0];
    if (unfinished) await openLesson(unfinished.day);
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  } catch (error) { console.error(error); toast('Не вдалося відкрити IndexedDB. Перевір підтримку браузера.'); }
}
init();
