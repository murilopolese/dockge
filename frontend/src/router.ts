import { createRouter, createWebHistory } from "vue-router";
import Dashboard from "./pages/Dashboard.vue";
import Stack from "./pages/Stack.vue";
import Login from "./pages/Login.vue";
import Setup from "./pages/Setup.vue";
import Agents from "./pages/Agents.vue";
import { store } from "./store";

const routes = [
    {
        path: "/",
        component: Dashboard,
    },
    {
        path: "/stack",
        component: Stack,
    },
    {
        path: "/agents",
        component: Agents,
    },
    {
        path: "/login",
        component: Login,
    },
    {
        path: "/setup",
        component: Setup,
    },
];

export const router = createRouter({
    history: createWebHistory(import.meta.env.BASE_URL),
    routes,
});

router.beforeEach((to, from, next) => {
    if (store.needSetup && to.path !== "/setup") {
        next("/setup");
    } else if (store.authReady && !store.loggedIn && to.path !== "/login" && to.path !== "/setup") {
        next("/login");
    } else if (store.loggedIn && to.path === "/login") {
        next("/");
    } else {
        next();
    }
});
