import { createApp } from 'vue';
import pankow from '@cloudron/pankow';
import View from './OidcInteractionAbortView.vue';
import directives from '../directives.js';

import '../style.css';
import './oidc.css';

const config = JSON.parse(document.getElementById('cloudron-config').textContent);
const app = createApp(View, { config });
app.use(pankow);
app.use(directives());
app.mount('#app');
