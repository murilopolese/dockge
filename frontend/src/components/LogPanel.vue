<template>
    <div class="log-panel">
        <div class="log-toolbar">
            <select v-model="serviceFilter" class="input input-compact">
                <option value="">All services</option>
                <option v-for="service in services" :key="service" :value="service">{{ service }}</option>
            </select>
            <input
                v-model="search"
                type="text"
                class="input input-compact"
                placeholder="Search logs..."
            />
            <span class="log-count faint mono">{{ shownCount.toLocaleString() }} / {{ totalLines.toLocaleString() }} lines</span>
            <span style="flex: 1;"></span>
            <button class="slop-btn slop-btn-ghost slop-btn-sm" title="Follow output" @click="toggleFollow">
                {{ follow ? "⬇ Follow" : "⬇ Paused" }}
            </button>
            <button class="slop-btn slop-btn-ghost slop-btn-sm" title="Fullscreen" @click="fullscreen = true">⛶</button>
            <button class="slop-btn slop-btn-ghost slop-btn-sm" title="Clear view" @click="clearView">Clear</button>
        </div>

        <!-- Fullscreen overlay -->
        <div v-if="fullscreen" class="log-fullscreen-backdrop" @click.self="fullscreen = false">
            <div class="log-fullscreen">
                <div class="slop-terminal-header">
                    <div class="slop-traffic-lights">
                        <span class="slop-traffic-red"></span>
                        <span class="slop-traffic-amber"></span>
                        <span class="slop-traffic-green"></span>
                    </div>
                    <span class="slop-terminal-title mono">{{ stackName || "Logs" }}</span>
                    <span class="faint mono" style="font-size: 12px;">{{ shownCount.toLocaleString() }} / {{ totalLines.toLocaleString() }} lines</span>
                    <span style="flex: 1;"></span>
                    <button class="btn btn-small" @click="fullscreen = false">Exit fullscreen</button>
                </div>
                <div ref="fsBody" class="log-body log-body-grow" @scroll="onScroll">
                    <div v-for="(line, index) in visibleLines" :key="index" class="log-line">
                        <span v-if="lineService(line.service)" class="log-svc" :class="serviceClass(lineService(line.service))">{{ lineService(line.service) }}</span>
                        <span class="log-text" v-html="highlight(line.text)"></span>
                    </div>
                    <div v-if="totalLines === 0" class="log-empty faint">Waiting for logs...</div>
                </div>
            </div>
        </div>

        <!-- Inline viewer, framed like a real terminal -->
        <div class="slop-terminal log-terminal">
            <div class="slop-terminal-header">
                <div class="slop-traffic-lights">
                    <span class="slop-traffic-red"></span>
                    <span class="slop-traffic-amber"></span>
                    <span class="slop-traffic-green"></span>
                </div>
                <span class="slop-terminal-title mono">{{ stackName || "Logs" }}</span>
                <span class="slop-status">
                    <span class="slop-dot" :class="follow ? 'slop-dot-green' : 'slop-dot-amber'"></span>
                    {{ follow ? "streaming" : "paused" }}
                </span>
                <span style="flex: 1;"></span>
                <span class="log-count faint mono">{{ shownCount.toLocaleString() }} / {{ totalLines.toLocaleString() }} lines</span>
                <button class="btn btn-small" title="Fullscreen" @click="fullscreen = true">⛶</button>
            </div>
            <div ref="body" class="log-body" :style="{ height: currentHeight }" @scroll="onScroll">
                <div v-for="(line, index) in visibleLines" :key="index" class="log-line">
                    <span v-if="lineService(line.service)" class="log-svc" :class="serviceClass(lineService(line.service))">{{ lineService(line.service) }}</span>
                    <span class="log-text" v-html="highlight(line.text)"></span>
                </div>
                <div v-if="totalLines === 0" class="log-empty faint">Waiting for logs...</div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import {
    bindTerminal,
    emitAgent,
    toastRes,
    unbindTerminal,
    type Res,
} from "../store";

const props = defineProps<{
    endpoint: string;
    terminalName: string;
    stackName?: string;
    leaveOnUnmount?: boolean;
    height?: string;
    // Services offered in the filter dropdown
    services?: string[];
    // Preselect a service filter
    initialService?: string;
}>();

interface LogLine {
    // Raw log prefix as emitted by docker compose logs (container name or
    // "service-<index>"); resolved against props.services at display/filter time
    service : string;
    text : string;
}

const MAX_LINES = 5000;
const MAX_RENDER = 3000;

const serviceFilter = ref(props.initialService || "");
const search = ref("");
const follow = ref(true);
const fullscreen = ref(false);
const currentHeight = computed(() => props.height || "560px");

const body = ref<HTMLDivElement | null>(null);
const fsBody = ref<HTMLDivElement | null>(null);

// Full parsed log, oldest first. Must be reactive: computed views depend on it,
// and terminalWrite chunks arrive continuously while the panel is open.
const lines = ref<LogLine[]>([]);
let pendingChunk = "";
let lastService = "";
let stickBottom = true;

const filteredLines = computed(() => {
    const keyword = search.value.toLowerCase();
    return lines.value.filter((line) => {
        if (serviceFilter.value && lineService(line.service) !== serviceFilter.value) {
            return false;
        }
        if (keyword && !line.text.toLowerCase().includes(keyword)) {
            return false;
        }
        return true;
    });
});

// Cap rendered DOM for performance
const visibleLines = computed(() => {
    return filteredLines.value.length > MAX_RENDER ?
        filteredLines.value.slice(filteredLines.value.length - MAX_RENDER) :
        filteredLines.value;
});

const shownCount = computed(() => filteredLines.value.length);
const totalLines = computed(() => lines.value.length);

const ansiRegex = /[\u001b\u009b][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-ntqr-uy~]))/g;

// docker compose logs prefix: "service-1  | message" or "service  | message"
const prefixRegex = /^([A-Za-z0-9._-]+?)(?:-\d+)?\s{2,}\|\s?/;

// Map a parsed log prefix to the plain compose service name used by the filter
// dropdown. The prefix can be:
//   - "service-<index>"      (docker compose v2 default)
//   - "<project>_<service>"  (project-scoped container name)
//   - "<container_name>"     (service with a custom container_name, e.g. "outline-web")
//
// Resolved lazily against props.services so lines parsed before the service list
// arrives (the --tail history) normalize correctly once it does.
function lineService(prefix : string) : string {
    // "service-<index>" from docker compose v2
    const name = prefix.replace(/-\d+$/, "");

    if (props.services?.length) {
        if (props.services.includes(name)) {
            return name;
        }

        // Custom container_name derived from the service name:
        // "outline-web" for service "outline" (longest name first to avoid partial matches)
        const sorted = [ ...props.services ].sort((a, b) => b.length - a.length);
        for (const svc of sorted) {
            if (name.startsWith(svc + "-") || name.startsWith(svc + "_")) {
                return svc;
            }
        }

        // Project-scoped container name: strip "<project>_" / "<project>-"
        // when the remainder is a known service
        for (const sep of [ "_", "-" ]) {
            const idx = name.lastIndexOf(sep);
            if (idx > 0 && props.services.includes(name.slice(idx + 1))) {
                return name.slice(idx + 1);
            }
        }
    }

    return name;
}

function appendChunk(data : string) {
    pendingChunk += data.replace(ansiRegex, "");

    // Split into complete lines; keep the remainder in pendingChunk
    const parts = pendingChunk.split(/\r?\n/);
    pendingChunk = parts.pop() ?? "";

    for (const raw of parts) {
        const match = raw.match(prefixRegex);
        const service = match ? match[1] : lastService;
        const text = match ? raw.slice(match[0].length) : raw;
        lastService = service;

        pushLine(service, text);
    }
}

function pushLine(service : string, text : string) {
    // Skip pure empty trailing noise but keep blank log lines
    lines.value.push({ service,
        text });

    if (lines.value.length > MAX_LINES) {
        lines.value.splice(0, lines.value.length - MAX_LINES);
    }
}

function scrollBody() {
    if (!stickBottom || !follow.value) {
        return;
    }
    nextTick(() => {
        const el = fullscreen.value ? fsBody.value : body.value;
        if (el) {
            el.scrollTop = el.scrollHeight;
        }
    });
}

function onScroll() {
    const el = fullscreen.value ? fsBody.value : body.value;
    if (!el) {
        return;
    }
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    stickBottom = nearBottom;
    if (!nearBottom && follow.value) {
        follow.value = false;
    }
}

function toggleFollow() {
    follow.value = !follow.value;
    if (follow.value) {
        stickBottom = true;
        scrollBody();
    }
}

function clearView() {
    lines.value = [];
    pendingChunk = "";
    scrollBody();
}

watch([ filteredLines, fullscreen ], () => {
    scrollBody();
});

watch(() => props.initialService, (value) => {
    if (value !== undefined) {
        serviceFilter.value = value;
    }
});

// Highlight search matches (HTML-escaped first)
function highlight(text : string) : string {
    const escaped = escapeHtml(text);
    const keyword = search.value.trim();
    if (!keyword) {
        return escaped;
    }
    const escapedKeyword = escapeHtml(keyword).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return escaped.replace(new RegExp(`(${escapedKeyword})`, "gi"), "<mark>$1</mark>");
}

function escapeHtml(text : string) : string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function serviceClass(service : string) : string {
    // Deterministic color index per service name
    let hash = 0;
    for (let i = 0; i < service.length; i++) {
        hash = (hash * 31 + service.charCodeAt(i)) >>> 0;
    }
    return "svc-color-" + (hash % 6);
}

// Shim registered in the terminal map so terminalWrite events stream into the log buffer
const terminalShim = {
    write(data : string | Uint8Array) {
        appendChunk(typeof data === "string" ? data : new TextDecoder().decode(data));
    },
};

onMounted(() => {
    bindTerminal(props.terminalName, terminalShim as never);

    emitAgent(props.endpoint, "terminalJoin", props.terminalName, (res : Res) => {
        if (res.ok && typeof res.buffer === "string") {
            appendChunk(res.buffer);
            scrollBody();
        } else if (!res.ok) {
            toastRes(res);
        }
    });

    stickBottom = true;
});

onUnmounted(() => {
    unbindTerminal(props.terminalName);

    if (props.leaveOnUnmount && props.stackName !== undefined) {
        emitAgent(props.endpoint, "leaveCombinedTerminal", props.stackName);
    }
});
</script>

<style scoped>
.log-panel {
    display: flex;
    flex-direction: column;
    gap: 8px;
}

.log-toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
}

.input-compact {
    max-width: 200px;
    padding: 5px 10px;
    font-size: 13px;
}

.log-count {
    font-size: 12px;
    white-space: nowrap;
}

/* Terminal framing: zero padding, header flush with the scroll body */
.log-terminal {
    padding: 0;
    overflow: hidden;
}

.log-terminal .slop-terminal-header {
    margin: 0;
    padding: 8px 14px;
    border-radius: 13px 13px 0 0;
    flex-wrap: wrap;
}

.log-body {
    background: transparent;
    border: none;
    border-radius: 0 0 13px 13px;
    overflow: auto;
    padding: 8px 0;
    font-family: var(--mono);
    font-size: 12.5px;
    line-height: 1.45;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}

.log-body-grow {
    height: 100%;
}

.log-line {
    padding: 0 12px;
    display: flex;
    gap: 8px;
}

.log-line:hover {
    background: rgba(255, 255, 255, 0.04);
}

.log-svc {
    color: var(--accent);
    font-weight: 600;
    flex-shrink: 0;
}

.log-text {
    flex: 1;
    min-width: 0;
    color: #c9d1d9;
}

.log-line :deep(mark) {
    background: rgba(210, 153, 34, 0.45);
    color: inherit;
    border-radius: 2px;
    padding: 0 1px;
}

.log-empty {
    padding: 24px;
    text-align: center;
    font-size: 13px;
}

/* Service name colors */
.svc-color-0 { color: #4493f8; }
.svc-color-1 { color: #3fb950; }
.svc-color-2 { color: #d29922; }
.svc-color-3 { color: #a371f7; }
.svc-color-4 { color: #f778ba; }
.svc-color-5 { color: #39c5cf; }

/* Fullscreen */
.log-fullscreen-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.6);
    z-index: 600;
    padding: 24px;
}

.log-fullscreen {
    background: rgba(2, 6, 23, 0.96);
    border: 1px solid rgba(148, 163, 184, 0.2);
    border-radius: 14px;
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-shadow: 0 24px 60px -20px rgba(0, 0, 0, 0.8), 0 0 30px rgba(99, 102, 241, 0.16);
}

.log-fullscreen .slop-terminal-header {
    margin: 0;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border);
    flex-wrap: wrap;
}

.log-fullscreen .log-body {
    flex: 1;
    height: auto;
    border-radius: 0;
}
</style>
