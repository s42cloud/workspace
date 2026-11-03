import { createApp } from 'vue';
import App from './App.vue';
import router from './router.js';
import directives from './directives.js';

import pankow from '@cloudron/pankow';

import './style.css';

const app = createApp(App);
app.use(router);
app.use(pankow);
app.use(directives());
app.mount('#app');
