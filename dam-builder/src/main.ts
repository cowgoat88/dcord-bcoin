import './ui/style.css';
import SimWorker from './worker?worker&inline';
import SandboxWorker from './sandbox/worker?worker&inline';
import { App } from './ui/app';
import { SandboxApp } from './ui/sandboxApp';

const start = document.getElementById('start')!, loading = document.getElementById('loading')!;
// handles for automated play-throughs
const w = window as unknown as { __dam?: App; __sand?: SandboxApp };
const open = (id: string, run: () => void) => document.getElementById(id)!.addEventListener('click', () => { start.hidden = true; loading.hidden = false; run(); });
open('goSand', () => { document.getElementById('app')!.classList.add('sand'); w.__sand = new SandboxApp(new SandboxWorker()); });
open('goDam', () => { w.__dam = new App(new SimWorker()); });
