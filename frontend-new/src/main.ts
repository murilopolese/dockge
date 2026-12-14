import { createApp } from "vue";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/700.css";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/inter/800.css";
import "@fontsource/instrument-serif/400-italic.css";
import "@xterm/xterm/css/xterm.css";
import "./vendor/slopstrap.css";
import "./style.css";
import App from "./App.vue";
import { router } from "./router";
import { initSocket } from "./store";

initSocket();

createApp(App).use(router).mount("#app");
