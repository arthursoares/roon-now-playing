import { createRouter, createWebHistory } from 'vue-router';
import NowPlayingView from './views/NowPlayingView.vue';
import AdminView from './views/AdminView.vue';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'now-playing',
      component: NowPlayingView,
    },
    {
      path: '/admin',
      name: 'admin',
      component: AdminView,
    },
    {
      path: '/admin/screen/:friendlyName',
      name: 'screen-config',
      component: () => import('./views/ScreenConfigView.vue'),
    },
    ...(import.meta.env.DEV || import.meta.env.VITE_ROON_ENHANCEMENTS_PREVIEW === 'true'
      ? [
        {
          path: '/preview/roon',
          name: 'roon-enhancements-preview',
          component: () => import('./views/RoonEnhancementsPreview.vue'),
        },
        {
          path: '/preview/album-wall',
          name: 'album-wall-preview',
          component: () => import('./views/AlbumWallPreview.vue'),
        },
      ]
      : []),
  ],
});

export default router;
