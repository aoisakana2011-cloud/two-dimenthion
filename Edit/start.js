'use strict';

const projectDialog = document.querySelector('#project-dialog');
const folderInput = document.querySelector('#project-folder');
const formError = document.querySelector('#project-form-error');
const message = document.querySelector('#start-message');
let createProject = false;
let busy = false;

function showMessage(error) {
  message.textContent = error.message || String(error);
  message.hidden = false;
}

function setBusy(value) {
  busy = value;
  document.querySelectorAll('#start-new, #start-open, .recent-project, #project-submit, #project-browse, #project-cancel').forEach(button => { button.disabled = value; });
  folderInput.disabled = value;
  document.querySelector('#project-form').setAttribute('aria-busy', String(value));
}

function editorUrl() {
  const url = new URL('/index.html', location.href);
  const params = new URLSearchParams(location.search);
  for (const key of ['desktop', 'platform']) if (params.has(key)) url.searchParams.set(key, params.get(key));
  return url;
}

// 選んだフォルダーをサーバーに渡し、成功したら編集画面へ進む。
async function openProject(folder, create = false) {
  if (busy) return;
  setBusy(true);
  message.hidden = true;
  formError.hidden = true;
  try {
    const response = await fetch('/api/project/open', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: folder, create, ...(create ? { emptyOnly: true } : {}) }),
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || '作品を開けませんでした。');
    location.assign(editorUrl());
  } catch (error) {
    setBusy(false);
    if (projectDialog.open) { formError.textContent = error.message; formError.hidden = false; folderInput.focus(); }
    else showMessage(error);
  }
}

function showProjectDialog(create) {
  if (busy) return;
  createProject = create;
  document.querySelector('#project-dialog-title').textContent = create ? '新しい作品を作る' : '作品フォルダーを開く';
  document.querySelector('#project-dialog-description').textContent = create
    ? '空のフォルダー、または新しいフォルダーのパスを指定してください。フォルダー名が作品名になります。'
    : 'setting.txt がある作品フォルダーを指定してください。';
  document.querySelector('#project-submit').textContent = create ? '作成して開く' : '開く';
  document.querySelector('#project-browse').hidden = !window.novelDesktop?.selectFolder;
  folderInput.value = '';
  formError.hidden = true;
  message.hidden = true;
  projectDialog.showModal();
  folderInput.focus();
}

document.querySelector('#start-new').addEventListener('click', () => showProjectDialog(true));
document.querySelector('#start-open').addEventListener('click', async () => {
  if (busy) return;
  if (!window.novelDesktop?.selectFolder) return showProjectDialog(false);
  try {
    const folder = await window.novelDesktop.selectFolder();
    if (folder) await openProject(folder);
  } catch (error) { showMessage(error); }
});
document.querySelector('#project-browse').addEventListener('click', async () => {
  try {
    const folder = await window.novelDesktop.selectFolder();
    if (folder) folderInput.value = folder;
    folderInput.focus();
  } catch (error) { formError.textContent = error.message; formError.hidden = false; }
});
document.querySelector('#project-form').addEventListener('submit', event => {
  event.preventDefault();
  if (folderInput.value.trim()) openProject(folderInput.value.trim(), createProject);
});
document.querySelector('#project-cancel').addEventListener('click', () => projectDialog.close());
projectDialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });

// 前回使ったプロジェクトを読み込み、開始画面に再表示する。
async function loadRecentProjects() {
  const list = document.querySelector('#recent-projects');
  try {
    const response = await fetch('/api/project', { cache: 'no-store' });
    if (!response.ok) throw Error('最近の作品を読み込めませんでした。フォルダーから作品を開いてください。');
    const project = await response.json();
    list.replaceChildren();
    const recent = project.recent || [];
    document.querySelector('#recent-count').textContent = recent.length ? String(recent.length).padStart(2, '0') : '';
    if (!recent.length) {
      const empty = document.createElement('p');
      empty.className = 'recent-empty';
      empty.textContent = 'まだ開いた作品がありません。';
      const hint = document.createElement('small');
      hint.textContent = '新しく作るか、作品フォルダーを開くと\nここに表示されます。';
      empty.append(hint);
      list.append(empty);
    }
    recent.forEach((folder, index) => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'recent-project'; button.title = folder;
      const number = document.createElement('span'); number.className = 'recent-project-number'; number.textContent = String(index + 1).padStart(2, '0'); number.setAttribute('aria-hidden', 'true');
      const text = document.createElement('span'); text.className = 'recent-project-text';
      const name = document.createElement('span'); name.className = 'recent-project-name'; name.textContent = folder === project.projectRoot ? project.title : folder.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1);
      const location = document.createElement('span'); location.className = 'recent-project-path'; location.textContent = folder;
      const arrow = document.createElement('span'); arrow.className = 'recent-project-arrow'; arrow.textContent = '↗'; arrow.setAttribute('aria-hidden', 'true');
      text.append(name, location); button.append(number, text, arrow);
      button.addEventListener('click', () => openProject(folder));
      list.append(button);
    });
  } catch (error) {
    list.replaceChildren();
    const errorText = document.createElement('p'); errorText.className = 'recent-empty'; errorText.textContent = error.message;
    list.append(errorText);
  } finally {
    document.querySelector('.start-recent').setAttribute('aria-busy', 'false');
  }
}

loadRecentProjects();
