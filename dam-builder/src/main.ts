import './ui/style.css';
import SimWorker from './worker?worker&inline';
import { App } from './ui/app';

const app = new App(new SimWorker());
// handle for automated play-throughs
(window as unknown as { __dam: App }).__dam = app;
