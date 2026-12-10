'use strict';
// The page's one way to the app: window.dp.call(action, ...args), events with window.dp.on(fn), and where a dropped
// or pasted file is on this Mac (so a video is looked in where it is, never copied).
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('dp', {
  call: (name, ...args) => ipcRenderer.invoke('dp', name, args),
  on: (fn) => { ipcRenderer.on('dp', (e, ev, data) => { try { fn(ev, data); } catch (x) { console.error(x); } }); },
  pathOf: (file) => { try { return webUtils.getPathForFile(file) || ''; } catch (e) { return ''; } },
  platform: process.platform,
});
