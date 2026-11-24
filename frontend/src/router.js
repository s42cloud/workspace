import { createRouter, createWebHashHistory } from 'vue-router';

import HomeView from './views/HomeView.vue';
import ProfileView from './views/ProfileView.vue';
import AdminSettingsView from './views/AdminSettingsView.vue';
import UsersView from './views/UsersView.vue';
import UserView from './views/UserView.vue';
import GroupsView from './views/GroupsView.vue';
import AppsView from './views/AppsView.vue';
import DomainView from './views/DomainView.vue';

const routes = [
  { path: '/', name: 'home', component: HomeView },
  { path: '/profile', name: 'profile', component: ProfileView },
  { path: '/settings', name: 'settings', component: AdminSettingsView },
  { path: '/settings/users', name: 'users', component: UsersView },
  { path: '/settings/users/:id', name: 'user', component: UserView },
  { path: '/settings/groups', name: 'groups', component: GroupsView },
  { path: '/settings/apps', name: 'apps', component: AppsView },
  { path: '/settings/workspace', name: 'workspace', component: DomainView },
  { path: '/:pathMatch(.*)*', redirect: '/' }
];

const router = createRouter({
  history: createWebHashHistory(),
  routes
});

export default router;
