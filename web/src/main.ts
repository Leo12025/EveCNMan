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

const pinia = createPinia();
const app = createApp(App);
app.use(pinia);
app.use(router);
app.use(ElementPlus, { locale: zhCn });

setUnauthorizedHandler(() => useUserStore(pinia).logout());

app.mount('#app');
