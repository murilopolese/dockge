<template>
    <Toasts />

    <!-- Auth pages render standalone -->
    <router-view v-if="isAuthPage" />

    <div v-else class="app-shell">
        <aside class="sidebar">
            <router-link to="/" class="sidebar-brand" title="Dashboard">
                <span class="brand-dot">✨</span>
                <span class="slop-text-gradient">Dockge</span>
            </router-link>

            <div class="sidebar-body">
                <button class="btn btn-primary sidebar-compose" @click="goNewStack">✨ Compose →</button>

                <input
                    v-model="store.ui.search"
                    type="text"
                    class="input sidebar-search"
                    placeholder="Search stacks..."
                />

                <div class="segment-row">
                    <button
                        class="segment"
                        :class="{ active: store.ui.viewMode === 'list' }"
                        @click="store.ui.viewMode = 'list'"
                    >
                        ≡ List
                    </button>
                    <button
                        class="segment"
                        :class="{ active: store.ui.viewMode === 'tree' }"
                        @click="store.ui.viewMode = 'tree'"
                    >
                        ⌃ Tree
                    </button>
                </div>

                <div class="chip-row">
                    <button
                        v-for="chip in statusChips"
                        :key="chip.key"
                        class="chip"
                        :class="{ active: store.ui.statusFilter === chip.key }"
                        @click="setStatusFilter(chip.key)"
                    >
                        {{ chip.label }}
                    </button>
                </div>

                <div class="stack-tree">
                    <!-- Tree view: stacks grouped by agent -->
                    <template v-if="store.ui.viewMode === 'tree'">
                        <div v-for="group in groupedStacks" :key="group.key" class="tree-group">
                            <div class="tree-group-header" @click="toggleGroup(group.key)">
                                <span class="tree-caret" :class="{ open: !isCollapsed(group.key) }">▾</span>
                                <span class="tree-group-name mono">{{ group.label }}</span>
                                <span style="flex: 1;"></span>
                                <span class="tree-count" :class="{ ok: group.runningCount }">
                                    <span class="dot dot-ok"></span>{{ group.runningCount }}
                                </span>
                                <span class="tree-count" :class="{ bad: group.exitedCount }">
                                    <span class="dot dot-bad"></span>{{ group.exitedCount }}
                                </span>
                                <span class="tree-stacks faint">{{ group.stacks.length }} stacks</span>
                            </div>

                            <div v-if="!isCollapsed(group.key)" class="tree-group-body">
                                <div
                                    v-for="stack in visibleGroupStacks(group)"
                                    :key="stack.name + '_' + stack.endpoint"
                                    class="tree-item"
                                    :class="{ active: isCurrentStack(stack), unmanaged: !stack.isManagedByDockge }"
                                    :title="!stack.isManagedByDockge ? 'External compose project — not managed by Dockge' : ''"
                                    @click="openStack(stack)"
                                >
                                    <span class="dot" :class="dotClass(stack.status)"></span>
                                    <span class="tree-item-name">{{ stack.name }}</span>
                                    <span style="flex: 1;"></span>
                                    <span v-if="!stack.isManagedByDockge" class="tree-item-ext faint">ext</span>
                                    <span v-if="serviceCount(stack)" class="tree-item-svc faint">{{ serviceCount(stack) }} svc</span>
                                </div>
                            </div>
                        </div>
                    </template>

                    <!-- List view: flat stack list -->
                    <template v-else>
                        <div
                            v-for="stack in visibleListStacks"
                            :key="stack.name + '_' + stack.endpoint"
                            class="tree-item"
                            :class="{ active: isCurrentStack(stack), unmanaged: !stack.isManagedByDockge }"
                            :title="!stack.isManagedByDockge ? 'External compose project — not managed by Dockge' : ''"
                            @click="openStack(stack)"
                        >
                            <span class="dot" :class="dotClass(stack.status)"></span>
                            <span class="tree-item-name">{{ stack.name }}</span>
                            <span style="flex: 1;"></span>
                            <span v-if="!stack.isManagedByDockge" class="tree-item-ext faint">ext</span>
                            <span v-if="serviceCount(stack)" class="tree-item-svc faint">{{ serviceCount(stack) }} svc</span>
                        </div>
                    </template>

                    <div v-if="noStacksVisible" class="sidebar-empty faint">
                        No stacks match.
                    </div>
                </div>
            </div>

            <div class="sidebar-footer">
                <div style="display: flex; align-items: center; gap: 8px; font-size: 14px;">
                    <span class="user-avatar">{{ avatarChar }}</span>
                    <span v-if="store.username">{{ store.username }}</span>
                    <span v-else class="muted">Signed in</span>
                </div>
                <div style="display: flex; gap: 8px;">
                    <router-link to="/agents" class="btn btn-small" style="flex: 1;">Agents</router-link>
                    <button class="btn btn-small" style="flex: 1;" @click="logoutNow">Logout</button>
                </div>
            </div>
        </aside>

        <div class="main-area">
            <header class="topbar">
                <span class="slop-status">
                    <span class="slop-dot" :class="store.connected ? 'slop-dot-green' : 'slop-dot-red'"></span>
                    {{ store.connected ? "Connected" : "Reconnecting..." }}
                </span>
                <span style="flex: 1;"></span>
                <span v-if="serverVersion" class="faint mono" style="font-size: 12px;">v{{ serverVersion }}</span>
                <span v-if="composeVersion" class="faint mono" style="font-size: 12px;" :title="`docker compose CLI on this server — ps JSON fields vary by version`">compose {{ composeVersion }}</span>
                <router-link to="/" class="brand-link" title="Dashboard">
                    <span class="brand-dot brand-dot-small">✨</span>
                    <span class="slop-text-gradient brand-text">Dockge</span>
                </router-link>
            </header>

            <main class="content">
                <div v-if="booting" class="loading-page">
                    <div class="spinner"></div>
                </div>
                <router-view v-else />
            </main>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed, nextTick, watch, watchEffect, onMounted, onUnmounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import Toasts from "./components/Toasts.vue";
import {
    endpointDisplayName,
    endpointHost,
    logout,
    store,
    startPolling,
    stopPolling,
    type StackSimple,
} from "./store";
import { CREATED_FILE, CREATED_STACK, EXITED, RUNNING } from "../../common/util-common";

const route = useRoute();
const router = useRouter();

const isAuthPage = computed(() => route.path === "/login" || route.path === "/setup");
const booting = computed(() => !store.authReady);
const serverVersion = computed(() => store.info.version as string | undefined);
const composeVersion = computed(() => store.info.composeVersion as string | undefined);
const avatarChar = computed(() => {
    if (store.username) {
        return store.username.charAt(0).toUpperCase();
    }
    return "D";
});

const statusChips = [
    { key: "all",
        label: "All" },
    { key: "running",
        label: "Active" },
    { key: "inactive",
        label: "Inactive" },
];

const allStacks = computed<StackSimple[]>(() => {
    const list : StackSimple[] = [];
    for (const stackName in store.stackList) {
        list.push(store.stackList[stackName]);
    }
    for (const endpoint in store.allAgentStackList) {
        const instance = store.allAgentStackList[endpoint];
        for (const stackName in instance.stackList) {
            list.push(instance.stackList[stackName]);
        }
    }
    return list;
});

const matchSearch = (stack : StackSimple) => {
    const keyword = store.ui.search.toLowerCase().trim();
    return !keyword || stack.name.toLowerCase().includes(keyword);
};

const matchStatus = (stack : StackSimple) => {
    if (store.ui.statusFilter === "running") {
        return stack.status === RUNNING;
    }
    if (store.ui.statusFilter === "exited") {
        return stack.status === EXITED;
    }
    if (store.ui.statusFilter === "inactive") {
        return stack.status === CREATED_FILE || stack.status === CREATED_STACK;
    }
    return true;
};

const localLabel = computed(() => {
    const host = location.hostname;
    return host ? host + ":5001" : "This instance";
});

/**
 * Sidebar tree group label: "Friendly name (host)" when the endpoint has a name,
 * otherwise just the endpoint. The local instance falls back to its own address.
 */
function groupLabel(key : string) : string {
    const name = endpointDisplayName(key);
    if (!key) {
        if (name) {
            return `${name} (${localLabel.value})`;
        }
        return localLabel.value;
    }
    const host = endpointHost(key);
    return name !== key ? `${name} (${host})` : key;
}

const groups = computed(() => {
    // Group key: endpoint ("" = local instance)
    const map : Record<string, StackSimple[]> = {};
    for (const stack of allStacks.value) {
        const key = stack.endpoint || "";
        if (!map[key]) {
            map[key] = [];
        }
        map[key].push(stack);
    }
    return map;
});

const groupedStacks = computed(() => {
    const result : {
        key : string,
        label : string,
        stacks : StackSimple[],
        runningCount : number,
        exitedCount : number,
    }[] = [];

    // Local instance first, then agents sorted by endpoint
    const keys = Object.keys(groups.value).sort((a, b) => {
        if (!a) {
            return -1;
        }
        if (!b) {
            return 1;
        }
        return a.localeCompare(b);
    });

    for (const key of keys) {
        const stacks = groups.value[key];
        result.push({
            key,
            label: groupLabel(key),
            stacks,
            runningCount: stacks.filter((s) => s.status === RUNNING).length,
            exitedCount: stacks.filter((s) => s.status === EXITED).length,
        });
    }

    return result;
});

const visibleGroupStacks = (group : { stacks : StackSimple[] }) : StackSimple[] => {
    return group.stacks
        .filter(matchSearch)
        .filter(matchStatus)
        .sort((a, b) => {
            const aRunning = a.status === RUNNING ? 0 : 1;
            const bRunning = b.status === RUNNING ? 0 : 1;
            if (aRunning !== bRunning) {
                return aRunning - bRunning;
            }
            return a.name.localeCompare(b.name);
        });
};

const visibleListStacks = computed(() => {
    return allStacks.value
        .filter(matchSearch)
        .filter(matchStatus)
        .sort((a, b) => {
            const aRunning = a.status === RUNNING ? 0 : 1;
            const bRunning = b.status === RUNNING ? 0 : 1;
            if (aRunning !== bRunning) {
                return aRunning - bRunning;
            }
            return a.name.localeCompare(b.name);
        });
});

const noStacksVisible = computed(() => {
    if (store.ui.viewMode === "tree") {
        return groupedStacks.value.every((group) => visibleGroupStacks(group).length === 0);
    }
    return visibleListStacks.value.length === 0;
});

function dotClass(status : number) {
    if (status === RUNNING) {
        return "dot-ok";
    }
    if (status === EXITED) {
        return "dot-bad";
    }
    return "dot-neutral";
}

function serviceCount(stack : StackSimple) : number {
    const projects = store.composeProjects[stack.endpoint || ""];
    return projects?.[stack.name]?.services ?? 0;
}

function setStatusFilter(key : string) {
    store.ui.statusFilter = (store.ui.statusFilter === key) ? "all" : key;
}

function isCollapsed(key : string) : boolean {
    return !!store.ui.collapsed[key];
}

function toggleGroup(key : string) {
    store.ui.collapsed[key] = !store.ui.collapsed[key];
}

function isCurrentStack(stack : StackSimple) : boolean {
    return route.path === "/stack" && route.query.name === stack.name && (route.query.endpoint as string || "") === (stack.endpoint || "");
}

function openStack(stack : StackSimple) {
    router.push({
        path: "/stack",
        query: {
            name: stack.name,
            endpoint: stack.endpoint,
        },
    });
}

function goNewStack() {
    router.push("/stack");
}

// Slopstrap is dark-only — the theme is committed at build time
document.documentElement.setAttribute("data-theme", "dark");

// Re-hydrate slopstrap components (marquee, testimonials, counters, spotlights)
// whenever Vue renders new content after its own DOMContentLoaded pass
watchEffect(() => {
    // Track route + auth readiness so hydration runs after each view mounts
    void route.path;
    void store.authReady;
    void store.loggedIn;
    nextTick(() => {
        window.Slopstrap?.init();
    });
});

// Redirect to setup / login when the auth state resolves after navigation checks
watchEffect(() => {
    if (route.path === "/login" || route.path === "/setup") {
        return;
    }
    if (store.needSetup) {
        router.push("/setup");
    } else if (store.authReady && !store.loggedIn) {
        router.push("/login");
    }
});

// Poll prometheus stats and compose projects while logged in and connected
watch(() => [ store.loggedIn, store.connected ], ([ loggedIn, connected ]) => {
    if (loggedIn && connected) {
        startPolling();
    } else {
        stopPolling();
    }
}, { immediate: true });

onMounted(() => {
    if (store.loggedIn && store.connected) {
        startPolling();
    }
});

onUnmounted(() => {
    stopPolling();
});

function logoutNow() {
    logout();
    stopPolling();
    router.push("/login");
}
</script>

<style scoped>
.sidebar-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 12px;
    overflow-y: auto;
    min-height: 0;
}

.sidebar-compose {
    width: 100%;
}

.sidebar-search {
    width: 100%;
}

.segment-row {
    display: flex;
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    overflow: hidden;
}

.segment {
    flex: 1;
    padding: 7px 0;
    background: none;
    border: none;
    color: var(--text-muted);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
}

.segment + .segment {
    border-left: 1px solid var(--border-strong);
}

.segment.active {
    background: var(--accent-soft);
    color: var(--accent);
}

.chip-row {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
}

.chip {
    padding: 4px 12px;
    border-radius: 999px;
    border: 1px solid var(--border-strong);
    background: none;
    color: var(--text-muted);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
}

.chip.active {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
}

.stack-tree {
    display: flex;
    flex-direction: column;
    gap: 10px;
}

.tree-group {
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--bg-card);
    overflow: hidden;
}

.tree-group-header {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 9px 12px;
    cursor: pointer;
    font-size: 13px;
}

.tree-group-header:hover {
    background: var(--neutral-soft);
}

.tree-caret {
    color: var(--text-faint);
    font-size: 11px;
    transition: transform 0.15s;
    display: inline-block;
}

.tree-caret.open {
    transform: rotate(0deg);
}

.tree-caret:not(.open) {
    transform: rotate(-90deg);
}

.tree-group-name {
    font-weight: 700;
    font-size: 13px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 180px;
}

.tree-count {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: var(--text-faint);
    font-weight: 600;
}

.tree-stacks {
    font-size: 11px;
    white-space: nowrap;
}

.tree-group-body {
    padding: 2px 6px 8px 14px;
    border-top: 1px solid var(--border);
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.tree-item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    border-radius: 7px;
    cursor: pointer;
    font-size: 14px;
}

.tree-item:hover {
    background: var(--neutral-soft);
}

.tree-item.active {
    background: var(--accent-soft);
}

.tree-item.active .tree-item-name {
    color: var(--accent);
}

.tree-item-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.tree-item-svc {
    font-size: 11px;
    white-space: nowrap;
}

.tree-item-ext {
    font-size: 10px;
    font-family: var(--mono);
    border: 1px solid var(--border-strong);
    border-radius: 4px;
    padding: 0 4px;
    white-space: nowrap;
}

/* External (non-managed) stacks are dimmed to signal limited availability */
.tree-item.unmanaged {
    opacity: 0.65;
}

.tree-item.unmanaged:hover {
    opacity: 1;
}

.sidebar-empty {
    font-size: 13px;
    text-align: center;
    padding: 12px;
}

.dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex-shrink: 0;
}

.dot-ok {
    background: var(--success);
}

.dot-bad {
    background: var(--danger);
}

.dot-neutral {
    background: var(--neutral);
}

.user-avatar {
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: var(--accent);
    color: #fff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 12px;
    font-weight: 700;
}

/* Topbar brand link (dashboard) */
.brand-link {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    text-decoration: none;
}

.brand-link:hover .brand-dot-small {
    box-shadow: 0 0 28px rgba(168, 85, 247, 0.75);
}

.brand-dot-small {
    width: 22px;
    height: 22px;
    border-radius: 6px;
}

.brand-text {
    font-weight: 800;
    font-size: 14px;
    letter-spacing: -0.02em;
}
</style>
