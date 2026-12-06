const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gaborApi', {
  init: () => ipcRenderer.invoke('app:init'),
  listPatients: () => ipcRenderer.invoke('patients:list'),
  savePatient: patient => ipcRenderer.invoke('patients:save', patient),
  saveCalibration: calibration => ipcRenderer.invoke('calibration:save', calibration),
  listSessions: () => ipcRenderer.invoke('sessions:list'),
  runSession: payload => ipcRenderer.invoke('sessions:run', payload),
  exportCsv: () => ipcRenderer.invoke('export:csv')
});
