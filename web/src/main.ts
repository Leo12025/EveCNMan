import { createApp } from 'vue';
import { createPinia } from 'pinia';
import ElementPlus from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import 'element-plus/dist/index.css';
import './styles/dark-theme.css';
import App from './App.vue';
import router from './router';
import { setUnauthorizedHandler } from './api/client';
import { useUserStore } from './stores/user';

const MISANS_CDN_URLS = [
  'https://cdn.jsdelivr.net/npm/misans@5.0.0/lib/Normal/MiSansVF.min.css',
  'https://unpkg.com/misans@5.0.0/lib/Normal/MiSansVF.min.css',
];

function loadMiSansFont() {
  if (typeof document === 'undefined' || document.getElementById('misans-cdn-style')) return;
  const link = document.createElement('link');
  link.id = 'misans-cdn-style';
  link.rel = 'stylesheet';
  link.crossOrigin = 'anonymous';
  let index = 0;
  link.href = MISANS_CDN_URLS[index];
  link.addEventListener('error', () => {
    index += 1;
    if (index < MISANS_CDN_URLS.length) link.href = MISANS_CDN_URLS[index];
    else link.remove();
  });
  document.head.appendChild(link);
}

loadMiSansFont();

const pinia = createPinia();
const app = createApp(App);
app.use(pinia);
app.use(router);
app.use(ElementPlus, { locale: zhCn });

setUnauthorizedHandler(() => useUserStore(pinia).logout());

app.mount('#app');
