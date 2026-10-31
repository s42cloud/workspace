import { createApp } from 'vue';
import App from './App.vue';
import router from './router.js';

import pankow from '@cloudron/pankow';

const app = createApp(App);
app.use(router);
app.use(pankow);
app.mount('#app');
