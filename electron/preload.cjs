const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("tractionSpecDesktop", {
  getAppVersion: () => ipcRenderer.invoke("desktop:get-app-version"),
});
