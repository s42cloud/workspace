import { createRouter, createWebHashHistory } from 'vue-router';

import HomeView from './views/HomeView.vue';
import ProfileView from './views/ProfileView.vue';
import AdminSettingsView from './views/AdminSettingsView.vue';
import UsersView from './views/UsersView.vue';
import UserView from './views/UserView.vue';
import DnsView from './views/DnsView.vue';
import BrandingView from './views/BrandingView.vue';
import BackupSitesView from './views/BackupSitesView.vue';
import BackupSiteView from './views/BackupSiteView.vue';
import BackupSiteAddView from './views/BackupSiteAddView.vue';
import UpdatesView from './views/UpdatesView.vue';
import ApplinksView from './views/ApplinksView.vue';
import FirewallView from './views/FirewallView.vue';
import SystemSettingsView from './views/SystemSettingsView.vue';

const routes = [
  { path: '/', name: 'home', component: HomeView },
  { path: '/profile', name: 'profile', component: ProfileView },
  { path: '/settings', name: 'settings', component: AdminSettingsView },
  { path: '/settings/users', name: 'users', component: UsersView },
  { path: '/settings/users/:id', name: 'user', component: UserView },
  { path: '/settings/dns', name: 'dns', component: DnsView },
  { path: '/settings/branding', name: 'branding', component: BrandingView },
  { path: '/settings/backups', name: 'backups', component: BackupSitesView },
  { path: '/settings/backups/add', name: 'backup-site-add', component: BackupSiteAddView },
  { path: '/settings/backups/:id', name: 'backup-site', component: BackupSiteView },
  { path: '/settings/updates', name: 'updates', component: UpdatesView },
  { path: '/settings/applinks', name: 'applinks', component: ApplinksView },
  { path: '/settings/firewall', name: 'firewall', component: FirewallView },
  { path: '/settings/system', name: 'system', component: SystemSettingsView },
  { path: '/:pathMatch(.*)*', redirect: '/' }
];

const router = createRouter({
  history: createWebHashHistory(),
  routes
});

export default router;
