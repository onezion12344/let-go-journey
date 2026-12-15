/* ── Exaholic Game — Main App v2 (Bilingual + Music + Immersive) ── */

let content = null, progress = null;
let currentStep = 'reading';
let timerInterval = null;
let secondsRemaining = 600;
let currentLang = 'zh';
let activeDay = null;
let switching = false;
let saving = false;

async function api(path, data) {
  const options = data === undefined ? {} : {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)
  };
  const response = await fetch(path, {...options, cache: 'no-store'});
  const body = await response.json();
  if (!response.ok) {
    const error = new Error(body.error || 'request_failed');
    error.status = response.status;
    throw error;
  }
  return body;
}

function text(zh, en) { return currentLang === 'en' ? en : zh; }
function status(message) { document.getElementById('app-status').textContent = message; }

function clearSession() {
  stopTimer();
  music.pause();
  document.querySelector('.music-player').classList.remove('open');
  document.getElementById('play-btn').textContent = '▶';
  progress = content = activeDay = null;
  document.querySelectorAll('input[type=password], textarea').forEach(el => el.value = '');
  document.getElementById('auth-login').style.display = 'block';
  document.getElementById('auth-register').style.display = 'none';
  document.getElementById('mood-chart')?.remove();
  showScreen('auth');
}

function requestError(error) {
  if (error.status === 401) {
    document.getElementById('delete-dialog').close();
    clearSession();
    return text('登入已過期，請重新登入。', 'Your session ended. Please sign in again.');
  }
  if (error.status === 429) return text('請稍後再試。', 'Too many attempts. Please try again later.');
  if (error.status === 409) return text('進度已更改；請重新整理。', 'Progress changed. Reload to continue.');
  return text('未能儲存或載入，請重試。', 'Could not save or load. Please try again.');
}

function applyLanguage() {
  document.documentElement.lang = currentLang === 'en' ? 'en' : 'zh-Hant';
  document.querySelectorAll('[data-en]').forEach(el => el.textContent = currentLang === 'en' ? el.dataset.en : el.dataset.zh);
  document.querySelectorAll('[data-en-placeholder]').forEach(el => el.placeholder = currentLang === 'en' ? el.dataset.enPlaceholder : el.dataset.zhPlaceholder);
  document.querySelectorAll('.lang-btn').forEach(el => el.textContent = text('English', '中文'));
  document.getElementById('btn-start').textContent = t('start');
  const more = document.getElementById('btn-continue');
  more.style.display = progress?.completed_days.length ? 'block' : 'none';
  if (progress) more.textContent = progress.completed_days.length === 30
    ? text('重溫旅程', 'Review Journey') : `${t('cont')} · ${t('day')} ${progress.current_day} ${t('days')}`;
}


// ── UI Strings (i18n) ──
const UI = {
  zh: {
    start: "開始旅程", cont: "繼續旅程", back: "返回", complete: "完成今天",
    next: "下一步 →", mood: "心情紀錄", action: "今日行動", reading_done: "我讀完了 →",
    mood_chart: "📊 心情趨勢", no_data: "還沒有心情記錄", music: "🎵 音樂",
    day: "第", days: "天", progress: "進度", loading: "載入中...",
    stats_high: "最高", stats_low: "最低", stats_avg: "平均", stats_days: "紀錄天數",
    level: "級", time_up: "⏱ 時間到！",
    mood_emoji: ["😢", "😢", "😢", "😐", "😐", "😐", "😊", "😊", "😊", "😊"],
    tracks: ["靜心旋律", "深空之聲", "輕雨白噪音"],
    chart_title: "心情趨勢圖",
  },
  en: {
    start: "Start Journey", cont: "Continue", back: "Back", complete: "Complete Today",
    next: "Next →", mood: "Mood Log", action: "Today's Action", reading_done: "I'm Done →",
    mood_chart: "📊 Mood Chart", no_data: "No mood records yet", music: "🎵 Music",
    day: "Day", days: "", progress: "Progress", loading: "Loading...",
    stats_high: "Highest", stats_low: "Lowest", stats_avg: "Average", stats_days: "Days",
    level: "", time_up: "⏱ Time's up!",
    mood_emoji: ["😢", "😢", "😢", "😐", "😐", "😐", "😊", "😊", "😊", "😊"],
    tracks: ["Calm Melody", "Deep Space", "Gentle Rain"],
    chart_title: "Mood Chart",
  }
};

function t(key) { return (UI[currentLang] || UI.zh)[key] || key; }

// ── Music Engine (Web Audio API) ──
class MusicEngine {
  constructor() {
    this.ctx = null;
    this.playing = false;
    this.currentTrack = 0;
    this.volume = 0.3;
    this.nodes = [];
    this.gain = null;
    this.loadState();
  }

  loadState() {
    try {
      const saved = localStorage.getItem('music_state');
      if (saved) {
        const s = JSON.parse(saved);
        this.volume = s.volume ?? 0.3;
        this.currentTrack = s.track ?? 0;
      }
    } catch(e) {}
  }

  saveState() {
    try {
      localStorage.setItem('music_state', JSON.stringify({
        volume: this.volume, track: this.currentTrack, playing: this.playing
      }));
    } catch(e) {}
  }

  async init() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this.volume;
      this.gain.connect(this.ctx.destination);
    }
  }

  play() {
    if (this.playing) return;
    this.init().then(() => {
      this.playing = true;
      this.startTrack();
      this.saveState();
    });
  }

  pause() {
    this.playing = false;
    this.stopTrack();
    this.saveState();
  }

  stopTrack() {
    this.nodes.forEach(n => { try { n.stop(); n.disconnect(); } catch(e) {} });
    this.nodes = [];
  }

  nextTrack(direction = 1) {
    this.currentTrack = (this.currentTrack + direction + 3) % 3;
    this.stopTrack();
    if (this.playing) this.startTrack();
    this.saveState();
  }

  startTrack() {
    if (!this.ctx || !this.gain) return;
    this.stopTrack();

    switch(this.currentTrack) {
      case 0: this.playPiano(); break;
      case 1: this.playPad(); break;
      case 2: this.playRain(); break;
    }
  }

  playPiano() {
    // Gentle piano chord progression: C-G-Am-F
    const notes = [
      [261.63, 329.63, 392.00], // C major
      [392.00, 493.88, 587.33], // G major
      [440.00, 523.25, 659.25], // Am
      [349.23, 440.00, 523.25], // F major
    ];
    const scheduleNext = (idx, time) => {
      if (!this.playing) return;
      const chord = notes[idx % 4];
      chord.forEach(freq => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        g.gain.setValueAtTime(0, time);
        g.gain.linearRampToValueAtTime(this.volume * 0.15, time + 0.1);
        g.gain.linearRampToValueAtTime(0, time + 2.5);
        osc.connect(g);
        g.connect(this.gain);
        osc.start(time);
        osc.stop(time + 2.5);
        this.nodes.push(osc);
      });
      setTimeout(() => scheduleNext(idx + 1, this.ctx.currentTime + 0.05), 2800);
    };
    scheduleNext(0, this.ctx.currentTime + 0.05);
  }

  playPad() {
    // Ambient pad: sustained tones with gentle modulation
    const freqs = [130.81, 196.00, 261.63, 392.00]; // C3, G3, C4, G4
    freqs.forEach(freq => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.value = freq;
      lfo.type = 'sine';
      lfo.frequency.value = 0.2 + Math.random() * 0.3;
      lfoGain.gain.value = 0.5;
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      g.gain.value = this.volume * 0.04;
      osc.connect(g);
      g.connect(this.gain);
      osc.start();
      lfo.start();
      this.nodes.push(osc, lfo, lfoGain);
    });
  }

  playRain() {
    // White noise rain sound
    const bufferSize = this.ctx.sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const g = this.ctx.createGain();
    g.gain.value = this.volume * 0.06;
    // Low-pass filter
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 800;
    source.connect(filter);
    filter.connect(g);
    g.connect(this.gain);
    source.start();
    this.nodes.push(source);
    // Low drone
    const drone = this.ctx.createOscillator();
    drone.type = 'sine';
    drone.frequency.value = 55;
    const dg = this.ctx.createGain();
    dg.gain.value = this.volume * 0.08;
    drone.connect(dg);
    dg.connect(this.gain);
    drone.start();
    this.nodes.push(drone);
  }

  setVolume(v) {
    this.volume = v;
    if (this.gain) this.gain.gain.value = v;
    this.saveState();
  }

  getTrackName() { return t('tracks')[this.currentTrack]; }
}

const music = new MusicEngine();

// ── Particles ──
function spawnParticles() {
  const count = 15;
  for (let i = 0; i < count; i++) {
    const p = document.createElement('div');
    p.className = 'particle';
    const size = 2 + Math.random() * 4;
    p.style.width = size + 'px';
    p.style.height = size + 'px';
    p.style.left = Math.random() * 100 + '%';
    p.style.animationDuration = (15 + Math.random() * 25) + 's';
    p.style.animationDelay = Math.random() * 20 + 's';
    document.body.appendChild(p);
  }
}

// ── Init ──
document.addEventListener('DOMContentLoaded', init);

async function init() {
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) spawnParticles();
  currentLang = navigator.language.startsWith('zh') ? 'zh' : 'en';
  applyLanguage();
  document.getElementById('auth-lang').onclick = () => {
    currentLang = currentLang === 'zh' ? 'en' : 'zh';
    applyLanguage();
  };
  setupGameListeners();
  const accounts = [['login', 'login'], ['reg', 'register']];
  for (const [prefix, route] of accounts) {
    const form = document.getElementById(prefix + '-form');
    const button = form.querySelector('button[type=submit]');
    const error = document.getElementById(prefix + '-error');
    form.onsubmit = async event => {
      event.preventDefault();
      const username = document.getElementById(prefix + '-username').value.trim();
      const password = document.getElementById(prefix + '-password').value;
      error.textContent = '';
      if (route === 'register' && password !== document.getElementById('reg-confirm').value) {
        error.textContent = text('兩次密碼不一致。', 'Passwords do not match.');
        return;
      }
      button.disabled = true;
      try {
        await api('/api/auth/' + route, {username, password});
        form.reset();
        await loadGame(route === 'register' ? currentLang : null);
      } catch (e) {
        error.textContent = ({
          invalid_login: text('用戶名或密碼不正確。', 'Incorrect username or password.'),
          invalid_registration: text('用戶名需 3–40 字；密碼至少 12 字。', 'Use a 3–40 character username and a password of at least 12 characters.'),
          username_unavailable: text('用戶名不可用。', 'That username is unavailable.')
        })[e.message] || requestError(e);
      } finally { button.disabled = false; }
    };
  }
  for (const [show, hide] of [['register', 'login'], ['login', 'register']]) {
    document.getElementById('show-' + show).onclick = event => {
      event.preventDefault();
      document.getElementById('auth-' + hide).style.display = 'none';
      document.getElementById('auth-' + show).style.display = 'block';
      document.getElementById('auth-' + show).querySelector('input').focus();
    };
  }
  document.getElementById('btn-logout').onclick = async () => {
    try { await api('/api/auth/logout', {}); clearSession(); status(''); }
    catch (e) { status(requestError(e)); }
  };
  const dialog = document.getElementById('delete-dialog');
  document.getElementById('btn-delete').onclick = () => dialog.showModal();
  document.getElementById('cancel-delete').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    document.getElementById('delete-form').reset();
    document.getElementById('delete-error').textContent = '';
  });
  document.getElementById('delete-form').onsubmit = async event => {
    event.preventDefault();
    const button = document.getElementById('confirm-delete');
    button.disabled = true;
    try {
      await api('/api/auth/delete', {password: document.getElementById('delete-password').value});
      dialog.close(); clearSession();
      status(text('帳號與進度已刪除。', 'Account and progress deleted.'));
    } catch (e) {
      document.getElementById('delete-error').textContent = e.message === 'invalid_login'
        ? text('密碼不正確。', 'Incorrect password.') : requestError(e);
    } finally { button.disabled = false; }
  };
  try {
    if ((await api('/api/auth/me')).logged_in) await loadGame();
  } catch (e) { status(requestError(e)); }
}

async function loadGame(preferred = null) {
  progress = preferred ? await api('/api/progress/lang', {lang: preferred}) : await api('/api/progress');
  content = await api('/api/content?lang=' + progress.lang);
  currentLang = progress.lang;
  applyLanguage();
  status('');
  showScreen('splash');
}

function setupGameListeners() {
  document.getElementById('btn-start').onclick = async () => {
    try { progress = await api('/api/progress/start', {}); showScreen('map'); renderMap(); }
    catch (e) { status(requestError(e)); }
  };
  document.getElementById('btn-continue').onclick = () => {
    showScreen('map'); renderMap();
  };
  document.getElementById('btn-back').onclick = () => {
    if (saving || switching) return;
    stopTimer(); showScreen('map'); renderMap();
  };
  document.getElementById('btn-view-map').onclick = () => {
    stopTimer(); showScreen('map'); renderMap();
  };

  document.querySelectorAll('.btn-next[data-to]').forEach(btn => {
    btn.onclick = (e) => {
      const target = btn.dataset.to;
      if (target === 'complete') completeDay();
      else showStep(target);
    };
  });

  document.getElementById('action-done').onchange = (e) => {
    document.getElementById('btn-complete-day').disabled = saving || !e.target.checked;
  };

  document.getElementById('mood-slider').oninput = (e) => {
    const val = parseInt(e.target.value);
    document.getElementById('mood-value').textContent = val;
    const faces = ['😢','😢','😢','😐','😐','😐','😊','😊','😊','😊'];
    document.getElementById('mood-face').textContent = faces[val - 1] || '😐';
  };
}

function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
  status('');
  window.scrollTo(0, 0);
}

async function toggleLang() {
  if (switching || saving) return;
  switching = true;
  const next = currentLang === 'zh' ? 'en' : 'zh';
  try {
    const newContent = await api('/api/content?lang=' + next);
    const newProgress = await api('/api/progress/lang', {lang: next});
    const gameActive = document.getElementById('game').classList.contains('active');
    const draft = document.getElementById('journal-input').value;
    const done = document.getElementById('action-done').checked;
    const mood = document.getElementById('mood-slider').value;
    const allowedMood = document.getElementById('save-mood').checked;
    const step = currentStep;
    currentLang = next;
    content = newContent;
    progress = newProgress;
    applyLanguage();
    if (document.getElementById('map').classList.contains('active')) renderMap();
    if (gameActive) {
      loadDay(activeDay, false);
      document.getElementById('journal-input').value = draft;
      document.getElementById('action-done').checked = done;
      document.getElementById('mood-slider').value = mood;
      document.getElementById('mood-slider').dispatchEvent(new Event('input'));
      document.getElementById('save-mood').checked = allowedMood;
      document.getElementById('btn-complete-day').disabled = !done;
      if (step === 'complete') showComplete(content.days[activeDay - 1]);
      else showStep(step);
    }
  } catch (e) { status(requestError(e)); }
  finally { switching = false; }
}

// ── Music UI ──
function toggleMusic() {
  if (music.playing) {
    music.pause();
    document.querySelector('.music-btn').classList.remove('playing');
  } else {
    music.play();
    document.querySelector('.music-btn').classList.add('playing');
  }
}

function toggleMusicPlayer() {
  document.querySelector('.music-player').classList.toggle('open');
}

// ── Map ──
function renderMap() {
  if (!content || !content.phases || !content.days) return;

  const track = document.getElementById('phases-track');
  track.innerHTML = '';
  const currentDay = progress.current_day || 1;

  content.phases.forEach(p => {
    const chip = document.createElement('div');
    chip.className = 'phase-chip';
    const allComplete = p.days.every(d => (progress.completed_days || []).includes(d));
    const inProgress = p.days.includes(currentDay);
    if (allComplete) chip.classList.add('completed');
    else if (inProgress) chip.classList.add('active');
    chip.innerHTML = `${p.icon} ${p.name}`;
    track.appendChild(chip);
  });

  const grid = document.getElementById('map-days');
  grid.innerHTML = '';

  content.days.forEach(d => {
    const cell = document.createElement('button');
    cell.className = 'day-cell';
    const isCompleted = (progress.completed_days || []).includes(d.day);
    const isCurrent = d.day === currentDay;
    const isLocked = d.day > currentDay;
    cell.type = 'button';
    cell.disabled = isLocked;
    cell.setAttribute('aria-label', `${t('day')} ${d.day} ${t('days')}: ${d.title}`);
    if (isCurrent && !isCompleted) cell.setAttribute('aria-current', 'step');
    if (isCompleted) cell.classList.add('completed');
    if (isCurrent) cell.classList.add('current');
    if (isLocked) cell.classList.add('locked');
    
    const badge = d.badge || '';
    const icon = badge.split(' ')[0] || '📝';
    cell.innerHTML = `<div class="day-icon">${isCompleted ? '✅' : icon}</div><div class="day-num">${d.day}</div>`;
    cell.addEventListener('click', () => { if (!isLocked) { showScreen('game'); loadDay(d.day); } });
    grid.appendChild(cell);
  });

  updateHeader();
}

function updateHeader() {
  const day = progress.current_day || 1;
  const phase = content.phases.find(p => p.days.includes(day)) || content.phases[0];
  document.getElementById('phase-icon').textContent = phase.icon;
  document.getElementById('phase-name').textContent = phase.name;
  document.getElementById('day-counter').textContent = `${t('day')} ${day} ${t('days')}`;
  
  const completed = (progress.completed_days || []).length;
  document.getElementById('progress-text').textContent = `${completed}/30`;
  const pct = Math.round(completed / 30 * 100);
  document.getElementById('progress-pct').textContent = `${pct}%`;
  const circumference = 94.2;
  document.getElementById('progress-circle').style.strokeDashoffset = circumference - (pct / 100 * circumference);
}

// ── Game Day ──
function loadDay(day, restart = true) {
  const dayData = content.days.find(d => d.day === day);
  if (!dayData) return;

  const phase = content.phases.find(p => p.days.includes(day));

  currentStep = 'reading';
  document.getElementById('phase-badge').textContent = `${phase.icon} ${phase.name}`;
  document.getElementById('game-day-label').textContent = `${t('day')} ${day}`;
  document.getElementById('action-done').checked = false;
  document.getElementById('btn-complete-day').disabled = true;
  document.getElementById('journal-input').value = progress.journal_entries?.[String(day)] || '';

  document.getElementById('step-reading-title').textContent = dayData.title;
  activeDay = day;
  const reviewed = progress.completed_days.includes(day);
  document.getElementById('reading-text').textContent = dayData.reading;
  document.getElementById('question-text').textContent = dayData.question;
  document.getElementById('action-text').textContent = dayData.action;
  document.getElementById('btn-reading-done').hidden = reviewed;
  document.getElementById('review-note').hidden = !reviewed;
  document.getElementById('mood-slider').value = '5';
  document.getElementById('mood-slider').dispatchEvent(new Event('input'));
  document.getElementById('save-mood').checked = false;
  showStep('reading');
  if (restart) {
    if (reviewed) { stopTimer(); document.getElementById('timer').textContent = ''; }
    else startTimer();
  }
}

function showStep(step) {
  document.querySelectorAll('.game-step').forEach(s => s.style.display = 'none');
  const el = document.getElementById(`step-${step}`);
  if (el) { el.style.display = 'block'; el.style.animation = 'none'; el.offsetHeight; el.style.animation = ''; }
  if (step === 'reading') {
    const btn = document.querySelector('.btn-next[data-to]');
    if (btn) btn.textContent = t('reading_done');
  }
  currentStep = step;
  window.scrollTo(0, 0);
}

// ── Timer ──
function startTimer() {
  secondsRemaining = 600;
  updateTimerDisplay();
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    secondsRemaining--;
    updateTimerDisplay();
    if (secondsRemaining <= 0) {
      clearInterval(timerInterval); timerInterval = null;
      document.getElementById('timer').textContent = t('time_up');
    }
  }, 1000);
}

function stopTimer() {
  if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
}

function updateTimerDisplay() {
  const mins = Math.floor(secondsRemaining / 60);
  const secs = secondsRemaining % 60;
  document.getElementById('timer').textContent = `⏱ ${mins}:${secs.toString().padStart(2, '0')}`;
  document.getElementById('timer').style.color = secondsRemaining < 60 ? '#e53935' : '#7c5cfc';
}

// ── Complete Day ──
async function completeDay() {
  if (saving || switching || !document.getElementById('action-done').checked) return;
  const day = activeDay;
  const mood = document.getElementById('save-mood').checked
    ? Number(document.getElementById('mood-slider').value) : null;
  const journal = document.getElementById('journal-input').value;
  const button = document.getElementById('btn-complete-day');
  saving = true;
  button.disabled = true;
  status('');
  try {
    progress = await api('/api/progress/complete-day', {day, mood, journal});
    if (!progress.completed_days.includes(day)) throw new Error('not_saved');
    showComplete(content.days[day - 1]);
    stopTimer();
  } catch (e) { status(requestError(e)); }
  finally {
    saving = false;
    button.disabled = !document.getElementById('action-done').checked;
  }
}

function showComplete(dayData) {
  document.getElementById('complete-icon').textContent = dayData.badge.split(' ')[0] || '🫂';
  document.getElementById('complete-badge').textContent = dayData.badge;
  document.getElementById('affirmation-text').textContent = dayData.affirmation;
  document.getElementById('complete-message').textContent = dayData.day === 30
    ? text('已完成全部 30 天。', 'You completed all 30 days.')
    : text('今天的進度已儲存。', 'Your progress was saved.');
  showStep('complete');
}

// ── Mood Chart ──
function showMoodChart() {
  document.getElementById('mood-chart')?.remove();
  let chartScreen = document.getElementById('mood-chart');
  if (!chartScreen) {
    chartScreen = document.createElement('div');
    chartScreen.id = 'mood-chart';
    chartScreen.className = 'screen';
    chartScreen.innerHTML = `
      <div class="game-header">
        <div class="header-left">
          <button class="btn-icon" onclick="showScreen('map');renderMap()">←</button>
          <span class="day-label">${t('chart_title')}</span>
        </div>
      </div>
      <div class="mood-chart-container">
        <canvas id="mood-canvas"></canvas>
      </div>
      <div class="mood-stats" id="mood-stats"></div>
      <div style="text-align:center;color:#888;font-size:.85rem;margin-top:16px" id="mood-empty">${t('no_data')}</div>
    `;
    document.getElementById('app').appendChild(chartScreen);
  }

  showScreen('mood-chart');
  
  api('/api/mood-chart').then(data => {
    const emptyEl = document.getElementById('mood-empty');
    const statsEl = document.getElementById('mood-stats');
    const canvas = document.getElementById('mood-canvas');

    if (!data || data.length === 0) {
      emptyEl.style.display = 'block';
      statsEl.innerHTML = '';
      return;
    }
    emptyEl.style.display = 'none';

    // Stats
    const scores = data.map(d => d.score);
    const high = Math.max(...scores);
    const low = Math.min(...scores);
    const avg = (scores.reduce((a,b) => a+b, 0) / scores.length).toFixed(1);
    statsEl.innerHTML = `
      <div class="mood-stat"><div class="mood-stat-value">${high}</div><div class="mood-stat-label">${t('stats_high')}</div></div>
      <div class="mood-stat"><div class="mood-stat-value">${low}</div><div class="mood-stat-label">${t('stats_low')}</div></div>
      <div class="mood-stat"><div class="mood-stat-value">${avg}</div><div class="mood-stat-label">${t('stats_avg')}</div></div>
      <div class="mood-stat"><div class="mood-stat-value">${data.length}</div><div class="mood-stat-label">${t('stats_days')}</div></div>
    `;

    // Canvas chart
    const rect = canvas.parentElement.getBoundingClientRect();
    canvas.width = Math.min(rect.width - 16, 400);
    canvas.height = 200;
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    const pad = { t: 20, r: 16, b: 24, l: 30 };
    const cw = w - pad.l - pad.r;
    const ch = h - pad.t - pad.b;

    ctx.clearRect(0, 0, w, h);

    // Grid lines
    ctx.strokeStyle = 'rgba(255,255,255,.05)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    for (let y = 1; y <= 10; y++) {
      const yPos = pad.t + ch - (y / 10 * ch);
      ctx.beginPath(); ctx.moveTo(pad.l, yPos); ctx.lineTo(w - pad.r, yPos); ctx.stroke();
    }
    ctx.setLineDash([]);

    // Reference line at 5
    const refY = pad.t + ch - (5 / 10 * ch);
    ctx.strokeStyle = 'rgba(124,92,252,.2)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(pad.l, refY); ctx.lineTo(w - pad.r, refY); ctx.stroke();
    ctx.fillStyle = 'rgba(124,92,252,.3)';
    ctx.font = '9px sans-serif';
    ctx.fillText('5', 2, refY + 3);

    // Line chart
    const points = data.slice(-30);
    const xFor = point => pad.l + (point.day - 1) * cw / 29;

    // Draw line
    ctx.beginPath();
    ctx.strokeStyle = '#7c5cfc';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    points.forEach((p, i) => {
      const x = xFor(p);
      const y = pad.t + ch - (p.score / 10 * ch);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Draw dots
    points.forEach((p, i) => {
      const x = xFor(p);
      const y = pad.t + ch - (p.score / 10 * ch);
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fillStyle = p.score <= 3 ? '#e53935' : p.score <= 6 ? '#ff9800' : '#4caf50';
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    });
  }).catch(e => status(requestError(e)));
}
