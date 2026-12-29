// Lien minimal entre la page et l'application : quelques signaux, aucun acces a l'ordinateur.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const RECUS = ['maj', 'coque', 'plein', 'fermer'], ENVOIS = ['pret', 'relancer', 'ferme', 'telecharger'];
contextBridge.exposeInMainWorld('duoBureau', {
  version: (process.argv.find(a => a.startsWith('--duo-version=')) || '').slice(14), compte: (process.argv.find(a => a.startsWith('--duo-compte=')) || '').slice(13), mac: process.platform === 'darwin',
  quand: (nom, f) => { if (RECUS.includes(nom)) ipcRenderer.on('duo:' + nom, (_, x) => f(x)); },
  dire: nom => { if (ENVOIS.includes(nom)) ipcRenderer.send('duo', nom); },
});
