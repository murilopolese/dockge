<template>
    <div v-if="loading" class="loading-page">
        <div class="spinner"></div>
    </div>

    <div v-else-if="notFound" class="card">
        <div class="empty-state">
            <div class="big">?</div>
            <strong>Stack not found.</strong>
        </div>
    </div>

    <div v-else>
        <!-- Header -->
        <div class="stack-header">
            <div>
                <div v-if="!isAdd" class="slop-row slop-mb-1">
                    <span class="slop-status">
                        <span class="slop-dot" :class="stackDotClass()"></span>
                        {{ stackStatusText() }}
                    </span>
                </div>
                <h2 class="stack-title">
                    <span v-if="isAdd" class="slop-text-gradient">New</span>
                    <span v-else class="slop-text-gradient mono">{{ stack.name }}</span>
                    <span class="slop-serif-emphasis slop-text-gradient-hot">stack</span>
                    <span v-if="!isAdd && stack.endpoint" class="endpoint-badge">{{ endpointDisplayName(stack.endpoint) }}</span>
                </h2>
                <div v-if="!isAdd && stack.isManagedByDockge" class="muted" style="font-size: 13px; margin-top: 4px;">
                    running on {{ stack.primaryHostname }}
                </div>
                <div v-if="!isAdd && !stack.isManagedByDockge" class="muted" style="font-size: 13px; margin-top: 4px;">
                    external compose project running on {{ stack.primaryHostname }}
                </div>
            </div>

            <div v-if="!isAdd && stack.isManagedByDockge" class="stack-header-actions">
                <button class="slop-btn slop-btn-ghost" :disabled="processing" @click="startStack">▶ Start</button>
                <button class="slop-btn slop-btn-ghost" :disabled="processing" @click="restartStack">↻ Restart</button>
                <button class="slop-btn slop-btn-shiny" :disabled="processing" title="Pull the latest images and redeploy the stack" @click="updateStack">⬆ Update</button>
                <button v-if="(liveStack?.status ?? stack.status) === RUNNING" class="slop-btn slop-btn-ghost" :disabled="processing" @click="stopStack">■ Stop</button>
                <button class="btn btn-danger" :disabled="processing" @click="showDeleteDialog = true">Delete</button>
            </div>
        </div>

        <!-- External stack notice: recognized via docker compose ls, but its files live outside the stacks dir -->
        <div v-if="!isAdd && !stack.isManagedByDockge" class="slop-alert slop-alert-warning slop-border-l-amber external-banner">
            <div>
                This compose project was found via <span class="mono">docker compose ls</span> but is not managed by
                Dockge — its files are outside the stacks directory. Inspect only: editing, deploying and stack
                actions are unavailable.
            </div>
        </div>

        <!-- Compose section -->
        <section class="stack-section">
            <div class="section-heading">
                <span class="section-heading-icon">🗎</span>
                <span class="section-heading-text mono">compose</span>
                <span class="section-heading-line"></span>
            </div>

            <!-- Progress terminal (kept mounted so it binds before an operation starts) -->
            <div v-show="progressVisible" class="panel" style="margin-bottom: 16px;">
                <div class="section-title">Progress</div>
                <TerminalPanel
                    ref="progressTerminal"
                    :endpoint="endpoint"
                    :terminal-name="composeTerminalName"
                    mode="displayOnly"
                    height="260px"
                />
            </div>

            <div v-if="isAdd" class="panel" style="margin-bottom: 16px;">
                <div class="form-field">
                    <label class="form-label" for="stackName">Stack name</label>
                    <input
                        id="stackName"
                        v-model="newName"
                        type="text"
                        class="input"
                        placeholder="my-stack"
                        @input="newName = newName.toLowerCase()"
                    />
                    <div v-if="newNameError" class="form-error">{{ newNameError }}</div>
                    <div class="faint" style="font-size: 12px; margin-top: 4px;">Lowercase letters, digits, - and _ only.</div>
                </div>
                <div class="form-field">
                    <label class="form-label" for="stackEndpoint">Endpoint</label>
                    <select id="stackEndpoint" v-model="endpoint" class="input">
                        <option value="">{{ store.agentList[""]?.name || "This instance" }}</option>
                        <option
                            v-for="(agent, agentEndpoint) in store.agentList"
                            :key="agentEndpoint"
                            :value="agentEndpoint"
                            :disabled="store.agentStatusList[agentEndpoint] !== 'online'"
                        >
                            ({{ store.agentStatusList[agentEndpoint] || "offline" }}) {{ agent.name || agentEndpoint }}
                        </option>
                    </select>
                </div>
            </div>

            <div v-if="!isAdd && stack.isManagedByDockge" class="toolbar">
                <template v-if="editMode">
                    <button
                        class="slop-btn slop-btn-primary"
                        :disabled="processing || !!yamlError"
                        title="Saves both files and redeploys the stack"
                        @click="deployStack"
                    >
                        Deploy
                    </button>
                    <button
                        class="slop-btn slop-btn-ghost"
                        :disabled="processing || !!yamlError"
                        title="Saves both files without deploying"
                        @click="saveStack"
                    >
                        Save
                    </button>
                    <button class="slop-btn slop-btn-ghost" :disabled="processing" @click="discardStack">
                        Discard
                    </button>
                </template>
                <template v-else>
                    <button class="slop-btn slop-btn-ghost" :disabled="processing" @click="editMode = true">
                        ✎ Edit files
                    </button>
                </template>
                <span v-if="!editMode" class="slop-status"><span class="slop-dot slop-dot-purple"></span> read-only</span>
                <span v-if="editMode && dirty" class="slop-status"><span class="slop-dot slop-dot-amber"></span> Unsaved</span>
                <span v-if="editMode && yamlError" class="form-error mono">{{ yamlError }}</span>
            </div>
            <div v-else-if="!isAdd" class="toolbar">
                <span class="slop-status"><span class="slop-dot slop-dot-purple"></span> external — inspect only</span>
            </div>
            <div v-else class="toolbar">
                <button
                    class="slop-btn slop-btn-primary"
                    :disabled="processing || !!yamlError || !newName"
                    title="Saves both files and deploys the new stack"
                    @click="deployStack"
                >
                    Deploy
                </button>
                <span v-if="yamlError" class="form-error mono">{{ yamlError }}</span>
            </div>

            <!-- Side-by-side editors: compose.yaml / .env, read-only until Edit is clicked -->
            <div class="editor-grid">
                <div class="slop-terminal">
                    <div class="slop-terminal-header">
                        <div class="slop-traffic-lights">
                            <span class="slop-traffic-red"></span>
                            <span class="slop-traffic-amber"></span>
                            <span class="slop-traffic-green"></span>
                        </div>
                        <span class="slop-terminal-title mono">{{ stack.composeFileName }}</span>
                    </div>
                    <div class="slop-terminal-body editor-body">
                        <code-mirror
                            v-model="stack.composeYAML"
                            :extensions="yamlExtensions"
                            :readonly="!editMode"
                            minimal
                            wrap
                            dark
                            tab
                        />
                    </div>
                </div>

                <div class="slop-terminal">
                    <div class="slop-terminal-header">
                        <div class="slop-traffic-lights">
                            <span class="slop-traffic-red"></span>
                            <span class="slop-traffic-amber"></span>
                            <span class="slop-traffic-green"></span>
                        </div>
                        <span class="slop-terminal-title mono">.env</span>
                    </div>
                    <div class="slop-terminal-body editor-body">
                        <code-mirror
                            v-model="stack.composeENV"
                            :extensions="envExtensions"
                            :readonly="!editMode"
                            minimal
                            wrap
                            dark
                            tab
                        />
                    </div>
                </div>
            </div>
        </section>

        <!-- Containers section (compact view) -->
        <section v-if="!isAdd" class="stack-section">
            <div class="section-heading">
                <span class="section-heading-icon">▤</span>
                <span class="section-heading-text mono">containers</span>
                <span class="section-heading-line"></span>
                <button class="slop-btn slop-btn-ghost slop-btn-sm" @click="refreshContainers">↻</button>
            </div>
            <div class="card">
                <div v-if="Object.keys(serviceStatusList).length === 0" class="empty-state">
                    No containers found. Is the stack running?
                </div>
                <template v-else>
                    <div v-for="(statuses, serviceName) in serviceStatusList" :key="serviceName" class="container-group">
                        <div class="container-group-title mono">{{ serviceName }}</div>
                        <div
                            v-for="(container, index) in statuses"
                            :key="container.name + index"
                            class="container-row"
                        >
                            <span class="dot" :class="containerDotClass(container.status)"></span>
                            <div class="container-main">
                                <div class="container-name mono">{{ container.name }}</div>
                                <div class="container-meta faint mono">
                                    <span v-if="container.image">{{ container.image }}</span>
                                    <template v-if="container.ports && container.ports.length">
                                        <template v-for="(port, portIndex) in container.ports" :key="portIndex">
                                            <a
                                                v-if="publicPortUrl(port)"
                                                class="port-link"
                                                :href="publicPortUrl(port)"
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                title="Open this published port"
                                            >{{ port }}</a>
                                            <span v-else>{{ port }}</span>
                                        </template>
                                    </template>
                                    <span v-if="!container.image && !(container.ports && container.ports.length)">no image/port info</span>
                                </div>
                            </div>
                            <span class="container-status muted mono">{{ container.status }}</span>
                            <div class="container-actions">
                                <template v-if="stack.isManagedByDockge">
                                    <button class="btn btn-small" :disabled="processing" @click="startService(serviceName)">Start</button>
                                    <button class="btn btn-small" :disabled="processing" @click="stopService(serviceName)">Stop</button>
                                    <button class="btn btn-small" :disabled="processing" @click="restartService(serviceName)">Restart</button>
                                </template>
                                <button class="btn btn-small" @click="openShell(serviceName)">Shell</button>
                                <button class="btn btn-small" title="Filter the stack logs below by this service" @click="viewServiceLogs(serviceName)">Logs</button>
                            </div>
                        </div>
                    </div>
                </template>
            </div>

            <!-- Interactive container terminal -->
            <div v-if="shellService" class="panel" style="margin-top: 16px;">
                <div class="toolbar">
                    <div class="section-title mono" style="margin: 0;">{{ shellService }} (shell)</div>
                    <button class="btn btn-small" @click="closeShell">Close</button>
                </div>
                <TerminalPanel
                    :endpoint="endpoint"
                    :terminal-name="containerTerminalName(shellService)"
                    mode="interactive"
                    :stack-name="stack.name"
                    :service-name="shellService"
                    height="420px"
                />
            </div>
        </section>

        <!-- Logs section (mounted only once the stack is loaded, so the endpoint/terminal name is correct) -->
        <section v-if="!isAdd && stack.name && !loading && !notFound" class="stack-section">
            <div class="section-heading">
                <span class="section-heading-icon">⌗</span>
                <span class="section-heading-text mono">logs</span>
                <span class="section-heading-line"></span>
            </div>
            <LogPanel
                :endpoint="endpoint"
                :terminal-name="combinedTerminalName"
                :stack-name="stack.name"
                :services="Object.keys(serviceStatusList)"
                :initial-service="logServiceFilter"
                leave-on-unmount
                height="560px"
            />
        </section>

        <!-- Delete dialog -->
        <div v-if="showDeleteDialog" class="dialog-backdrop" @click.self="showDeleteDialog = false">
            <div class="dialog">
                <div class="dialog-title">Delete stack “{{ stack.name }}”?</div>
                <div class="muted">
                    This stops the stack with <span class="mono">docker compose down</span> and removes its folder,
                    including the compose file. Containers and volumes of this stack are removed.
                </div>
                <div class="dialog-actions">
                    <button class="btn" @click="showDeleteDialog = false">Cancel</button>
                    <button class="btn btn-danger" :disabled="processing" @click="deleteStack">Delete</button>
                </div>
            </div>
        </div>
    </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from "vue";
import { onBeforeRouteLeave, useRoute, useRouter } from "vue-router";
import CodeMirror from "vue-codemirror6";
import { yaml as yamlLang } from "@codemirror/lang-yaml";
import { python } from "@codemirror/lang-python";
import { dracula as editorTheme } from "thememirror";
import { lineNumbers } from "@codemirror/view";
import { parse as yamlParse } from "yaml";
import TerminalPanel from "../components/TerminalPanel.vue";
import LogPanel from "../components/LogPanel.vue";
import {
    emitAgent,
    endpointDisplayName,
    getCompleteStackList,
    store,
    toastRes,
    toastSuccess,
    type Res,
    type ServiceStatus,
    type ServiceStatusList,
    type StackFull,
    type StackSimple,
} from "../store";
import { RUNNING, EXITED } from "../../../common/util-common";

const DEFAULT_TEMPLATE = `services:
    webapp:
        image: nginx:latest
        restart: unless-stopped
        ports:
            - "8080:80"
`;

const route = useRoute();
const router = useRouter();

const isAdd = ref(!route.query.name);
const loading = ref(true);
const notFound = ref(false);
const processing = ref(false);

const endpoint = ref<string>("");
const newName = ref("");
// Files are read-only until Edit is clicked (new stacks start in edit mode)
const editMode = ref(!route.query.name);
const logServiceFilter = ref("");

const stack = reactive<StackFull>({
    name: (route.query.name as string) || "",
    status: 0,
    isManagedByDockge: true,
    composeFileName: "compose.yaml",
    endpoint: "",
    composeYAML: DEFAULT_TEMPLATE,
    composeENV: "",
    primaryHostname: "",
});

let savedYAML = DEFAULT_TEMPLATE;
let savedENV = "";

const showDeleteDialog = ref(false);
const progressVisible = ref(false);
const shellService = ref<string | null>(null);
const progressTerminal = ref<{ refit : () => void } | null>(null);
const serviceStatusList = reactive<ServiceStatusList>({});

const dirty = computed(() => stack.composeYAML !== savedYAML || stack.composeENV !== savedENV);

// The status pill above the title shows the same status as the tree view:
// bind to the live stack list the sidebar reads, refreshed by the server's
// periodic stackList pushes. The getStack response is only a fallback.
const liveStack = computed<StackSimple | undefined>(() => {
    return getCompleteStackList()[stack.name + "_" + (stack.endpoint || endpoint.value)];
});

const newNameError = computed(() => {
    if (!newName.value) {
        return "";
    }
    if (!/^[a-z0-9_-]+$/.test(newName.value)) {
        return "Stack name can only contain lowercase letters, digits, - and _";
    }
    return "";
});

const yamlError = computed(() => {
    try {
        yamlParse(stack.composeYAML);
        return "";
    } catch (e) {
        if (e instanceof Error) {
            return e.message.split("\n")[0];
        }
        return "Invalid YAML";
    }
});

const yamlExtensions = [ editorTheme, yamlLang(), lineNumbers() ];
const envExtensions = [ editorTheme, python(), lineNumbers() ];

const composeTerminalName = computed(() => "compose-" + endpoint.value + "-" + stack.name);
const combinedTerminalName = computed(() => "combined-" + endpoint.value + "-" + stack.name);

function containerTerminalName(serviceName : string) {
    return "container-exec-" + endpoint.value + "-" + stack.name + "-" + serviceName + "-0";
}

let serviceStatusInterval : ReturnType<typeof setInterval> | null = null;

// Keep the container list fresh while a stack page is open
watch(() => [ stack.name, isAdd.value ], ([ name, isAddNow ]) => {
    if (name && !isAddNow) {
        loadServiceStatusList();
        if (!serviceStatusInterval) {
            serviceStatusInterval = setInterval(loadServiceStatusList, 5000);
        }
    } else if (serviceStatusInterval) {
        clearInterval(serviceStatusInterval);
        serviceStatusInterval = null;
    }
});

async function loadStack() {
    loading.value = true;
    notFound.value = false;

    emitAgent(endpoint.value, "getStack", stack.name, (res : Res) => {
        loading.value = false;
        if (!res.ok) {
            toastRes(res, "Stack not found");
            notFound.value = true;
            return;
        }

        const loaded = res.stack as StackFull;
        stack.name = loaded.name;
        stack.status = loaded.status;
        stack.isManagedByDockge = loaded.isManagedByDockge;
        stack.composeFileName = loaded.composeFileName;
        stack.endpoint = loaded.endpoint;
        stack.composeYAML = loaded.composeYAML;
        stack.composeENV = loaded.composeENV;
        stack.primaryHostname = loaded.primaryHostname;

        savedYAML = loaded.composeYAML;
        savedENV = loaded.composeENV;

        // External stacks are inspect-only, never editable
        if (!loaded.isManagedByDockge) {
            editMode.value = false;
        }

        // Populate the log service dropdown without waiting for the containers tab
        loadServiceStatusList();
    });
}

function loadServiceStatusList() {
    emitAgent(endpoint.value, "serviceStatusList", stack.name, (res : Res) => {
        if (res.ok && res.serviceStatusList) {
            Object.keys(serviceStatusList).forEach((key) => delete serviceStatusList[key]);
            const raw = res.serviceStatusList as Record<string, unknown>;

            // Older agents (dockge <= 1.4.x) answer with a different shape:
            // service name -> status string, or service name -> { state, ports }.
            // Assigning those as-is would make the template iterate a string
            // character by character, rendering one empty row per character.
            // Stock dockge agents (1.5.x) return the current array shape but with
            // rows lacking image/ports ({ status, name } only); fill those from
            // the stack's compose YAML, which the agent already ships in getStack.
            let yamlImages : Map<string, string> = new Map();
            let yamlPorts : Map<string, string[]> = new Map();
            try {
                const parsed = yamlParse(stack.composeYAML) as { services? : Record<string, { image? : unknown, ports? : unknown }> };
                if (parsed && typeof parsed.services === "object" && parsed.services) {
                    for (const [ serviceName, service ] of Object.entries(parsed.services)) {
                        if (service && typeof service.image === "string") {
                            yamlImages.set(serviceName, service.image);
                        }
                        if (Array.isArray(service.ports)) {
                            const ports = service.ports
                                .filter(p => typeof p === "string" || typeof p === "number")
                                .map(p => String(p));
                            if (ports.length > 0) {
                                yamlPorts.set(serviceName, ports);
                            }
                        }
                    }
                }
            } catch (e) {
                // Compose YAML unparsable: enrichment unavailable
            }

            for (const [ serviceName, value ] of Object.entries(raw)) {
                if (Array.isArray(value)) {
                    const rows = value as ServiceStatus[];
                    serviceStatusList[serviceName] = rows.map(row => ({
                        ...row,
                        image: row.image || yamlImages.get(serviceName) || "",
                        ports: row.ports && row.ports.length ? row.ports : yamlPorts.get(serviceName),
                    }));
                } else if (typeof value === "string") {
                    serviceStatusList[serviceName] = [{
                        name: serviceName,
                        status: value,
                        image: yamlImages.get(serviceName) || "",
                        ports: yamlPorts.get(serviceName),
                    }];
                } else if (value && typeof value === "object" && typeof (value as { state? : unknown }).state === "string") {
                    const legacy = value as { state : string, ports? : string[] };
                    serviceStatusList[serviceName] = [{
                        name: serviceName,
                        status: legacy.state,
                        image: yamlImages.get(serviceName) || "",
                        ports: legacy.ports && legacy.ports.length ? legacy.ports : yamlPorts.get(serviceName),
                    }];
                }
            }
        }
    });
}

function containerDotClass(status : string) : string {
    const s = (status || "").toLowerCase();
    if (s.startsWith("running") || s === "healthy") {
        return "dot-ok";
    }
    if (s.includes("exited") || s.includes("dead") || s.includes("unhealthy")) {
        return "dot-bad";
    }
    return "dot-neutral";
}

/**
 * Build an openable URL for a published port string. Two input families:
 * - Runtime form from docker compose ps: "0.0.0.0:8080->80/tcp", "[::]:80->80/tcp"
 *   (also the legacy "Ports" string variants).
 * - Declared form from the compose YAML: "8080:80", "127.0.0.1:8001:8001",
 *   "3000", "8000-9000:80", "6060:6060/udp".
 * The host part before the published port determines the target; for wildcard
 * bindings it is the host running the containers (the stack's agent), not the
 * machine the browser happens to be on. Returns null for non-HTTP protocols
 * (udp etc.), which have no meaningful page to open in the browser.
 */
function publicPortUrl(port : string) : string | null {
    if (port.includes("/udp")) {
        return null;
    }

    const stackHost = stack.primaryHostname && stack.primaryHostname !== "localhost" ?
        stack.primaryHostname :
        location.hostname;

    // Runtime form "host:published->target[/proto]"; host may be an IPv4,
    // a bare IPv6 ("::1") or a bracketed IPv6 ("[::]")
    let runtimeHost : string | null = null;
    let runtimePublished : string | null = null;

    const bracketMatch = port.match(/^\[([^\]]+)\]:(\d+)->/);
    if (bracketMatch) {
        runtimeHost = bracketMatch[1];
        runtimePublished = bracketMatch[2];
    } else {
        const runtimeMatch = port.match(/^([0-9a-fA-F.:]+):(\d+)->/);
        if (runtimeMatch) {
            runtimeHost = runtimeMatch[1];
            runtimePublished = runtimeMatch[2];
        }
    }

    if (runtimeHost !== null && runtimePublished !== null) {
        if (!runtimeHost || runtimeHost === "0.0.0.0" || runtimeHost === "::") {
            return `http://${stackHost}:${runtimePublished}`;
        }
        // Bracket IPv6 hosts so the URL is valid
        const urlHost = runtimeHost.includes(":") ? `[${runtimeHost}]` : runtimeHost;
        return `http://${urlHost}:${runtimePublished}`;
    }

    // Declared form from the compose YAML: strip an optional protocol suffix.
    // Shapes: "80" / "80-85" (container port, published 1:1 by compose short
    // syntax), "8080:80" (hostPort:containerPort), "8000-9000:80" (host
    // range), "127.0.0.1:8001:8001" (ip:hostPort:containerPort). The host
    // port — what the browser must open — is the segment before the container
    // port, or the bare segment itself for ranges/single ports.
    const bare = port.split("/")[0];

    // An explicit leading IPv4/hostname binding ("127.0.0.1:8001:8001") is
    // recognizable by the last two segments being numeric ports
    const colonParts = bare.split(":");
    const tail = colonParts.slice(-2);
    if (colonParts.length >= 3 && tail.every(p => /^\d+(-\d+)?$/.test(p))) {
        const declaredHost = colonParts.slice(0, colonParts.length - 2).join(":");
        const hostPort = tail[0].split("-")[0];
        if (declaredHost === "0.0.0.0" || declaredHost === "::") {
            return `http://${stackHost}:${hostPort}`;
        }
        return `http://${declaredHost}:${hostPort}`;
    }

    const parts = colonParts.filter(p => p.length > 0);
    const containerPort = parts[parts.length - 1];
    if (!/^\d+(-\d+)?$/.test(containerPort)) {
        return null;
    }

    // hostPort:containerPort (2 segments) -> host port is the first segment
    if (parts.length === 2) {
        if (!/^\d+(-\d+)?$/.test(parts[0])) {
            return null;
        }
        return `http://${stackHost}:${parts[0].split("-")[0]}`;
    }

    // Bare container port ("3000", "3000-3005"): compose short syntax
    // publishes it 1:1 on the host, so the same port number is the best
    // available link target.
    return `http://${stackHost}:${containerPort.split("-")[0]}`;
}

function stackDotClass() : string {
    const status = liveStack.value?.status ?? stack.status;
    if (status === RUNNING) {
        return "slop-dot-green";
    }
    if (status === EXITED) {
        return "slop-dot-red";
    }
    return "slop-dot-amber";
}

function stackStatusText() : string {
    const status = liveStack.value?.status ?? stack.status;
    if (status === RUNNING) {
        return "Running";
    }
    if (status === EXITED) {
        return "Exited";
    }
    return "Inactive";
}

function showProgress() {
    progressVisible.value = true;
}

// Re-sync the progress terminal's pty size once an operation is confirmed
// (resize emits before the pty exists are dropped server-side)
function refitProgressTerminal() {
    progressTerminal.value?.refit();
}

function viewServiceLogs(serviceName : string) {
    logServiceFilter.value = serviceName;
    // Scroll to the logs section below
    nextTick(() => {
        document.querySelector(".stack-section:last-of-type")?.scrollIntoView({ behavior: "smooth" });
    });
}

function refreshContainers() {
    loadServiceStatusList();
}

function deployStack() {
    const name = isAdd.value ? newName.value : stack.name;
    if (!name) {
        return;
    }
    if (isAdd.value) {
        stack.name = name;
    }

    processing.value = true;
    showProgress();
    emitAgent(endpoint.value, "deployStack", name, stack.composeYAML, stack.composeENV, isAdd.value, (res : Res) => {
        processing.value = false;
        toastRes(res, "Deployed");
        if (res.ok) {
            refitProgressTerminal();
            savedYAML = stack.composeYAML;
            savedENV = stack.composeENV;
            celebrate();
            // Back to read-only inspect mode once the deployed state is saved
            editMode.value = false;
            if (isAdd.value) {
                isAdd.value = false;
                router.replace({
                    path: "/stack",
                    query: {
                        name: stack.name,
                        endpoint: endpoint.value,
                    },
                });
            } else {
                loadStack();
            }
            setTimeout(() => {
                progressVisible.value = false;
            }, 5000);
        }
    });
}

// 🎇 Unprompted sparkle burst, because deployment deserves confetti
function celebrate() {
    window.Slopstrap?.sparkleBurst(window.innerWidth / 2, window.innerHeight / 3, 12);
}

function saveStack() {
    processing.value = true;
    emitAgent(endpoint.value, "saveStack", stack.name, stack.composeYAML, stack.composeENV, false, (res : Res) => {
        processing.value = false;
        toastRes(res, "Saved");
        if (res.ok) {
            savedYAML = stack.composeYAML;
            savedENV = stack.composeENV;
            // Saved state is the new inspect baseline — leave edit mode
            editMode.value = false;
        }
    });
}

function discardStack() {
    stack.composeYAML = savedYAML;
    stack.composeENV = savedENV;
    editMode.value = false;
    toastSuccess("Changes discarded");
}

function startStack() {
    processing.value = true;
    showProgress();
    emitAgent(endpoint.value, "startStack", stack.name, (res : Res) => {
        processing.value = false;
        toastRes(res, "Started");
        if (res.ok) {
            refitProgressTerminal();
            celebrate();
            setTimeout(() => {
                progressVisible.value = false;
            }, 5000);
        }
    });
}

function stopStack() {
    processing.value = true;
    emitAgent(endpoint.value, "stopStack", stack.name, (res : Res) => {
        processing.value = false;
        toastRes(res, "Stopped");
    });
}

function restartStack() {
    processing.value = true;
    showProgress();
    emitAgent(endpoint.value, "restartStack", stack.name, (res : Res) => {
        processing.value = false;
        toastRes(res, "Restarted");
        if (res.ok) {
            refitProgressTerminal();
            celebrate();
            setTimeout(() => {
                progressVisible.value = false;
            }, 5000);
        }
    });
}

function updateStack() {
    processing.value = true;
    showProgress();
    emitAgent(endpoint.value, "updateStack", stack.name, (res : Res) => {
        processing.value = false;
        toastRes(res, "Updated");
        if (res.ok) {
            refitProgressTerminal();
            setTimeout(() => {
                progressVisible.value = false;
            }, 5000);
        }
    });
}

function deleteStack() {
    showDeleteDialog.value = false;
    processing.value = true;
    emitAgent(endpoint.value, "deleteStack", stack.name, (res : Res) => {
        processing.value = false;
        toastRes(res, "Deleted");
        if (res.ok) {
            router.push("/");
        }
    });
}

function startService(serviceName : string) {
    processing.value = true;
    emitAgent(endpoint.value, "startService", stack.name, serviceName, (res : Res) => {
        processing.value = false;
        toastRes(res);
        loadServiceStatusList();
    });
}

function stopService(serviceName : string) {
    processing.value = true;
    emitAgent(endpoint.value, "stopService", stack.name, serviceName, (res : Res) => {
        processing.value = false;
        toastRes(res);
        loadServiceStatusList();
    });
}

function restartService(serviceName : string) {
    processing.value = true;
    emitAgent(endpoint.value, "restartService", stack.name, serviceName, (res : Res) => {
        processing.value = false;
        toastRes(res);
        loadServiceStatusList();
    });
}

function openShell(serviceName : string) {
    shellService.value = serviceName;
}

function closeShell() {
    shellService.value = null;
}

// Reload when navigating between stacks (component instance is reused)
watch(() => route.query, () => {
    const name = route.query.name as string | undefined;
    if (name) {
        isAdd.value = false;
        editMode.value = false;
        endpoint.value = (route.query.endpoint as string) || "";
        stack.name = name;
        logServiceFilter.value = "";
        loadStack();
    } else {
        isAdd.value = true;
        editMode.value = true;
        endpoint.value = "";
        newName.value = "";
        stack.name = "";
        stack.composeYAML = DEFAULT_TEMPLATE;
        stack.composeENV = "";
        savedYAML = DEFAULT_TEMPLATE;
        savedENV = "";
    }
});

// Warn before leaving with unsaved changes
onBeforeRouteLeave((_to, _from, next) => {
    if (dirty.value) {
        const answer = window.confirm("There are unsaved changes to this stack. Leave anyway?");
        next(answer);
    } else {
        next();
    }
});

onMounted(() => {
    endpoint.value = (route.query.endpoint as string) || "";
    if (!isAdd.value) {
        loadStack();
    } else {
        loading.value = false;
    }
});

onUnmounted(() => {
    if (serviceStatusInterval) {
        clearInterval(serviceStatusInterval);
    }
});
</script>

<style scoped>
.stack-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
    margin-bottom: 18px;
}

.stack-title {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0;
    font-size: 22px;
    font-weight: 700;
    flex-wrap: wrap;
}

.stack-header-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
}

/* Page sections: clearly separated bands with a prominent heading */
.stack-section {
    margin-top: 34px;
}

.stack-section:first-of-type {
    margin-top: 20px;
}

/* Section headings: icon chip + gradient label + rule line filling the row */
.section-heading {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 12px;
}

.section-heading-icon {
    width: 30px;
    height: 30px;
    border-radius: 8px;
    background: var(--accent-gradient);
    color: #fff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 14px;
    font-weight: 700;
    flex-shrink: 0;
    box-shadow: 0 0 18px rgba(139, 92, 246, 0.45);
}

.section-heading-text {
    font-size: 15px;
    font-weight: 800;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    background: var(--accent-gradient);
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
    white-space: nowrap;
}

/* Rule line fills the remaining width, tying the heading to the content below */
.section-heading-line {
    flex: 1;
    height: 1px;
    background: linear-gradient(90deg, rgba(148, 163, 184, 0.45), rgba(148, 163, 184, 0.05));
}

.section-heading .slop-btn {
    flex-shrink: 0;
}

/* Side-by-side editors (compose.yaml | .env) */
.editor-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
    align-items: start;
    margin-top: 14px;
}

@media (max-width: 1100px) {
    .editor-grid {
        grid-template-columns: 1fr;
    }
}

.editor-body {
    height: 480px;
    overflow: auto;
}

.editor-body :deep(.cm-editor) {
    height: 100%;
    background: transparent;
}

.editor-body :deep(.cm-gutters) {
    background: transparent;
    border: none;
}

/* Compact container rows */
.container-group {
    border-bottom: 1px solid var(--border);
    padding: 10px 16px;
}

.container-group:last-child {
    border-bottom: none;
}

.container-group-title {
    font-weight: 700;
    font-size: 13px;
    margin-bottom: 6px;
    color: var(--text-muted);
}

.container-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 0;
}

.container-main {
    flex: 1;
    min-width: 0;
}

.container-name {
    font-weight: 600;
    font-size: 13px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.container-meta {
    font-size: 11.5px;
    display: flex;
    gap: 10px;
    overflow: hidden;
    flex-wrap: wrap;
}

.container-meta .port-link {
    color: var(--accent);
    text-decoration: none;
    border-bottom: 1px dotted var(--accent);
}

.container-meta .port-link:hover {
    text-decoration: underline;
}

.container-status {
    font-size: 12px;
    white-space: nowrap;
}

.container-actions {
    display: flex;
    gap: 5px;
    flex-wrap: wrap;
    justify-content: flex-end;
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
</style>
