'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('novelDesktop', Object.freeze({
  selectFolder: () => ipcRenderer.invoke('novel-editor:select-folder'),
  readClipboardText: () => ipcRenderer.invoke('novel-editor:clipboard-read-text'),
  writeClipboardText: (text) => ipcRenderer.invoke('novel-editor:clipboard-write-text', String(text ?? '')),
}));
